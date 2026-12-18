// 凭据扫描规则（零依赖，供 scripts/check-secrets.mjs 与单测复用）。
//
// 只返回「规则 + 行号」，不返回命中内容：调用方不得把疑似凭据回显到终端或日志。

// 行内命中的正则规则；flags 统一在编译时附加。
const LINE_RULES = [
  { id: 'private-key', source: '-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----' },
  { id: 'aws-access-key-id', source: '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b' },
  { id: 'github-token', source: '\\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\\b' },
  { id: 'slack-token', source: '\\bxox[baprs]-[A-Za-z0-9-]{10,}\\b' },
  { id: 'openai-key', source: '\\bsk-[A-Za-z0-9_-]{32,}\\b' },
  { id: 'jwt', source: '\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}' },
  { id: 'db-url-with-password', source: '\\b(?:postgres(?:ql)?|mysql|mongodb(?:\\+srv)?|redis|amqp)://[^\\s:/@]+:[^\\s@]{6,}@' },
]

// 形如 password = "xxxx" / DB_PASSWORD=xxxx 的赋值：正则只负责找到候选键值，是否像凭据由代码判断。
const CREDENTIAL_ASSIGNMENT = {
  id: 'credential-assignment',
  source: '(?:^|[^A-Za-z0-9])([A-Za-z0-9_]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[A-Za-z0-9_]*)\\s*[:=]\\s*["\']?([^\\s"\']{8,})',
}

const CREDENTIAL_KEY_RE = /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)/i
const CREDENTIAL_EXACT_RE = /^(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)$/i

// 接受环境变量风格的键（DB_PASSWORD、MINIO_SECRET_KEY）或精确键名；
// 拒绝 tokenizer_path 这类只是包含关键字的普通标识符。
function isCredentialName(name) {
  if (!CREDENTIAL_KEY_RE.test(name)) return false
  if (/^[A-Z][A-Z0-9_]*$/.test(name)) return true
  return CREDENTIAL_EXACT_RE.test(name)
}

const COMPILED = LINE_RULES.map((rule) => ({ id: rule.id, re: new RegExp(rule.source) }))
const CREDENTIAL_RE = new RegExp(CREDENTIAL_ASSIGNMENT.source, 'i')

// 占位符 / 环境变量引用 / 显式假值，不算泄露。
const PLACEHOLDER_RE = /^(?:\$\{|\$[A-Z_]+$|<|\*+|x{3,}|\.{3}|process\.env|os\.environ|env\(|this\.config\.|your[_-]?|change[_-]?me$|example|sample|dummy|fake|test|placeholder|redacted|none$|null$|true$|false$|todo$|tbd$)/i

// 扫描时跳过的文件：依赖/构建产物、锁文件、二进制、压缩产物。
const SKIP_PATH_RE = /(^|\/)(node_modules|dist|\.git)\//
const SKIP_FILE_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock)$|\.(png|jpe?g|gif|svg|ico|pdf|zip|gz|tgz|7z|rar|woff2?|ttf|eot|mp4|mp3|webp|avif|wasm|jar|class|so|dll|exe|dylib|bmp|tiff|psd|db|sqlite|min\.js|min\.css)$/i

export function isScannable(file) {
  const normalized = String(file).replace(/\\/g, '/')
  return !SKIP_PATH_RE.test(normalized) && !SKIP_FILE_RE.test(normalized)
}

function looksLikePlaceholder(value) {
  const trimmed = value.replace(/["',;)\]}]+$/, '')
  if (trimmed.length < 8) return true
  if (PLACEHOLDER_RE.test(trimmed)) return true
  // 全同字符（xxxx、000000）视为占位。
  return new Set(trimmed).size === 1
}

// 扫描单行，返回 [{ rule, column }]；不含命中文本。
export function scanLine(line) {
  const findings = []
  for (const rule of COMPILED) {
    const match = rule.re.exec(line)
    if (match) findings.push({ rule: rule.id, column: match.index + 1 })
  }
  const credential = CREDENTIAL_RE.exec(line)
  if (credential && isCredentialName(credential[1]) && !looksLikePlaceholder(credential[2]))
    findings.push({ rule: CREDENTIAL_ASSIGNMENT.id, column: credential.index + 1 })
  return findings
}

// 扫描整段文本，行号从 1 开始。
export function scanText(text) {
  const findings = []
  String(text).split('\n').forEach((line, index) => {
    for (const finding of scanLine(line))
      findings.push({ ...finding, line: index + 1 })
  })
  return findings
}
