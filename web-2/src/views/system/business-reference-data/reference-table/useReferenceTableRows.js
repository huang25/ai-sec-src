import { businessReferenceDataApi } from '@/api/backend/api/businessReferenceData'

/** 单元格编辑防抖：连续输入合并成一次保存 */
const EDIT_DEBOUNCE = 600

/**
 * 行操作：单元格编辑（本地先行 + 防抖落库 + 乐观锁）、手动新增、删除、勾选。
 */
export function createRowActions(ds) {
  const pendingEdits = new Map()
  const inFlight = new Map()
  let saveQueue = Promise.resolve()

  return {
    editCell,
    flushRow,
    flushEdits,
    openAddRow,
    closeAddRow,
    saveAddRow,
    askDeleteRow,
    cancelDeleteRow,
    confirmDeleteRow,
    toggleRow,
    toggleAllRows,
    clearRows,
    askDeleteRows,
    cancelDeleteRows,
    confirmDeleteRows,
  }

  function editCell(rowId, columnId, value) {
    if (!ds.canUpdate) {
      return
    }
    const row = ds.rows.find(item => item.id === rowId)
    if (!row) {
      return
    }
    row.cells = { ...(row.cells || {}), [columnId]: value }
    const entry = pendingEdits.get(rowId) || { sourceId: ds.currentId, changes: {}, expectedUpdatedAt: row.updatedAt, timer: null }
    entry.changes[columnId] = value
    if (entry.timer) {
      clearTimeout(entry.timer)
    }
    entry.timer = setTimeout(() => flushRow(rowId), EDIT_DEBOUNCE)
    pendingEdits.set(rowId, entry)
  }

  async function flushRow(rowId) {
    if (inFlight.has(rowId)) {
      return inFlight.get(rowId)
    }
    const task = saveQueue.then(() => savePending(rowId))
    saveQueue = task.catch(() => false)
    inFlight.set(rowId, task)
    try {
      return await task
    }
    finally {
      inFlight.delete(rowId)
    }
  }

  async function savePending(rowId) {
    while (pendingEdits.has(rowId)) {
      const entry = pendingEdits.get(rowId)
      pendingEdits.delete(rowId)
      clearTimeout(entry.timer)
      try {
        const updated = await businessReferenceDataApi.updateRow(entry.sourceId, rowId, {
          changes: entry.changes,
          expectedUpdatedAt: entry.expectedUpdatedAt,
        })
        const next = pendingEdits.get(rowId)
        if (next) {
          next.expectedUpdatedAt = updated.updatedAt
        }
        if (ds.currentId === entry.sourceId) {
          const index = ds.rows.findIndex(row => row.id === rowId)
          if (index >= 0) {
            ds.rows.splice(index, 1, {
              ...updated,
              cells: { ...updated.cells, ...(next?.changes || {}) },
            })
          }
        }
      }
      catch {
        const next = pendingEdits.get(rowId)
        clearTimeout(next?.timer)
        pendingEdits.set(rowId, { ...entry, changes: { ...entry.changes, ...(next?.changes || {}) }, timer: null })
        ds.toast('保存失败，修改已保留在页面，请重试；若有编辑冲突，请先复制内容再刷新')
        return false
      }
    }
    return true
  }

  async function flushEdits() {
    const ids = new Set([...pendingEdits.keys(), ...inFlight.keys()])
    return (await Promise.all([...ids].map(rowId => flushRow(rowId)))).every(Boolean)
  }

  function syncCount(id, count) {
    if (!Number.isInteger(count)) {
      return
    }
    if (ds.current?.id === id) {
      ds.current.rowCount = count
    }
    const item = ds.items.find(source => source.id === id)
    if (item) {
      item.rowCount = count
    }
  }

  function openAddRow() {
    ds.addRowForm = {}
    ds.addRowError = ''
    ds.addRowOpen = true
    return true
  }

  function closeAddRow() {
    ds.addRowOpen = false
    ds.addRowError = ''
  }

  async function saveAddRow() {
    const cells = {}
    for (const column of ds.allColumns) {
      cells[column.id] = String(ds.addRowForm[column.id] ?? '')
    }
    if (!Object.values(cells).some(value => value.trim())) {
      ds.addRowError = '请至少填写一个单元格'
      return false
    }
    ds.busy = true
    try {
      const id = ds.currentId
      const result = await businessReferenceDataApi.createRow(id, cells)
      syncCount(id, result.rowCount)
      closeAddRow()
      await ds.loadRows(ds.rowsPage)
      ds.toast('已新增 1 行数据')
      return true
    }
    catch (error) {
      ds.addRowError = error?.message || '新增失败'
      return false
    }
    finally {
      ds.busy = false
    }
  }

  function askDeleteRow(id) {
    if (!ds.rows.some(row => row.id === id)) {
      return false
    }
    ds.rowPendingDelete = id
    return true
  }

  function cancelDeleteRow() {
    ds.rowPendingDelete = ''
  }

  async function confirmDeleteRow() {
    const id = ds.rowPendingDelete
    ds.rowPendingDelete = ''
    if (!id) {
      return false
    }
    return removeRow(id)
  }

  async function removeRow(rowId) {
    try {
      const id = ds.currentId
      clearTimeout(pendingEdits.get(rowId)?.timer)
      await inFlight.get(rowId)
      const result = await businessReferenceDataApi.removeRow(id, rowId)
      clearTimeout(pendingEdits.get(rowId)?.timer)
      pendingEdits.delete(rowId)
      syncCount(id, result.rowCount)
      await ds.loadRows(ds.rowsPage)
      ds.rowSelection = ds.rowSelection.filter(id => id !== rowId)
      ds.toast('已删除 1 行数据')
      return true
    }
    catch {
      return false
    }
  }

  function toggleRow(id) {
    const index = ds.rowSelection.indexOf(id)
    if (index < 0) {
      ds.rowSelection.push(id)
    }
    else { ds.rowSelection.splice(index, 1) }
    return true
  }

  function toggleAllRows() {
    if (ds.allRowsSelected) {
      ds.rowSelection = []
      return true
    }
    ds.rowSelection = ds.rows.map(row => row.id)
    return true
  }

  function clearRows() {
    ds.rowSelection = []
    ds.rowsConfirmOpen = false
  }

  function askDeleteRows() {
    if (!ds.rowSelection.length) {
      ds.toast('请先勾选要删除的数据行')
      return false
    }
    ds.rowsConfirmOpen = true
    return true
  }

  function cancelDeleteRows() {
    ds.rowsConfirmOpen = false
  }

  async function confirmDeleteRows() {
    const ids = [...ds.rowSelection]
    ds.rowsConfirmOpen = false
    if (!ids.length) {
      return 0
    }
    try {
      const sourceId = ds.currentId
      ids.forEach(id => clearTimeout(pendingEdits.get(id)?.timer))
      await Promise.all(ids.map(id => inFlight.get(id)))
      const result = await businessReferenceDataApi.batchRows(sourceId, ids)
      for (const id of ids) {
        clearTimeout(pendingEdits.get(id)?.timer)
        pendingEdits.delete(id)
      }
      syncCount(sourceId, result.rowCount)
      ds.rowSelection = []
      await ds.loadRows(ds.rowsPage)
      ds.toast(`已删除 ${result.deleted} 行数据`)
      return result.deleted
    }
    catch {
      return 0
    }
  }
}
