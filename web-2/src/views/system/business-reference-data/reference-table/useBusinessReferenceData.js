import { reactive, watch } from 'vue'
import { DS_TAG_MAX, DS_TAG_MAX_LENGTH } from './business-reference-data-state.mjs'
import { createColumnActions } from './useReferenceTableColumns.js'
import { createImportActions } from './useReferenceTableImport.js'
import { createListActions } from './useReferenceTableList.js'
import { createMetaActions } from './useReferenceTableMeta.js'
import { createRowActions } from './useReferenceTableRows.js'

/**
 * 基础数据表页面状态。
 *
 * 业务数据全部来自后端接口，浏览器只保留界面状态（搜索、分页、选中）。
 * 状态定义留在这里，具体动作按域拆到 useReferenceTable*.js，
 * 各模块通过 ds.xxx 互相调用（如刷新列表、重新加载行），共用同一份响应式 store。
 */
export function useBusinessReferenceData(context) {
  const ds = reactive({
    // 列表
    ready: false,
    loading: false,
    busy: false,
    error: '',
    items: [],
    total: 0,
    page: 1,
    size: 10,
    search: '',
    tagFilter: '',
    /** 创建时间区间 [起, 止]（YYYY-MM-DD，含首尾两天；空数组=不限） */
    createdRange: [],
    // 详情
    currentId: '',
    current: null,
    detailLoading: false,
    rows: [],
    rowsTotal: 0,
    rowsPage: 1,
    rowsSize: 20,
    rowsLoading: false,
    rowKeyword: '',
    rowSelection: [],
    columnsOpen: false,
    // 编辑弹窗
    editId: '',
    editForm: { name: '', description: '', tags: [], tagDraft: '', error: '' },
    tagSuggestions: [],
    // 删除确认
    pendingDelete: null,
    rowsConfirmOpen: false,
    rowPendingDelete: '',
    // 导入
    importFile: null,
    importPreview: null,
    importName: '',
    /** 导入时附加的标签（数组，与「编辑信息」同款 chips 交互） */
    importTags: [],
    importTagDraft: '',
    // 重新导入 / 追加数据
    reimportId: '',
    reimportFile: null,
    reimportPreview: null,
    /** reimport 覆盖式重导入 / append 只增不改 */
    reimportMode: 'reimport',
    /** 重导入时是否把手工新增/追加的增量行保留在当前表 */
    includeIncremental: true,
    // 新增行
    addRowOpen: false,
    addRowForm: {},
    addRowError: '',
    // 本地数据迁移
    legacyCount: 0,
    legacyNames: [],

    tagMax: DS_TAG_MAX,
    tagMaxLength: DS_TAG_MAX_LENGTH,
    toast: context.toast || (() => {}),
    perms: context.perms || [],

    get canImport() { return ds.perms.includes('system:business-reference-data:import') },
    get canUpdate() { return ds.perms.includes('system:business-reference-data:update') },
    get canDelete() { return ds.perms.includes('system:business-reference-data:delete') },
    get canExport() { return ds.perms.includes('system:business-reference-data:export') },

    get sources() { return ds.items },
    get list() { return { rows: ds.items, total: ds.total, page: ds.page } },
    get currentPage() { return ds.page },
    get activeColumns() { return (ds.current?.columns || []).filter(column => column.active) },
    get allColumns() { return ds.current?.columns || [] },
    get editTarget() { return ds.items.find(item => item.id === ds.editId) || null },
    get reimportTarget() { return ds.items.find(item => item.id === ds.reimportId) || null },
    get selectedRowCount() { return ds.rowSelection.length },
    get allRowsSelected() { return !!ds.rows.length && ds.rowSelection.length === ds.rows.length },
    get rowPendingIndex() { return ds.rows.findIndex(row => row.id === ds.rowPendingDelete) + 1 },
    get legacyStorageKey() { return context.storageKey || '' },
  })

  Object.assign(
    ds,
    createListActions(ds, context),
    createMetaActions(ds),
    createColumnActions(ds),
    createRowActions(ds),
    createImportActions(ds),
  )

  // 搜索/创建时间/换每页条数回第 1 页；页码变化本身由下面的 watcher 触发加载
  watch(() => [ds.search, ds.size, ds.tagFilter, ds.createdRange[0], ds.createdRange[1]], () => {
    if (ds.page !== 1) {
      ds.page = 1
      return
    }
    ds.refresh()
  })

  // 翻页只改页码（PageNav emit），这里补上实际加载，否则点「下一页」不会重新取数据
  watch(() => ds.page, () => {
    ds.refresh()
  })

  return ds
}
