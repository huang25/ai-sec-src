/**
 * 文档中心在对象存储中的唯一根目录。
 *
 * 模板、素材、预览、产出、抽取缓存与打包文件统一放在 `netdisk/doc-studio/` 下，
 * 避免在文件中心根目录（`netdisk/`）散落多个业务前缀。
 * 对象键固定为 `{子目录}/{userId}/{文件名}`，用户维度由服务端写入，不能由模型或前端指定。
 */
export const DOC_STUDIO_ROOT = 'netdisk/doc-studio'

/** 各业务子目录。 */
export const DOC_STUDIO_DIR = {
  templates: `${DOC_STUDIO_ROOT}/templates`,
  previews: `${DOC_STUDIO_ROOT}/previews`,
  materials: `${DOC_STUDIO_ROOT}/materials`,
  outputs: `${DOC_STUDIO_ROOT}/outputs`,
  extracts: `${DOC_STUDIO_ROOT}/extracts`,
  packages: `${DOC_STUDIO_ROOT}/packages`,
} as const

export type DocStudioDir = keyof typeof DOC_STUDIO_DIR

/** 模板登记接口的对象键格式；归属用户由服务端另行校验。 */
export const DOC_STUDIO_TEMPLATE_KEY_PATTERN = /^netdisk\/doc-studio\/templates\/\d+\/[0-9a-f-]{36}\.docx$/

/** 素材引用格式（DTO 层，保留 .doc/.xls 以兼容历史提交）。 */
export const DOC_STUDIO_MATERIAL_KEY_PATTERN = /^netdisk\/doc-studio\/materials\/\d+\/[0-9a-f-]{36}\.(docx|doc|pdf|xlsx|xls|csv|pptx|txt|md|png|jpg|jpeg)$/

/** 上传接口实际会产生的素材对象键；第 1 个捕获组是 userId。 */
export const DOC_STUDIO_MATERIAL_UPLOAD_PATTERN = /^netdisk\/doc-studio\/materials\/(\d+)\/[0-9a-f-]{36}\.(docx|pdf|xlsx|csv|pptx|txt|md|png|jpg|jpeg)$/

/** 生成对象键：调用方只提供相对文件名，目录与用户归属由服务端决定。 */
export function docStudioObjectKey(dir: DocStudioDir, userId: number, relative: string): string {
  return `${DOC_STUDIO_DIR[dir]}/${userId}/${relative}`
}

/** 模板登记只接受「本人」目录下的 uuid.docx；格式与归属同时校验。 */
export function isOwnedTemplateKey(objectKey: string, userId: number): boolean {
  return DOC_STUDIO_TEMPLATE_KEY_PATTERN.test(objectKey)
    && objectKey.startsWith(`${DOC_STUDIO_DIR.templates}/${userId}/`)
}
