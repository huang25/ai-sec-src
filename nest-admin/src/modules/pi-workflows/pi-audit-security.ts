import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from '~/global/env'

const prefix = 'pi-sealed:v1:'

function key(secret: string, domain = 'execution-input') {
  if (!secret)
    throw new Error('任务加密密钥未配置')
  return createHash('sha256').update(`pi-runtime/${domain}/v1:${secret}`).digest()
}

export function sealPiTask(text: string, secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return prefix + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
}

export function openPiTask(text: string, secret: string) {
  if (!text.startsWith(prefix))
    throw new Error('unencrypted execution input requires migration')
  const bytes = Buffer.from(text.slice(prefix.length), 'base64url')
  if (bytes.length < 28)
    throw new Error('执行输入不合法')
  const decipher = createDecipheriv('aes-256-gcm', key(secret), bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
}

export function sealPiArtifact(text: string, secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret, 'output-artifact'), iv)
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `pi-artifact:v1:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')}`
}

export function openPiArtifact(text: string, secret: string) {
  const prefix = 'pi-artifact:v1:'
  if (!text.startsWith(prefix))
    throw new Error('加密产物不合法')
  const bytes = Buffer.from(text.slice(prefix.length), 'base64url')
  if (bytes.length < 28)
    throw new Error('加密产物不合法')
  const decipher = createDecipheriv('aes-256-gcm', key(secret, 'output-artifact'), bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
}

export function redactPiAudit(value: Record<string, unknown>): Record<string, unknown> {
  const sensitive = /token|secret|password|authorization|api.?key|credential|cookie|private.?key/i
  const secrets = Object.entries(process.env)
    .filter(([name, text]) => sensitive.test(name) && text && text.length >= 8)
    .map(([, text]) => text!)
  const configured = env('PI_RUNTIME_AUDIT_SENSITIVE_VALUES', '')
  if (configured) {
    const values = JSON.parse(configured)
    if (!Array.isArray(values) || values.some(text => typeof text !== 'string' || text.length < 4))
      throw new Error('PI_RUNTIME_AUDIT_SENSITIVE_VALUES 必须是 JSON 字符串数组，且每项至少 4 个字符')
    secrets.push(...values)
  }
  let remaining = 2000
  const visit = (input: unknown, depth = 0): unknown => {
    if (depth > 12 || --remaining < 0)
      return '[TRUNCATED]'
    if (Array.isArray(input))
      return input.slice(0, 200).map(item => visit(item, depth + 1))
    if (input && typeof input === 'object')
      return Object.fromEntries(Object.entries(input).slice(0, 200).map(([name, item]) => [name, sensitive.test(name) ? '[REDACTED]' : visit(item, depth + 1)]))
    if (typeof input !== 'string')
      return input
    let text = input
    for (const secret of secrets) {
      text = text.replaceAll(secret, '[REDACTED]')
      for (let length = Math.min(secret.length - 1, text.length); length >= 4; length--) {
        if (text.endsWith(secret.slice(0, length))) {
          text = `${text.slice(0, -length)}[REDACTED]`
          break
        }
      }
    }
    return text.slice(0, 12000)
      .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
      .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
      .replace(/\bsk-[\w-]+/g, '[REDACTED]')
      .replace(/((?:password|token|secret|api[_-]?key|cookie)\s*[=:]\s*)[^\s,;]*/gi, '$1[REDACTED]')
  }
  return visit(value) as Record<string, unknown>
}
