/** 基础数据表页面的纯前端常量与标签工具（业务数据已全部走后端接口）。 */

export const DS_MAX_BYTES = 20 * 1024 * 1024
export const DS_EXTENSIONS = ['.xlsx', '.xls', '.csv']
export const DS_TAG_MAX = 8
export const DS_TAG_MAX_LENGTH = 10

/** 版本来源标签：只有整表导入才生成版本，追加与手工增删只记变更日志 */
export const dsImportModeLabels = {
  create: '首次导入',
  reimport: '重新导入',
}

/** 标签归一化：去空、去重、截断超长、限制数量。 */
export function normalizeTags(value) {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set()
  const tags = []
  for (const raw of value) {
    const tag = String(raw ?? '').trim().slice(0, DS_TAG_MAX_LENGTH)
    if (!tag || seen.has(tag)) {
      continue
    }
    seen.add(tag)
    tags.push(tag)
    if (tags.length >= DS_TAG_MAX) {
      break
    }
  }
  return tags
}

/** 校验单个待添加标签，返回 { tag } 或 { error }。 */
export function checkTag(tags, input) {
  const tag = String(input ?? '').trim()
  if (!tag) {
    return { error: '标签不能为空' }
  }
  if (tag.length > DS_TAG_MAX_LENGTH) {
    return { error: `单个标签不超过 ${DS_TAG_MAX_LENGTH} 个字` }
  }
  if (tags.includes(tag)) {
    return { error: `标签「${tag}」已存在` }
  }
  if (tags.length >= DS_TAG_MAX) {
    return { error: `最多添加 ${DS_TAG_MAX} 个标签` }
  }
  return { tag }
}
