import type { DocValidationReport } from './engine/doc-engine.types'

/** 引擎校验码 → 中文提示；引擎内部保留英文原文，只在 API 出口转成中文。 */
const CHECK_HINTS: Record<string, string> = {
  ALTCHUNK_UNSUPPORTED: '不支持外部文档块（altChunk），请拆分或删除后再上传',
  APPEND_ANCHOR_PRESERVED: '追加内容需要保留原锚点段落',
  BANNED_PLACEHOLDER: '字段目标中仍残留模板占位词',
  CELL_SECTION_CLEARED: '单元格中的原提示文字未能清空',
  CELL_SECTION_TARGET: '单元格章节锚点缺失',
  COLUMN_TEXT: '动态表单元格内容不合法',
  COLUMN_TYPE: '动态表单元格必须是文本',
  COMPILE_COMPLETE: '模板编制完成',
  COMPLEX_CELL: '单元格包含域、图片或嵌套内容，暂不支持自动写入',
  CONTENT_SHAPE: '内容格式不正确，缺少 fields 对象',
  CONTRACT_HASH: '模板契约完整性校验未通过',
  DUPLICATE_RUN_PROPERTIES: '源文档存在重复的 run 属性',
  DYNAMIC_HEADER: '动态表表头必须唯一且不合并单元格',
  DYNAMIC_MERGE: '动态表样本行不能包含纵向合并单元格',
  DYNAMIC_STRUCTURE: '动态表样本行的列结构必须与表头一致',
  ENGINE_VERSION: '引擎或契约版本不受支持',
  FIELD_KEY: '字段名长度必须为 1–100 个字符',
  FIELD_KIND_COLLISION: '同一字段名对应了不兼容的字段类型',
  FIELD_LIMIT: '模板字段超过 1000 个上限',
  FIELD_POLICY_COLLISION: '同一字段名同时用于人工区与生成区，请改用不同字段名',
  FIELD_TEXT: '字段值超长、含非法字符或仍含未填占位符',
  FIELD_TYPE: '文本与章节字段的值必须是字符串',
  FORMAT_PROFILE: '段落或 run 格式与模板不一致',
  HEADER_PLACEHOLDER: '页眉页脚字段目标仍残留占位符',
  HINT_ONLY: '字段值不能只填模板提示语',
  INLINE_MULTILINE_UNSUPPORTED: '行内占位符不支持多行文本，请改用单元格或章节字段',
  MALFORMED_PLACEHOLDER: '占位符语法不完整或不受支持',
  MANUAL_EMPTY: '人工填写字段不能由 AI 写入',
  MANUAL_POLICY_LOCKED: '自动识别的人工区不能改为生成字段',
  NESTED_TABLE: '存在嵌套表格，需要显式映射后再编制',
  NO_FIELDS: '未识别到可用字段，请添加占位符或可填空白',
  NO_TARGET: '字段缺少写入位置',
  OPTIONAL_EMPTY: '可留白字段将保持空白',
  OVERRIDE_DUPLICATE: '字段覆盖重复',
  OVERRIDE_POLICY: '字段策略不合法',
  OVERRIDE_UNKNOWN: '字段覆盖引用了不存在的字段',
  PACKAGE_PARTS: '文档包内部件清单发生变化',
  PART_STRUCTURE: '文档包部件结构与模板不一致',
  PLACEHOLDER_RESIDUE: '文档中仍有未填充的占位符',
  PROTECTED_STRUCTURE: '受保护的格式或结构被改动',
  REQUIRED_COLUMN: '动态表必填列为空',
  REQUIRED_FIELD: '必填字段为空',
  ROW_COUNT: '动态表行数不符合预期',
  ROW_LAYOUT: '动态行未保留样本行的行列属性',
  ROW_LIMIT: '动态表最多写入 1000 行',
  ROW_SHAPE: '动态表每行必须是对象',
  ROW_TARGET: '动态表写入目标缺失',
  ROW_TYPE: '动态表内容必须是行对象数组',
  SECTION_CLEARED: '章节中的原提示文字未能清空',
  SECTION_PLACEHOLDER_CONFLICT: '章节正文占位符必须独占一行且只出现一次，请合并为一个占位符或改为正文',
  SECTION_TARGET: '章节锚点缺失或不唯一',
  SECTION_TEXT_OVERLAP: '章节正文会覆盖同一段落上的行内字段，请合并为一个章节占位符',
  SERIALIZATION_ROUNDTRIP: '序列化后的结构与验收结果不一致',
  SOURCE_HASH: '模板原件与编译记录不一致，请重新上传后再编制',
  TARGET_OVERLAP: '多个字段写入了同一单元格',
  TARGET_PART: '写入目标不在支持的文档部件内',
  TARGET_TYPE: '写入目标类型不受支持',
  TEXT_TARGET: '文本写入目标缺失，或位于域、目录中',
  TEXT_WRITE: '声明的文本位置没有被替换',
  TEXTBOX_UNSUPPORTED: '文本框中的字段暂不支持自动写入',
  TICK_GROUP_MULTIPLE: '同一勾选组只能勾选一项',
  TICK_TARGET: '勾选目标缺失，或位于域、目录中',
  TICK_VALUE: '勾选值必须为 true/false/是/否/勾选',
  TICK_WRITE: '勾选状态没有写入',
  TRACKED_CHANGES: '请先接受修订后再编制',
  UNKNOWN_COLUMN: '动态表出现未声明的列',
  UNKNOWN_FIELD: '内容中存在未声明的字段',
  UNMODIFIED_PARTS: '未修改的文档部件被意外改动',
  UNSUPPORTED_STRUCTURE: '存在不支持的嵌套表格、外部块或修订',
  VALUE_MATCH: '渲染结果与输入值不一致',
  VMERGE_CONTINUATION: '写入目标位于纵向合并的延续单元格',
  WORKFLOW_SUBMISSION_FAILED: '编制工作流未能启动',
  PREVIEW_SIZE_INVALID: '试渲染产物为空或超过大小上限',
  PREVIEW_HASH_MISMATCH: '试渲染产物与验收记录的哈希不一致',
  COMPILED_CONTRACT_MISMATCH: '编制契约与当前模板原件不一致',
  COMPILATION_FAILED: '模板编制失败',
}

const CHINESE_TEXT = /[\u4E00-\u9FFF]/
const FALLBACK = '模板编制校验未通过'

/** 单条校验信息转中文；已含中文的保持原样，避免二次翻译。 */
export function localizeCheckMessage(code: string, message: string): string {
  const text = (message ?? '').trim()
  if (text && CHINESE_TEXT.test(text))
    return text
  return CHECK_HINTS[code] ?? FALLBACK
}

/** API 出口统一中文化验收报告；code 与 structure 保持原样，便于排查。 */
export function localizeDocReport(report: DocValidationReport | null | undefined): DocValidationReport | null {
  if (!report)
    return report ?? null
  return {
    ...report,
    checks: report.checks.map(check => ({ ...check, message: localizeCheckMessage(check.code, check.message) })),
  }
}
