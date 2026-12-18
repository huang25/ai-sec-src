/**
 * 默认 Key 共享常量
 *
 * 独立成文件的原因：key.service ↔ gw-converge.service 之间若直接互相 import
 * 会形成 ES 模块循环（CommonJS 产物下部分导出为 undefined → Nest DI 解析失败），
 * 故常量下沉到此，两个服务各自单向引用。
 */

/** 默认 Key 展示名（保留名，自建 Key 不可用） */
export const DEFAULT_KEY_NAME = '默认密钥'

/** 默认 Key 在 new-api 侧的 token 名（保留名，避免按名查 id 时歧义） */
export const DEFAULT_KEY_TOKEN_NAME = 'sys-default'

/** 明文指纹：前4***后4（台账/列表展示用；明文本身不落库） */
export function fingerprintOf(plainKey: string): string {
  return plainKey.length > 8 ? `${plainKey.slice(0, 4)}***${plainKey.slice(-4)}` : '***'
}
