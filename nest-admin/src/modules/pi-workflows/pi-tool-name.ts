/**
 * 运行时动态工具名。pi-runtime 侧必须使用完全相同的规则：
 * `mcp__<server>__<tool>`、`ext__<system>__<action>`，
 * 非 [A-Za-z0-9_-] 替换为下划线，整体截断到 64 字符。
 */
export function piToolName(kind: 'mcp' | 'ext', scope: string, name: string): string {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_')
  return `${kind}__${safe(scope)}__${safe(name)}`.slice(0, 64)
}
