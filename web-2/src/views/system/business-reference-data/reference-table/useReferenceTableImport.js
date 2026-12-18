import { businessReferenceDataApi, REFERENCE_EXPORT_REQUEST_TIMEOUT_MS } from '@/api/backend/api/businessReferenceData'
import { useUserStore } from '@/store/modules/user'
import { baseApiUrl } from '@/utils/request'
import { checkTag, normalizeTags } from './business-reference-data-state.mjs'
import { baseName, CSV_EXPORT_THRESHOLD, importXlsx, saveBlob, validateFile } from './business-reference-data-utils.js'

/** 流式 CSV 下载的超时保护（毫秒） */

/**
 * 导入相关：新建导入、重新导入（覆盖）、追加数据（只增）、导出。
 *
 * 导出分两条路：小表仍由前端生成 xlsx（可带格式），大表走后端流式 CSV，
 * 避免把整表行一次性拉进浏览器内存。
 */
export function createImportActions(ds) {
  return {
    importFiles,
    previewImport,
    cancelImport,
    confirmImport,
    toggleImportColumn,
    addImportTag,
    removeImportTag,
    pickImportTag,
    beginReimport,
    selectReimportFile,
    setIncludeIncremental,
    newTableFromReimportFile,
    cancelReimport,
    confirmReimport,
    exportSource,
    downloadImportErrors,
    changeImportSheet,
    changeReimportSheet,
  }

  async function importFiles(files) {
    const list = Array.from(files || [])
    if (list.length && !ds.busy) {
      await previewImport(list[0])
      if (list.length > 1) {
        ds.toast('请逐个预览并确认文件，本次先处理第一个文件')
      }
    }
  }

  function changeImportSheet(sheetName) {
    return previewImport(ds.importFile, {
      name: ds.importName,
      tags: ds.importTags,
      sheetName,
      // 换工作表后表头可能不同：已取消的列交给后端按新表头重新匹配，匹配不上的自动忽略
      excludeColumns: ds.importPreview?.excludedColumns || [],
    })
  }

  function changeReimportSheet(sheetName) {
    return selectReimportFile(ds.reimportFile, ds.reimportPreview?.targetId, sheetName)
  }

  function downloadImportErrors(preview) {
    const rows = [['原始文件行号', '列名', '原因'], ...(preview.errors || []).map(e => [e.row, e.column || '', e.reason])]
    const csv = `\uFEFF${rows.map(row => row.map((value) => {
      let text = String(value)
      if (/^[\s]*[=+@-]/.test(text)) {
        text = `'${text}`
      }
      return `"${text.replace(/"/g, '""')}"`
    }).join(',')).join('\r\n')}`
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), '导入错误明细.csv')
  }

  async function previewImport(file, meta = {}) {
    const reason = validateFile(file)
    if (reason) {
      ds.toast(reason)
      return false
    }
    ds.busy = true
    try {
      ds.importFile = file
      ds.importName = meta.name || baseName(file.name)
      if (meta.tags !== undefined) {
        ds.importTags = normalizeTags(meta.tags)
      }
      ds.importPreview = await businessReferenceDataApi.importPreview(file, file.name, {
        sheetName: meta.sheetName,
        name: ds.importName,
        tags: serializeTags(ds.importTags),
        excludeColumns: serializeExcludeColumns(meta.excludeColumns),
      })
      // 历史标签备选：导入弹窗里可直接点选
      ds.loadTagSuggestions?.('')
      return true
    }
    catch {
      ds.importPreview = null
      ds.importFile = null
      return false
    }
    finally {
      ds.busy = false
    }
  }

  /** 点列标签取消/恢复：取消的列不建列、不写该列数据；至少保留一列 */
  async function toggleImportColumn(label) {
    const preview = ds.importPreview
    if (!preview || !ds.importFile || ds.busy) {
      return false
    }
    const allColumns = preview.fileColumns || preview.columns || []
    const excluded = [...(preview.excludedColumns || [])]
    const index = excluded.indexOf(label)
    if (index >= 0) {
      excluded.splice(index, 1)
    }
    else {
      if (excluded.length >= allColumns.length - 1) {
        ds.toast('至少保留一列')
        return false
      }
      excluded.push(label)
    }
    return previewImport(ds.importFile, {
      name: ds.importName,
      tags: ds.importTags,
      sheetName: preview.sheetName,
      excludeColumns: excluded,
    })
  }

  /** 导入弹窗的标签：与「编辑信息」同款校验，历史标签点一下即填入 */
  function addImportTag(text) {
    const result = checkTag(ds.importTags, text ?? ds.importTagDraft)
    if (result.error) {
      ds.toast(result.error)
      return false
    }
    ds.importTags.push(result.tag)
    ds.importTagDraft = ''
    return true
  }

  function pickImportTag(tag) {
    if (ds.importTags.includes(tag)) {
      ds.importTagDraft = ''
      return false
    }
    return addImportTag(tag)
  }

  function removeImportTag(tag) {
    const index = ds.importTags.indexOf(tag)
    if (index < 0) {
      return false
    }
    ds.importTags.splice(index, 1)
    return true
  }

  function cancelImport() {
    ds.importFile = null
    ds.importPreview = null
    ds.importName = ''
    ds.importTags = []
    ds.importTagDraft = ''
  }

  async function confirmImport() {
    if (!ds.importFile || ds.importPreview?.valid === false) {
      return false
    }
    ds.busy = true
    try {
      await businessReferenceDataApi.importCommit(ds.importFile, ds.importFile.name, {
        sheetName: ds.importPreview.sheetName,
        name: ds.importName || baseName(ds.importFile.name),
        tags: serializeTags(ds.importTags),
        excludeColumns: serializeExcludeColumns(ds.importPreview.excludedColumns),
      })
      cancelImport()
      ds.page = 1
      await ds.refresh()
      ds.toast('基础数据表导入成功')
      return true
    }
    catch {
      return false
    }
    finally {
      ds.busy = false
    }
  }

  function beginReimport(id, mode = 'reimport') {
    const target = ds.items.find(item => item.id === id)
    if (!target) {
      return false
    }
    if (ds.busy) {
      ds.toast('正在导入，请稍候')
      return false
    }
    ds.reimportPreview = null
    ds.reimportId = id
    ds.reimportMode = mode
    return true
  }

  async function selectReimportFile(file, fallbackTargetId, sheetName) {
    const targetId = ds.reimportId || fallbackTargetId
    ds.reimportId = ''
    if (!targetId || !file) {
      return false
    }
    const reason = validateFile(file)
    if (reason) {
      ds.toast(`重新导入失败：${reason}`)
      return false
    }
    ds.busy = true
    try {
      const selectedSheet = sheetName || (ds.reimportFile === file ? ds.reimportPreview?.sheetName : undefined)
      ds.reimportFile = file
      const preview = ds.reimportMode === 'append'
        ? await businessReferenceDataApi.appendPreview(targetId, file, file.name, selectedSheet)
        : await businessReferenceDataApi.reimportPreview(targetId, file, file.name, ds.includeIncremental, selectedSheet)
      preview.targetId = targetId
      preview.mode = ds.reimportMode
      ds.reimportPreview = preview
      return true
    }
    catch {
      ds.reimportFile = null
      ds.reimportPreview = null
      return false
    }
    finally {
      ds.busy = false
    }
  }

  /** 切换"带入增量数据"后重新预览，让差异统计即时反映 */
  async function setIncludeIncremental(value) {
    ds.includeIncremental = !!value
    if (ds.reimportMode !== 'reimport' || !ds.reimportFile || !ds.reimportPreview?.targetId) {
      return false
    }
    return selectReimportFile(ds.reimportFile, ds.reimportPreview.targetId)
  }

  /**
   * 列结构不一致时就近改走「导入数据表」：沿用当前已选文件与工作表直接打开新建预览，
   * 用户不必取消、回到列表页再重新选一次文件。
   */
  async function newTableFromReimportFile() {
    const file = ds.reimportFile
    const preview = ds.reimportPreview
    if (!file || !preview?.columnMismatch) {
      return false
    }
    const target = ds.items.find(item => item.id === preview.targetId)
    // 与原表同名会被后端拒绝，默认加「（新）」后缀，用户可在新弹窗里改名
    const base = String(target?.name || baseName(file.name) || '未命名基础数据表').slice(0, 96)
    const name = `${base}（新）`
    const selectedSheet = preview.sheetName
    cancelReimport()
    // 新建表是另一份数据，不继承重导入流程里的标签
    ds.importTags = []
    ds.importTagDraft = ''
    return previewImport(file, { name, sheetName: selectedSheet })
  }

  function cancelReimport() {
    ds.reimportFile = null
    ds.reimportPreview = null
    ds.reimportId = ''
  }

  async function confirmReimport() {
    const preview = ds.reimportPreview
    const file = ds.reimportFile
    if (!preview || !file || preview.valid === false) {
      return false
    }
    const targetId = preview.targetId
    const mode = ds.reimportMode
    ds.busy = true
    try {
      const result = mode === 'append'
        ? await businessReferenceDataApi.appendCommit(targetId, file, file.name, preview.sheetName)
        : await businessReferenceDataApi.reimportCommit(targetId, file, file.name, ds.includeIncremental, preview.sheetName)
      cancelReimport()
      await ds.refresh()
      if (ds.currentId === targetId) {
        await ds.openDetail(targetId)
      }
      ds.toast(mode === 'append'
        ? `已追加 ${result.added} 行，当前共 ${result.rowCount} 行`
        : `已重新导入：${result.rowCount} 行 × ${result.columnCount} 列`)
      return true
    }
    catch {
      return false
    }
    finally {
      ds.busy = false
    }
  }

  async function exportSource(id, purpose = 'business') {
    const target = ds.items.find(item => item.id === id)
    if (!target) {
      return false
    }
    try {
      // 大表走流式 CSV：内存占用与表大小无关，避免浏览器一次性生成工作簿
      if ((target.rowCount || 0) > CSV_EXPORT_THRESHOLD) {
        const ok = await exportCsv(id, target, purpose)
        if (ok) {
          ds.toast(`已导出「${target.name}」的 CSV（${target.rowCount} 行）`)
        }
        return ok
      }

      const XLSX = await importXlsx()
      const result = await businessReferenceDataApi.exportPurpose(id, purpose)
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(result.matrix), '基础数据表')
      XLSX.writeFile(book, result.fileName)
      ds.toast(`已导出「${target.name}」的 ${result.columnCount} 列`)
      return true
    }
    catch {
      ds.toast('导出失败或超时，请稍后重试')
      return false
    }
  }

  /** 流式 CSV 下载：带 token 直连（CSV 不是 JSON 包装，绕开统一响应拦截器） */
  async function exportCsv(id, target, purpose) {
    const userStore = useUserStore()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REFERENCE_EXPORT_REQUEST_TIMEOUT_MS)
    ds.busy = true
    try {
      const apiBase = new URL(baseApiUrl || '/', window.location.origin)
      // 相对配置只允许同源；独立部署的 API 须配置完整 HTTP(S) 地址。
      if (!['http:', 'https:'].includes(apiBase.protocol)
        || (apiBase.origin !== window.location.origin && !/^https?:\/\//i.test(baseApiUrl))) {
        throw new Error('下载服务地址无效')
      }
      const prefix = apiBase.pathname.replace(/\/+$/, '').replace(/\/api$/, '')
      const url = new URL(apiBase.origin)
      url.pathname = `${prefix}/api/system/business-reference-data/${encodeURIComponent(id)}/export/${encodeURIComponent(purpose)}`
      url.searchParams.set('format', 'csv')
      const response = await fetch(url, {
        redirect: 'error',
        headers: userStore.token ? { Authorization: `Bearer ${userStore.token}` } : {},
        signal: controller.signal,
      })
      if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('text/csv')) {
        throw new Error('导出失败')
      }
      const blob = await response.blob()
      saveBlob(blob, csvFileName(target.name))
      return true
    }
    catch {
      ds.toast('导出失败或超时，请稍后重试')
      return false
    }
    finally {
      clearTimeout(timer)
      ds.busy = false
    }
  }

  function csvFileName(name) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const safeName = String(name || '基础数据表').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
    return `${safeName}-${stamp}.csv`
  }
}

/** 标签接口仍以逗号分隔的字符串接收 */
function serializeTags(tags) {
  const list = normalizeTags(tags)
  return list.length ? list.join(',') : undefined
}

/** 取消列用 JSON 数组传：表头文本本身可能含逗号 */
function serializeExcludeColumns(columns) {
  return columns?.length ? JSON.stringify(columns) : undefined
}
