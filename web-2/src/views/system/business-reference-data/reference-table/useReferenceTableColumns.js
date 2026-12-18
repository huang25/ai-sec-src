import { businessReferenceDataApi } from '@/api/backend/api/businessReferenceData'
import { applyDetail } from './business-reference-data-utils.js'

/** 有效列开关的合并窗口：400ms 内的多次点击合并成一次批量请求 */
const COLUMN_FLUSH_DELAY = 400

/**
 * 有效列开关支持防抖合并提交。
 *
 * 开关状态在本地立即翻转，避免每次点击都打接口；关闭弹窗时立即落库。
 */
export function createColumnActions(ds) {
  const pendingChanges = new Map()
  let pendingSourceId = null
  let flushTimer = null
  let saving = null

  return {
    openColumns,
    closeColumns,
    setColumnActive,
    flushColumnChanges,
  }

  function openColumns() {
    ds.columnsOpen = true
    return true
  }

  /** 关闭弹窗时把还没提交的有效列变更立即落库 */
  async function closeColumns() {
    if (await flushColumnChanges()) {
      ds.columnsOpen = false
    }
  }

  function applyColumns(sourceId, columns) {
    if (ds.current?.id === sourceId) {
      ds.current.columns = pendingSourceId === sourceId && pendingChanges.size
        ? columns.map(column => ({ ...column, active: pendingChanges.get(column.id) ?? column.active }))
        : columns
    }
    applyDetail(ds, {
      id: sourceId,
      activeColumnCount: columns.filter(column => column.active).length,
      columnCount: columns.length,
    })
  }

  async function refreshUpdatedAt(sourceId) {
    try {
      const { updatedAt } = await businessReferenceDataApi.detail(sourceId)
      const listItem = ds.items.find(item => item.id === sourceId)
      const current = ds.current?.id === sourceId ? ds.current : null
      if ([listItem, current].some(item => Date.parse(item?.updatedAt) > Date.parse(updatedAt))) {
        return
      }
      applyDetail(ds, { id: sourceId, updatedAt })
    }
    catch {
      // 列变更已保存，详情读取失败时保留最新列状态。
    }
  }

  function flushColumnChanges() {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (!saving && pendingChanges.size) {
      saving = savePendingColumns().finally(() => {
        saving = null
      })
    }
    return saving ?? Promise.resolve(true)
  }

  async function savePendingColumns() {
    let saved = true
    while (pendingChanges.size) {
      const sourceId = pendingSourceId
      const changes = [...pendingChanges.entries()].map(([columnId, active]) => ({ columnId, active }))
      pendingChanges.clear()
      try {
        if (!await ds.flushEdits()) {
          saved = false
          await reloadColumns(sourceId)
          continue
        }
        const columns = await businessReferenceDataApi.updateColumns(sourceId, changes)
        applyColumns(sourceId, columns)
        await refreshUpdatedAt(sourceId)
      }
      catch {
        saved = false
        await reloadColumns(sourceId)
      }
    }
    return saved
  }

  async function reloadColumns(sourceId) {
    if (ds.current?.id !== sourceId) {
      return
    }
    try {
      applyColumns(sourceId, await businessReferenceDataApi.columns(sourceId))
    }
    catch {}
  }

  function setColumnActive(id, columnId, active) {
    if (ds.currentId !== id) {
      return false
    }
    const column = ds.allColumns.find(item => item.id === columnId)
    if (!column) {
      return false
    }
    column.active = !!active
    pendingSourceId = id
    pendingChanges.set(columnId, !!active)
    if (flushTimer) {
      clearTimeout(flushTimer)
    }
    flushTimer = setTimeout(() => {
      flushColumnChanges()
    }, COLUMN_FLUSH_DELAY)
    return true
  }
}
