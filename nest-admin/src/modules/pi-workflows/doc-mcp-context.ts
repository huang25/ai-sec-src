import { createHmac, timingSafeEqual } from 'node:crypto'

export const DOC_MCP_SERVER_CODE = 'doc-engine'
export const DOC_MCP_CONTEXT_HEADER = 'x-doc-mcp-context'
/** Tokens use Unix milliseconds and are also bounded by the current run lease. */
export const DOC_MCP_CONTEXT_TTL_MS = 60_000
export const DOC_MCP_CONTEXT_MAX_LENGTH = 2048

/** 仅供本地安装/文档使用；对外校验用 isDocMcpEndpoint，允许容器服务名。 */
export function buildDocMcpEndpoint(port: number, globalPrefix: string): string {
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535
    || typeof globalPrefix !== 'string' || globalPrefix.trim() !== globalPrefix) {
    throw new Error('Invalid document MCP local endpoint configuration')
  }
  const prefix = globalPrefix.replace(/^\/+|\/+$/g, '')
  if (prefix && !/^[\w-]+(?:\/[\w-]+)*$/.test(prefix))
    throw new Error('Invalid document MCP local endpoint configuration')
  return `http://127.0.0.1:${port}/${prefix ? `${prefix}/` : ''}doc-studio/mcp`
}

/** 与 tool-ocr 等内置 MCP 相同：生产使用 compose 服务名，本机联调使用回环地址。 */
const DOC_MCP_HOSTS = new Set(['nest-admin', '127.0.0.1', 'localhost'])

/**
 * 校验 doc-engine 注册地址：受控主机、当前 APP_PORT、固定路径。
 *
 * 不接受 userinfo、query、fragment 或大小写/编码变体；模型无法借此改投其他地址。
 */
export function isDocMcpEndpoint(raw: unknown, port: number, globalPrefix: string): boolean {
  if (typeof raw !== 'string' || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    return false
  const prefix = globalPrefix.replace(/^\/+|\/+$/g, '')
  if (prefix && !/^[\w-]+(?:\/[\w-]+)*$/.test(prefix))
    return false
  let parsed: URL
  try {
    parsed = new URL(raw)
  }
  catch {
    return false
  }
  return parsed.protocol === 'http:'
    && DOC_MCP_HOSTS.has(parsed.hostname)
    && parsed.port === String(port)
    && parsed.pathname === `/${prefix ? `${prefix}/` : ''}doc-studio/mcp`
    && parsed.username === '' && parsed.password === ''
    && parsed.search === '' && parsed.hash === ''
    && raw === parsed.href
}

export interface DocMcpContextInput {
  runId: string
  executionId: string
  userId: number
  tenantId: string
  workflowName: string
  expiresAt: number
}

export interface DocMcpContext extends DocMcpContextInput {
  version: 1
  issuedAt: number
}

type ContextClaims = Omit<DocMcpContext, 'version'>

// A fixed, purpose-specific header prevents algorithm/version negotiation and use
// of other PI tokens here. This compact token is not a general JWT implementation.
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'doc-mcp-context', v: 1 })).toString('base64url')
const SIGNING_DOMAIN = 'ai-sec/doc-mcp-context/v1\0'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const CLAIM_KEYS = ['runId', 'executionId', 'userId', 'tenantId', 'workflowName', 'issuedAt', 'expiresAt']
const MAX_DATE_MS = 8_640_000_000_000_000

function invalid(): never {
  // Never include the token, claims, signature or secret in errors/audit output.
  throw new Error('Invalid document MCP context')
}

function assertSecret(secret: string): void {
  if (typeof secret !== 'string' || !secret.trim())
    throw new Error('Document MCP signing secret is not configured')
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_DATE_MS
}

function validateClaims(value: unknown, now: number): ContextClaims {
  if (!isTime(now) || !value || typeof value !== 'object' || Array.isArray(value))
    return invalid()
  const claims = value as Record<string, unknown>
  if (Object.keys(claims).length !== CLAIM_KEYS.length || CLAIM_KEYS.some(key => !Object.prototype.hasOwnProperty.call(claims, key)))
    return invalid()
  if (typeof claims.runId !== 'string' || claims.runId.length !== 36 || !UUID.test(claims.runId)
    || typeof claims.executionId !== 'string' || claims.executionId.length !== 36 || !UUID.test(claims.executionId)
    || typeof claims.userId !== 'number' || !Number.isSafeInteger(claims.userId) || claims.userId < 1
    || typeof claims.tenantId !== 'string' || claims.tenantId.trim() !== claims.tenantId || !/^[a-z0-9][\w.:-]{0,99}$/i.test(claims.tenantId)
    || typeof claims.workflowName !== 'string' || claims.workflowName.trim() !== claims.workflowName || !/^[\w-]{1,80}$/.test(claims.workflowName)
    || !isTime(claims.issuedAt) || !isTime(claims.expiresAt)) {
    return invalid()
  }
  if (claims.issuedAt > now || claims.expiresAt <= now || claims.expiresAt <= claims.issuedAt
    || claims.expiresAt - claims.issuedAt > DOC_MCP_CONTEXT_TTL_MS) {
    return invalid()
  }
  return {
    runId: claims.runId,
    executionId: claims.executionId,
    userId: claims.userId,
    tenantId: claims.tenantId,
    workflowName: claims.workflowName,
    issuedAt: claims.issuedAt,
    expiresAt: claims.expiresAt,
  }
}

function signature(input: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(SIGNING_DOMAIN).update(input).digest()
}

function decodeSegment(segment: string): Buffer {
  if (!segment || !/^[\w-]+$/.test(segment))
    return invalid()
  const decoded = Buffer.from(segment, 'base64url')
  if (decoded.toString('base64url') !== segment)
    return invalid()
  return decoded
}

/** Sign only trusted run metadata, never model arguments. `now` is injectable for tests. */
export function signDocMcpContext(input: DocMcpContextInput, secret: string, now = Date.now()): string {
  assertSecret(secret)
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return invalid()
  const claims = validateClaims({
    runId: input.runId,
    executionId: input.executionId,
    userId: input.userId,
    tenantId: input.tenantId,
    workflowName: input.workflowName,
    issuedAt: now,
    expiresAt: input.expiresAt,
  }, now)
  const unsigned = `${HEADER}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`
  const token = `${unsigned}.${signature(unsigned, secret).toString('base64url')}`
  if (token.length > DOC_MCP_CONTEXT_MAX_LENGTH)
    return invalid()
  return token
}

/**
 * Verify authenticity and the strict, short-lived v1 envelope. This does NOT
 * authorize a document operation: the caller must recheck run status, lease,
 * execution identity, owner and document-job binding in the database.
 */
export function verifyDocMcpContext(token: unknown, secret: string, now = Date.now()): DocMcpContext {
  assertSecret(secret)
  if (typeof token !== 'string' || !token || token.length > DOC_MCP_CONTEXT_MAX_LENGTH || !isTime(now))
    return invalid()
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== HEADER)
    return invalid()
  const payload = decodeSegment(parts[1])
  const suppliedSignature = decodeSegment(parts[2])
  const expectedSignature = signature(`${parts[0]}.${parts[1]}`, secret)
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature))
    return invalid()
  let parsed: unknown
  try {
    parsed = JSON.parse(payload.toString('utf8'))
  }
  catch {
    return invalid()
  }
  const claims = validateClaims(parsed, now)
  // Canonical encoding also rejects duplicate keys, invalid UTF-8, unexpected
  // claims, whitespace variants and alternate JSON number representations.
  if (Buffer.from(JSON.stringify(claims)).toString('base64url') !== parts[1])
    return invalid()
  return { version: 1, ...claims }
}
