export const statuses = ['待识别', '识别中', '已识别', '识别失败']

/** 审核节点编码：goods/quality/it（与 sys_role.value 一致）；stored 为入库终态（非审批角色） */
export const nodes = ['goods', 'quality', 'it', 'stored']

/**
 * 节点显示名保底（节点中文名的唯一写死处）：默认显示后端返回的字典名
 * （数据字典「核对节点」(reviewNode) 中 value=节点编码的启用项 label，见 drug.service.ts nodeLabels），
 * 后端未返回/字典缺失时才回退这里的保底中文。
 */
export const NODE_LABEL_FALLBACK = { goods: '商品部录入', quality: '质检部复核', it: 'IT部确认', stored: '数据库入库' }

/** 节点显示名解析：优先后端返回的角色名映射，其次保底中文，最后原样返回编码 */
export const nodeLabelOf = (node, nodeLabels) => nodeLabels?.[node] || NODE_LABEL_FALLBACK[node] || node

/**
 * 字段核对表单不再写死：字段定义随工作流识别结果（form-data.v1）存入药品字段表，
 * 前端从详情接口动态加载（见 usePharmacy.js mapDrugDetail）。
 */

/** 取当前药品某字段的表单值（已按字段类型归一，空值返回 ''） */
export function valueOf(drug, code) {
  const entry = drug?.values?.[code]
  return entry ? entry.value : ''
}

/** 单次导入总量上限：与后端 drug.controller.ts 的 MAX_IMPORT_TOTAL_BYTES 保持一致 */
export const IMPORT_TOTAL_LIMIT = 500 * 1024 * 1024
/** 单次导入的文件数上限：与后端 drug.controller.ts 的 MAX_IMPORT_FILES 保持一致 */
export const IMPORT_FILE_LIMIT = 50
/**
 * 导入前的本地筛选：类型、单文件大小、文件数、总量。服务端每 5 份提交一个识别工作流
 * （见 drug.service.ts 的 RECOGNIZE_BATCH_SIZE）。去重只在服务端做（要跟全平台已存在的
 * 药品名比，前端拿不到全量），按文件名去重，跳过的文件由接口的 skipped 返回。
 */
export function acceptFiles(incoming) {
  const accepted = []; const rejected = []
  let totalSize = 0
  for (const file of incoming) {
    let reason = ''
    if (!/\.pdf$/i.test(file.name)) { reason = '仅支持 PDF 文件' }
    else if (!file.size) { reason = '文件为空' }
    else if (file.size > 20 * 1024 * 1024) { reason = '单文件上限 20 MB' }
    else if (accepted.length >= IMPORT_FILE_LIMIT) {
      reason = `单次最多导入 ${IMPORT_FILE_LIMIT} 个文件，请分批导入`
    }
    else if (totalSize + file.size > IMPORT_TOTAL_LIMIT) {
      reason = '单次总量上限 500 MB，请分批导入'
    }
    if (reason) { rejected.push({ name: file.name, reason }) }
    else {
      accepted.push(file)
      totalSize += file.size
    }
  }
  return { accepted, rejected }
}

/** 资料管理：可上传的资料类型与单文件上限。 */
export const MATERIAL_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx', '.xls', '.xlsx']
export const MATERIAL_MAX_BYTES = 20 * 1024 * 1024
const MATERIAL_TYPE_LABELS = { PDF: 'PDF', JPG: '图片', JPEG: '图片', PNG: '图片', DOC: 'Word', DOCX: 'Word', XLS: 'Excel', XLSX: 'Excel' }

const extensionOf = name => `.${(/\.([a-z0-9]+)$/i.exec(name || '')?.[1] || '').toLowerCase()}`

export const materialTypeLabel = name => MATERIAL_TYPE_LABELS[extensionOf(name).slice(1).toUpperCase()] || '文件'

/**
 * 资料管理页当前展示的药品：**优先用点进来的那一行**（记在页面的 materialsRow 里），
 * 队列只是回落。资料队列按「待核对」口径拉取，已入库或已流转到别的节点的药品不在里面，
 * 只认队列会让这些行点「资料管理」后页面什么都不发生。
 */
export function materialsDrugOf(clickedRow, queueRows, drugId) {
  if (clickedRow && clickedRow.id === drugId) { return clickedRow }
  return (queueRows || []).find(drug => drug.id === drugId) || null
}

/**
 * 导入前查重弹窗的文件名摘要：最多列 `limit` 个，超出用「等 N 个」收尾。
 * 文件名可能很长（首营 PDF 常带规格/厂家），弹窗里不做截断，交给 CSS 换行。
 */
export function importDuplicateSummary(fileNames, limit = 3) {
  const list = (fileNames || []).filter(Boolean)
  if (!list.length) {
    return ''
  }
  if (list.length <= limit) {
    return list.join('、')
  }
  return `${list.slice(0, limit).join('、')} 等 ${list.length} 个`
}

/**
 * 「切换药品」下拉选项：队列里的全部药品 + 当前正在看的这条（按 id 去重，当前药品排最前）。
 * 队列可能有上限、也可能因为刚刷新而暂时不含当前药品；不兜底时 Semi Select 找不到 label，
 * 触发区会直接显示药品 UUID。
 * label 带生产企业：同名不同厂商在库里是两个药品，只显示名字时无法分辨（搜索框按 label 过滤，
 * 因此输入厂商也能搜到）。
 */
export function drugSwitchOptions(queueRows, currentDrug) {
  const options = (queueRows || []).map(drug => ({ label: switchLabel(drug), value: drug.id }))
  if (!currentDrug || !currentDrug.id) {
    return options
  }
  if (options.some(option => option.value === currentDrug.id)) {
    return options
  }
  return [{ label: switchLabel(currentDrug), value: currentDrug.id }, ...options]
}

/** 下拉显示名：名称 · 生产企业（没有厂商时只显示名称） */
function switchLabel(drug) {
  const maker = (drug.manufacturer || '').trim()
  return maker ? `${drug.name} · ${maker}` : drug.name
}

/**
 * TAB 角标回写：角标口径是「该 TAB 的总条数，不受搜索/状态/节点筛选影响」。
 * 列表在不带任何筛选时拿到的 total 与之同口径，可以直接覆盖对应角标（切 TAB、翻页、
 * 审批后角标不再停在进入页面时的旧值）；带筛选时 total 是筛选后的条数，回写会把角标算小，
 * 所以返回 null 表示不回写。
 */
export function tabCountPatch(tab, filters, total) {
  if (!tab || !filters) { return null }
  const keyword = String(filters.keyword || '').trim()
  const status = filters.status || 'all'
  const node = filters.node || 'all'
  if (keyword || status !== 'all' || node !== 'all') { return null }
  const count = Number(total)
  if (!Number.isFinite(count) || count < 0) { return null }
  return { [tab]: count }
}

/** 资料分类口径：上传后默认未分类，由使用人在列表中就地下拉选择。 */
export const MATERIAL_CATEGORIES = ['企业资质', '产品资质', '检验报告', '说明书与包装', '其他']
export const UNCATEGORIZED = '未分类'

/** 浏览器可直接预览的格式：PDF 与图片；Word / Excel 需下载后查看。 */
const PREVIEW_KINDS = { '.pdf': 'pdf', '.jpg': 'image', '.jpeg': 'image', '.png': 'image' }

export const previewKindOf = name => PREVIEW_KINDS[extensionOf(name)] || ''
export const canPreviewMaterial = name => !!previewKindOf(name)

/** 上传时间统一按 Asia/Shanghai 展示到分钟（R-05） */
const MATERIAL_TIME_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatMaterialTime(value) {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) { return '' }
  const parts = Object.fromEntries(MATERIAL_TIME_FORMAT.formatToParts(date).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`
}

export function formatSize(bytes) {
  const size = Number(bytes) || 0
  if (size < 1024) { return `${size} B` }
  if (size < 1024 * 1024) { return `${(size / 1024).toFixed(1)} KB` }
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** 资料文件校验：类型、空文件、大小上限、重复文件。 */
export function acceptMaterialFiles(incoming, existing = []) {
  const accepted = []; const rejected = []
  for (const file of incoming) {
    let reason = ''
    if (!MATERIAL_EXTENSIONS.includes(extensionOf(file.name))) {
      reason = `仅支持 ${MATERIAL_EXTENSIONS.map(item => item.slice(1).toUpperCase()).join('、')} 文件`
    }
    else if (!file.size) { reason = '文件为空' }
    else if (file.size > MATERIAL_MAX_BYTES) { reason = '单文件上限 20 MB' }
    else if ([...existing, ...accepted].some(item => item.name === file.name && item.size === file.size)) { reason = '已存在，跳过重复文件' }
    if (reason) { rejected.push({ name: file.name, reason }) }
    else { accepted.push(file) }
  }
  return { accepted, rejected }
}
