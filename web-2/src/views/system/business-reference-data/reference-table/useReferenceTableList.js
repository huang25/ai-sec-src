import { businessReferenceDataApi } from '@/api/backend/api/businessReferenceData'
import { importXlsx } from './business-reference-data-utils.js'

/**
 * 列表与详情：加载、翻页、进入/退出「管理数据」、旧本地数据迁移。
 *
 * 只操作传入的响应式 store；跨模块动作（如刷新行、落库未保存的编辑）走 ds.xxx，
 * 保证拆分成多个模块后仍共用同一份状态。
 */
export function createListActions(ds, context) {
  let rowRequest = 0
  let listRequest = 0
  let detailRequest = 0
  return {
    init,
    refresh,
    openDetail,
    closeDetail,
    loadRows,
    setRowPage,
    migrateLocal,
  }

  async function init() {
    if (ds.ready) {
      return
    }
    ds.ready = true
    detectLegacy()
    await refresh()
  }

  function detectLegacy() {
    if (!context.storageKey || typeof localStorage === 'undefined') {
      return
    }
    try {
      const raw = localStorage.getItem(context.storageKey)
      const sources = raw ? JSON.parse(raw)?.sources : null
      if (!Array.isArray(sources) || !sources.length) {
        return
      }
      ds.legacyCount = sources.length
      ds.legacyNames = sources.map(source => source.name).slice(0, 5)
    }
    catch {
      ds.legacyCount = 0
    }
  }

  /** 旧版本存在浏览器里的基础数据表转成 Excel 上传，成功后清掉本地键 */
  async function migrateLocal() {
    if (ds.busy || !ds.canImport) {
      return 0
    }
    ds.busy = true
    try {
      return await migrateStoredSources()
    }
    finally {
      ds.busy = false
    }
  }

  async function migrateStoredSources() {
    const key = context.storageKey
    const raw = key && typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
    if (!raw) {
      return 0
    }
    const snapshot = JSON.parse(raw)
    const sources = snapshot.sources || []
    const remaining = [...sources]
    const XLSX = await importXlsx()
    let migrated = 0
    for (const source of sources) {
      const columns = source.columns || []
      const matrix = [
        columns.map(column => column.label),
        ...(source.rows || []).map(row => columns.map(column => String(row.cells?.[column.key] ?? ''))),
      ]
      if (!matrix.length || !matrix[0].length) {
        continue
      }
      try {
        const buffer = XLSX.write({ SheetNames: ['基础数据表'], Sheets: { 基础数据表: XLSX.utils.aoa_to_sheet(matrix) } }, { type: 'array', bookType: 'xlsx' })
        const name = `${source.name || '基础数据表'}.xlsx`
        const file = new File([buffer], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        await businessReferenceDataApi.importCommit(file, name, {
          name: source.name,
          description: source.description || '',
          tags: (source.tags || []).join(','),
        })
        remaining.splice(remaining.indexOf(source), 1)
        if (remaining.length) {
          localStorage.setItem(key, JSON.stringify({ ...snapshot, sources: remaining }))
        }
        else { localStorage.removeItem(key) }
        migrated += 1
      }
      catch {
        // 单个失败不影响其它基础数据表，失败项仍留在本地
      }
    }
    if (migrated) {
      ds.legacyCount = remaining.length
      ds.legacyNames = remaining.slice(0, 5).map(item => item.name)
      await refresh()
    }
    ds.toast(migrated ? `已迁移 ${migrated} 个本地基础数据表` : '本地基础数据表迁移失败，原数据仍保留在浏览器')
    return migrated
  }

  async function refresh() {
    const request = ++listRequest
    ds.loading = true
    ds.error = ''
    try {
      const result = await businessReferenceDataApi.list({
        page: ds.page,
        pageSize: ds.size,
        tag: ds.tagFilter || undefined,
        keyword: ds.search.trim() || undefined,
        startDate: ds.createdRange[0] || undefined,
        endDate: ds.createdRange[1] || undefined,
      })
      if (request !== listRequest) {
        return
      }
      const total = Number(result.total) || 0
      const lastPage = Math.max(1, Math.ceil(total / Math.max(1, Number(ds.size) || 1)))
      // 末页删空后后端仍按请求页返回空列表：把页码拉回末页，交给 page watcher 重新加载
      if (!result.items.length && ds.page > lastPage) {
        ds.items = []
        ds.total = total
        ds.page = lastPage
        return
      }
      ds.items = result.items
      ds.total = result.total
      ds.page = result.page
    }
    catch (error) {
      if (request !== listRequest) {
        return
      }
      ds.error = error?.message || '基础数据表加载失败'
    }
    finally {
      if (request === listRequest) {
        ds.loading = false
      }
    }
  }

  async function openDetail(id) {
    if (ds.current && !await ds.flushColumnChanges()) {
      return false
    }
    const request = ++detailRequest
    ++rowRequest
    ds.currentId = id
    ds.rowSelection = []
    ds.columnsOpen = false
    ds.rowsPage = 1
    ds.rowKeyword = ''
    ds.detailLoading = true
    try {
      const detail = await businessReferenceDataApi.detail(id)
      if (request !== detailRequest) {
        return
      }
      ds.current = detail
      await ds.loadRows(1)
    }
    catch {
      if (request === detailRequest) {
        ds.current = null
      }
    }
    finally {
      if (request === detailRequest) {
        ds.detailLoading = false
      }
    }
  }

  async function closeDetail() {
    if (!await ds.flushEdits() || !await ds.flushColumnChanges()) {
      return false
    }
    ++detailRequest
    ++rowRequest
    ds.rowsLoading = false
    ds.detailLoading = false
    ds.currentId = ''
    ds.current = null
    ds.rows = []
    ds.rowsTotal = 0
    ds.rowSelection = []
    ds.columnsOpen = false
    ds.addRowOpen = false
  }

  async function loadRows(page) {
    if (!ds.currentId) {
      return
    }
    const next = Math.max(1, Number(page) || 1)
    const request = ++rowRequest
    ds.rowsLoading = true
    try {
      const result = await businessReferenceDataApi.rows(ds.currentId, {
        page: next,
        pageSize: ds.rowsSize,
        keyword: ds.rowKeyword.trim() || undefined,
      })
      if (request !== rowRequest) {
        return
      }
      const total = Number(result.total) || 0
      const lastPage = Math.max(1, Math.ceil(total / Math.max(1, Number(ds.rowsSize) || 1)))
      // 删空末页（或筛选后当前页越界）时后端仍按请求页返回空数组，
      // 这里回退到最后一个有效页，避免停在失效页码、表格一行都不显示
      if (!result.items.length && next > lastPage) {
        ds.rowsTotal = total
        return loadRows(lastPage)
      }
      ds.rows = result.items
      ds.rowsTotal = result.total
      ds.rowsPage = result.page
      const ids = new Set(result.items.map(row => row.id))
      ds.rowSelection = ds.rowSelection.filter(id => ids.has(id))
    }
    catch {
      if (request !== rowRequest) {
        return
      }
      ds.rows = []
      ds.rowsTotal = 0
    }
    finally {
      if (request === rowRequest) {
        ds.rowsLoading = false
      }
    }
  }

  async function setRowPage(page) {
    if (!await ds.flushEdits()) {
      return false
    }
    return ds.loadRows(page)
  }
}
