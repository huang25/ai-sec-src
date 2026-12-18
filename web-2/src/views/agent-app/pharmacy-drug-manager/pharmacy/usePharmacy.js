import { reactive, ref, watch } from 'vue'
import { drugApi } from '@/api/backend/api/pharmacyDrug'
import { pharmacyMaterialsApi, saveBlob } from '@/api/backend/api/pharmacyMaterials'
import { request } from '@/utils/request'
import { loadRemoteOptions, resolveForm } from './compile-schema.mjs'
import { acceptFiles, acceptMaterialFiles, canPreviewMaterial, formatMaterialTime, formatSize, MATERIAL_CATEGORIES, MATERIAL_EXTENSIONS, materialsDrugOf, materialTypeLabel, NODE_LABEL_FALLBACK, nodes, statuses, tabCountPatch, UNCATEGORIZED } from './pharmacy-state.mjs'

const now = () => new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })

/** 审核队列（药品切换器/上下条）一次最多拉取的药品数 */
const REVIEW_QUEUE_LIMIT = 200

/** 节点显示名：优先后端返回的角色名映射（p.nodeLabels），其次保底中文 */
const nodeLabel = (node, nodeLabels) => nodeLabels?.[node] || NODE_LABEL_FALLBACK[node] || node

/** 后端药品行 → 前端列表行（保持前端形状：fileName/name/size/pages） */
function mapDrugRow(item) {
  return {
    id: item.id,
    name: item.name,
    /** 生产企业：同名药品靠它区分（下拉 label 用），未识别时为空 */
    manufacturer: item.manufacturer || '',
    fileName: item.sourceFileName || '',
    /** 导入时间（建档时间）：列表展示用，与「待入库」排序依据同一字段 */
    createdAt: item.createdAt ? formatMaterialTime(item.createdAt) : '',
    size: Number(item.fileSize) || 0,
    pages: item.pages || 1,
    status: item.status,
    node: item.node,
    category: item.category || '',
    /** 最后操作节点/时间：接口仅在已核对、待入库、已入库口径返回（与「操作记录」同源） */
    reviewedNode: item.reviewedNode || '',
    reviewedAt: item.reviewedAt ? formatMaterialTime(item.reviewedAt) : '',
    /**
     * 时间列展示值：没有操作日志的历史药品（导入记账上线前建档）回落到创建时间，
     * 避免「刚导入却是 —」。操作记录入口仍只看 reviewedAt（有日志才可点，避免空弹窗）。
     */
    lastActiveAt: item.reviewedAt ? formatMaterialTime(item.reviewedAt) : (item.createdAt ? formatMaterialTime(item.createdAt) : ''),
    values: {},
  }
}

/** 必填缺失判断：checkbox 空数组、其他空文本/null */
const isBlank = value => (Array.isArray(value) ? value.length === 0 : (value == null || String(value).trim() === ''))

/** 可提交识别任务的状态（后端 recognize 只接受这两种） */
const isRetryable = drug => drug?.status === '待识别' || drug?.status === '识别失败'

/**
 * 后端详情 → 前端字段核对结构（form_data JSON 单层驱动，动态表单）。
 * values 直读 JSON 字段 value，来源由字段 source 标记（manual=手工）；
 * ocrFields 溯源来自 evidence（识别状态永久保留，作绿点标记）。
 */
function mapDrugDetail(detail) {
  const formData = detail.formData
  const rows = Array.isArray(formData?.fields) ? formData.fields : []
  const fields = []
  const values = {}
  const ocrFields = {}
  for (const item of rows) {
    if (!item?.code)
      continue
    fields.push({
      code: item.code,
      label: item.label ?? item.code,
      type: item.type || 'input',
      group: item.group || 'basic',
      order: item.order ?? 0,
      required: !!item.required,
      span: item.span ?? undefined,
      placeholder: item.placeholder ?? undefined,
      props: item.props || {},
      options: item.options || undefined,
      /** 平台编码字段的中文名（draft 的 value_label）：核对页按它展示，提交仍是编码 */
      valueLabel: item.value_label || undefined,
    })
    values[item.code] = {
      value: item.value ?? null,
      source: item.source === 'manual' ? '手工' : '识别',
    }
    const evidence = item.evidence
    ocrFields[item.code] = {
      page: evidence?.page ?? null,
      bbox: evidence?.bbox_norm ?? null,
      status: evidence?.status === 'ok'
        ? (typeof evidence.method === 'string' && evidence.method.startsWith('derive_') ? 'derived' : 'ok')
        : 'missing',
      method: evidence?.method ?? null,
    }
  }
  // 分组：groups 定义 + 字段关联聚合（groupLabel 从 groups 查）
  const groupMap = new Map()
  for (const group of (formData?.groups || []))
    groupMap.set(group.code, { code: group.code, label: group.label, order: group.order ?? 0 })
  for (const field of fields) {
    if (!groupMap.has(field.group))
      groupMap.set(field.group, { code: field.group, label: field.group, order: 0 })
  }

  const base = mapDrugRow(detail)
  return {
    ...base,
    values: { ...base.values, ...values },
    fields,
    formGroups: [...groupMap.values()],
    formDataRaw: formData || null,
    formSchema: {
      groups: [...groupMap.values()],
      fields,
      linkages: Array.isArray(formData?.linkages) ? formData.linkages : [],
    },
    ocrFields,
    pageImages: (detail.pageImages || []).map(img => ({ page: img.page, url: img.url })),
    reviewHints: detail.reviewHints || null,
  }
}

/** 收集当前药品全部字段值（fieldCode → 控件类型原值），暂存/审核提交用（原值直传，不再序列化成字符串） */
function collectFieldValues(drug) {
  const values = {}
  for (const field of (drug?.fields || [])) {
    const entry = drug.values[field.code]
    values[field.code] = entry ? entry.value : null
  }
  return values
}

/**
 * 品名（genericName）改动后同步本地显示名：页头标题、列表行、切换药品队列都读 name，
 * 只改后端不同步本地，页面会一直显示建档时的旧名字，直到下次整页刷新。
 */
function applyDrugName(values, drug) {
  const name = typeof values?.genericName === 'string' ? values.genericName.trim() : ''
  if (!name || !drug) {
    return
  }
  drug.name = name
  for (const row of data.rows) {
    if (row.id === drug.id) {
      row.name = name
    }
  }
  for (const list of [reviewQueue.value, materialsQueue.value]) {
    for (const item of list) {
      if (item.id === drug.id) {
        item.name = name
      }
    }
  }
  if (materialsRow.value?.id === drug.id) {
    materialsRow.value.name = name
  }
}

/**
 * 终审视角（管理员 / IT 部确认——角色列表的首个与倒数第二个）：TAB 用「待入库 / 已入库」，
 * 按审核节点是否为入库终态 stored 区分；其他部门角色仍用「待核对 / 已核对」。
 */
const isStoreQueue = roles => (roles || []).includes('admin') || (roles || []).includes('it')

export function usePharmacy(context) {
  /**
   * 后端数据源，无本地回退
   */
  const fallback = false
  /** 当前账号是否走「待入库 / 已入库」口径 */
  const storeQueue = isStoreQueue(context.roles)
  const data = reactive({ rows: [], total: 0 })
  const reviewQueue = ref([])
  const materialsQueue = ref([])
  /** 点进来的那一行药品：列表 TAB 口径与资料队列不同，不能只靠队列判定（见 materialsDrugOf） */
  const materialsRow = ref(null)
  const currentDetail = ref(null)
  let listToken = 0
  let listTimer = null
  let materialToken = 0
  let materialTimer = null

  /** TAB 对应的接口参数：终审视角用 storeState，其他角色用 reviewState */
  function tabParams(tab, extra = {}) {
    return storeQueue ? { ...extra, storeState: tab } : { ...extra, reviewState: tab }
  }

  async function loadDrugs() {
    const token = ++listToken
    // 先清空旧行：切 TAB / 改搜索后响应回来前不显示上一轮的行，
    // 否则「接口返回 0 条但界面还挂着几条旧记录」会被当成数据错乱
    data.rows = []
    data.total = 0
    p.listLoading = true
    try {
      const result = await drugApi.list(tabParams(p.tab, {
        page: p.page,
        pageSize: p.size,
        search: p.search.trim() || undefined,
        // 状态筛选只在商品部录入的「待核对」TAB 生效，其余情况不过滤（下拉也已隐藏）
        status: p.showStatusFilter ? p.statusFilter : 'all',
        // 「全部节点」下拉仅管理员可见，非管理员恒按自己节点口径取数
        node: p.canFilterNode ? p.nodeFilter : 'all',
        startDate: p.dateRange[0] || undefined,
        endDate: p.dateRange[1] || undefined,
      }))
      if (token !== listToken) { return }
      // 响应自检：有行却没有 total（0 / 缺失）时，界面会出现「有数据 + 空态」并存，留个线索到控制台
      if (result.items.length && !result.total) {
        console.warn('[pharmacy] 列表响应的 total 与 items 不一致', { total: result.total, items: result.items.length })
      }
      data.rows = result.items.map(mapDrugRow)
      data.total = result.total
      p.page = result.page
      // 无筛选时列表 total 与角标同口径，顺手校正当前 TAB 角标：切 TAB / 翻页 / 审批后
      // 角标不再停在进入页面时的旧值（否则会出现「角标 11、列表 3 条」）
      const patch = tabCountPatch(p.tab, {
        keyword: p.search,
        status: p.showStatusFilter ? p.statusFilter : 'all',
        node: p.canFilterNode ? p.nodeFilter : 'all',
      }, result.total)
      if (patch) { p.tabCounts = { ...p.tabCounts, ...patch } }
      if (result.nodeLabels) { p.nodeLabels = result.nodeLabels }
    }
    catch (error) {
      if (token === listToken) {
        data.rows = []
        data.total = 0
        context.toast(error?.message || '药品列表加载失败，请稍后刷新')
      }
    }
    finally {
      if (token === listToken) { p.listLoading = false }
    }
  }

  function scheduleListLoad() {
    clearTimeout(listTimer)
    listTimer = setTimeout(() => { loadDrugs() }, 220)
  }

  /**
   * TAB 数量角标：当前口径下两个 TAB 各自的总数（只取 total，不带搜索/状态/节点筛选），
   * 与模型服务页预取角标同一做法。
   */
  async function loadTabCounts() {
    // 角标按当前角色实际提供的 TAB 取（商品部录入只有待核对）
    const ids = p.tabs.map(tab => tab.id)
    const results = await Promise.allSettled(
      ids.map(id => drugApi.list(tabParams(id, { page: 1, pageSize: 1 }))),
    )
    const next = {}
    ids.forEach((id, index) => {
      const result = results[index]
      next[id] = result.status === 'fulfilled' ? result.value.total || 0 : 0
    })
    p.tabCounts = next
  }

  /** 操作记录动作显示名（与后端 action 一一对应：导入建档 / 审核三动作 / 删除） */
  const REVIEW_ACTION_LABEL = { import: '导入', pass: '通过', reject: '驳回', save: '暂存', delete: '删除' }

  /**
   * 拉取操作记录某一页（弹窗内分页）：后端已把 pass 日志的节点反推成实际操作节点并附中文操作人。
   * 记录较多时按页加载，保证能翻到全部历史。
   */
  async function loadReviewLogs(drugId, page = p.logsPage) {
    p.logsLoading = true
    try {
      const result = await drugApi.reviewLogs(drugId, { page, pageSize: p.logsSize })
      // 请求返回前可能已关闭弹窗或切到别的药品
      if (!p.logsDrug || p.logsDrug.id !== drugId) { return }
      p.logsRows = (result.items || []).map(row => ({
        id: row.id,
        operatorName: row.operatorName || `用户 ${row.operatorId}`,
        node: row.node,
        action: row.action,
        actionLabel: REVIEW_ACTION_LABEL[row.action] || row.action,
        comment: row.comment || '',
        time: formatMaterialTime(row.createdAt),
      }))
      p.logsTotal = result.total || 0
      p.logsPage = result.page || page
      p.logsSize = result.pageSize || p.logsSize
    }
    catch {
      context.toast('操作记录加载失败，请稍后重试')
    }
    finally {
      p.logsLoading = false
    }
  }

  /** 打开「操作记录」弹窗：从第一页开始，点开才请求 */
  function openReviewLogs(drug) {
    p.logsDrug = { id: drug.id, name: drug.name }
    p.logsRows = []
    p.logsTotal = 0
    p.logsPage = 1
    p.logsOpen = true
    loadReviewLogs(drug.id, 1)
  }

  /** 已识别药品队列：字段核对上下条共用 */
  async function loadReviewQueue() {
    try {
      const result = await drugApi.list({ page: 1, pageSize: REVIEW_QUEUE_LIMIT, status: '已识别' })
      reviewQueue.value = result.items.map(mapDrugRow)
    }
    catch {
      reviewQueue.value = []
    }
  }

  /**
   * 资料管理药品队列：供「切换药品」下拉与资料页头部回落。
   * 用 scope=all 列全部药品（不按待核对/已核对/入库队列收敛），否则已流转到别的节点的药品
   * 会既不在下拉里、也查不到名字（下拉只能显示 UUID）。
   */
  async function loadMaterialsQueue() {
    try {
      const result = await drugApi.list({ page: 1, pageSize: REVIEW_QUEUE_LIMIT, status: 'all', scope: 'all' })
      materialsQueue.value = result.items.map(mapDrugRow)
    }
    catch (error) {
      // 队列只用于「切换药品」下拉与回落；加载失败不该让页面静默无反应，留下线索
      console.warn('[pharmacy] 资料管理药品队列加载失败', error)
      materialsQueue.value = []
    }
  }

  async function loadMaterials() {
    const drugId = p.materialsDrugId
    if (!drugId) { return }
    const token = ++materialToken
    p.materialsLoading = true
    try {
      const page = await pharmacyMaterialsApi.list(drugId, {
        page: p.materialPage,
        pageSize: p.materialPageSize,
        keyword: p.materialSearch.trim(),
        category: p.materialCategory,
        startDate: p.materialDateRange[0] || undefined,
        endDate: p.materialDateRange[1] || undefined,
      })
      if (token !== materialToken || p.materialsDrugId !== drugId) { return }
      p.materialItems = page.items.map(item => ({ ...item, uploadedAt: formatMaterialTime(item.uploadedAt) }))
      p.materialTotal = page.total
      p.materialAllTotal = page.allTotal
      p.materialPage = page.page
      p.materialPageSize = page.pageSize
    }
    catch {
      if (token === materialToken) {
        p.materialItems = []
        p.materialTotal = 0
        p.materialAllTotal = 0
      }
    }
    finally {
      if (token === materialToken) { p.materialsLoading = false }
    }
  }

  function scheduleMaterialLoad() {
    clearTimeout(materialTimer)
    materialTimer = setTimeout(() => { loadMaterials() }, 220)
  }

  async function openDetail(id) {
    p.detailLoading = true
    try {
      const detail = await drugApi.detail(id)
      const mapped = mapDrugDetail(detail)
      if (p.currentId !== id) { return false } // 已切换到其他药品，丢弃过期响应
      currentDetail.value = mapped
      if (detail.nodeLabels) { p.nodeLabels = detail.nodeLabels }
      remoteCache.clear() // cacheKey 只含字段 code，不区分药品，切换后旧缓存会串数据
      await loadRemoteFields() // select 远程选项懒加载（mount）
      return true
    }
    catch (error) {
      context.toast(error?.message || '药品详情加载失败')
      p.currentId = ''
      return false
    }
    finally {
      p.detailLoading = false
    }
  }

  // ── 远程下拉选项懒加载（通用网络取数：url/method/params/path/labelKey/valueKey 全由字段配置驱动） ──
  const remoteOptions = ref({})
  const remoteCache = new Map()
  let remoteTimer = null

  /** 通用 fetcher：request 拿完整响应（{code,message,data}），remote.path 从响应根取；失败时抛出由上层兑底 */
  async function remoteFetcher(url, { method, params, body }) {
    return await request(url, { method: method || 'GET', params, data: body, isReturnResult: false, showErrorMsg: false })
  }

  /** 加载当前药品的全部远程选项字段（loadRemoteOptions 只处理 options.source=remote 的字段，cacheKey 命中不重复请求） */
  async function loadRemoteFields() {
    const drug = currentDetail.value
    if (!drug?.formSchema) { return }
    try {
      const loaded = await loadRemoteOptions({
        schema: drug.formSchema,
        values: p.formValues,
        fetcher: remoteFetcher,
        cache: remoteCache,
      })
      if (currentDetail.value === drug) { remoteOptions.value = loaded }
    }
    catch {
      // 本次加载失败保持现状：未装载字段渲染层用 fallback 兑底
    }
  }

  /** 值变化后防抖重载（depsChange）：依赖值变 → cacheKey 变 → 重新请求；未变则命中缓存零请求 */
  function scheduleRemoteReload() {
    clearTimeout(remoteTimer)
    remoteTimer = setTimeout(() => { loadRemoteFields() }, 300)
  }

  const p = reactive({
    /**
     * 当前 TAB：终审视角（admin / it）为 toStore（待入库）/ inStore（已入库）；
     * 其他部门角色为 pending（待核对）/ reviewed（已核对）。
     */
    tab: storeQueue ? 'toStore' : 'pending',
    /** TAB 角标数量（tab id → total） */
    tabCounts: {},
    statusFilter: 'all',
    nodeFilter: 'all',
    /** 导入时间区间 [起, 止]（YYYY-MM-DD，含首尾两天；空数组=不限） */
    dateRange: [],
    /** 节点显示名（node 编码 → 中文名）：由后端列表/详情返回（角色名优先，保底中文在后端解析），未返回时前端用 NODE_LABEL_FALLBACK 保底 */
    nodeLabels: {},
    search: '',
    page: 1,
    size: 10,
    currentId: '',
    rejected: [],
    /** 导入前查重弹窗：是否打开 / 命中的同名文件 / 待确认的文件与模式快照 */
    importDuplicateOpen: false,
    importDuplicates: [],
    pendingImport: null,
    /** 批量重试的勾选药品 id（有状态筛选的口径下每行可勾；当前页有效，翻页/换筛选清空） */
    retrySelection: [],
    /** 批量重试确认弹窗：打开状态 / 点按钮时的可重试 id 快照 / 不可重试条数快照 */
    retryConfirmOpen: false,
    retryPending: [],
    retryPendingSkipped: 0,
    busy: false,
    fallback,
    lastSaved: '',
    listLoading: false,
    drugPendingDelete: null,
    /** 操作记录弹窗：open / loading / 目标药品 / 记录行（弹窗内分页） */
    logsOpen: false,
    logsLoading: false,
    logsDrug: null,
    logsRows: [],
    logsTotal: 0,
    logsPage: 1,
    logsSize: 10,
    detailLoading: false,
    savingDraft: false,
    approving: false,
    exporting: false,
    /** 导出确认弹窗：打开状态 / 导出条数（按导出口径实时取）/ 取数中 */
    exportConfirmOpen: false,
    exportCount: 0,
    exportPreparing: false,
    materialsDrugId: '',
    materialsSelection: [],
    materialsBusy: false,
    materialsZipping: false,
    materialItems: [],
    materialTotal: 0,
    materialAllTotal: 0,
    materialPage: 1,
    materialPageSize: 10,
    materialsLoading: false,
    materialAccept: MATERIAL_EXTENSIONS.join(','),
    materialPendingDelete: [],
    materialPreview: { id: '', name: '', kind: '', url: '' },
    materialSearch: '',
    materialCategory: 'all',
    /** 上传时间区间 [起, 止]（YYYY-MM-DD，含首尾两天；空数组=不限） */
    materialDateRange: [],
    materialCategories: MATERIAL_CATEGORIES,
    uncategorized: UNCATEGORIZED,
    statuses,
    nodes,
    materialType: materialTypeLabel,
    materialSize: formatSize,
    canPreview: canPreviewMaterial,
    drugCategory: drug => drug.category || UNCATEGORIZED,
    toast: context.toast,
    get drugs() { return data.rows },
    get list() { return { rows: data.rows, total: data.total, page: p.page } },
    get currentPage() { return p.page },
    get current() { return currentDetail.value },
    get reviewQueue() { return reviewQueue.value },
    get materialsQueue() { return materialsQueue.value },
    get materialsDrug() { return materialsDrugOf(materialsRow.value, materialsQueue.value, p.materialsDrugId) },
    get materials() { return p.materialItems },
    get materialsSelectedCount() { return p.materialsSelection.length },
    get materialsAllSelected() { const list = p.materialItems; return list.length > 0 && list.every(item => p.materialsSelection.includes(item.id)) },
    get materialsPartiallySelected() { return p.materialsSelectedCount > 0 && !p.materialsAllSelected },
    get visibleMaterials() { return p.materialItems },
    get materialsFiltered() { return p.materialCategory !== 'all' || !!p.materialSearch.trim() || p.materialDateRange.some(Boolean) },
    get queueIndex() { return reviewQueue.value.findIndex(drug => drug.id === p.currentId) },
    get canPrev() { return p.queueIndex > 0 },
    get canNext() { return p.queueIndex >= 0 && p.queueIndex < reviewQueue.value.length - 1 },
    get nodeIndex() { return p.current ? nodes.indexOf(p.current.node) : -1 },
    get canApprove() { return !!p.current && p.current.node !== 'stored' },
    /** 流程未结束 且 当前用户具备该审批节点对应角色（node 即角色编码，admin 放行）；无权限仅可查看 */
    get canOperate() {
      if (!p.canApprove)
        return false
      const required = p.current?.node
      if (!required)
        return false
      const roles = context.roles || []
      return roles.includes('admin') || roles.includes(required)
    },
    get nextNode() { return p.canApprove ? nodes[p.nodeIndex + 1] : '' },
    /** it 节点为终审节点：不再显示「通过」按钮（入库由后续独立流程控制），仅可暂存 */
    get canPass() { return p.canOperate && p.current?.node !== 'it' },
    /** 节点显示名（角色名优先，保底中文；供页面各处统一调用，不直接显示 node 编码） */
    displayNode(node) { return nodeLabel(node, p.nodeLabels) },
    /** 「全部节点」下拉仅管理员可见（非管理员固定按自己节点的数据取数） */
    get canFilterNode() {
      const roles = context.roles || []
      return roles.includes('admin')
    },
    /** 识别状态列只在首个审批节点「商品部录入」需要，其他角色与管理员都不展示 */
    get showRecognizeState() {
      const roles = context.roles || []
      return roles.includes('goods')
    },
    /**
     * 「状态筛选」与「识别状态」列解耦（列仍只在商品部录入展示）：
     * - 商品部录入：只在「待核对」TAB（已核对必然已识别，按识别状态筛没有意义）；
     * - 管理员：只在「待入库」TAB（识别失败的药品一定未入库，管理员需要在此批量重试）。
     */
    get showStatusFilter() {
      const roles = context.roles || []
      if (p.tab === 'pending') {
        return roles.includes('goods')
      }
      if (p.tab === 'toStore') {
        return roles.includes('admin')
      }
      return false
    },
    /**
     * 勾选列与「批量重试」按钮的可见条件：只要当前口径有状态筛选（商品部待核对 / 管理员待入库）
     * 就给每行勾选框，不再绑定「筛选=识别失败」；提交前先确认、并自动跳过不可重试项
     * （见 askRetrySelected / confirmRetrySelected）。
     */
    get showRowSelect() { return p.showStatusFilter },
    /** 批量重试的勾选口径（与资料列表同一套判定：当前页全选 / 半选） */
    get retrySelectedCount() { return p.retrySelection.length },
    get retryAllSelected() {
      const rows = data.rows
      return rows.length > 0 && rows.every(drug => p.retrySelection.includes(drug.id))
    },
    get retryPartiallySelected() { return p.retrySelection.length > 0 && !p.retryAllSelected },
    /** 终审视角（admin / it）：TAB 为「待入库 / 已入库」，列为「当前节点 / 最后操作时间」 */
    get storeMode() { return storeQueue },
    /** 当前是否「已核对」口径（非终审角色的第二个 TAB） */
    get reviewedMode() { return !storeQueue && p.tab === 'reviewed' },
    /** 是否展示时间列：终审视角两个 TAB 都展示，其他角色只在「已核对」展示 */
    get showReviewTime() { return storeQueue || p.tab === 'reviewed' },
    /** 当前口径的 TAB 列表（顺序即页面顺序） */
    get tabs() {
      return storeQueue
        ? [{ id: 'toStore', label: '待入库' }, { id: 'inStore', label: '已入库' }]
        : [{ id: 'pending', label: '待核对' }, { id: 'reviewed', label: '已核对' }]
    },
    /** 导出按钮可见性：仅 admin / IT 角色（与后端导出权限校验同口径） */
    get canExport() {
      const roles = context.roles || []
      return roles.includes('admin') || roles.includes('it')
    },
    /** 导入按钮可见性：仅 admin / goods（商品部）角色（与后端导入权限校验同口径） */
    get canImport() {
      const roles = context.roles || []
      return roles.includes('admin') || roles.includes('goods')
    },
    /** 动态表单字段（后端字段表驱动，含 type/required/options 配置） */
    get fields() { return p.current?.fields || [] },
    /** 表单分组（动态，字段行冗余的 groupLabel/order 聚合） */
    get formGroups() { return p.current?.formGroups || [] },
    /** 平铺表单值（code → 控件类型值），resolveForm/远程选项入参 */
    get formValues() {
      const flat = {}
      for (const [code, entry] of Object.entries(p.current?.values || {}))
        flat[code] = entry.value
      return flat
    },
    /** 联动求值快照：字段可见/禁用/必填/选项（值或远程选项变化时自动重算）。
     *  openReview 先用列表行占位（无 formSchema），详情回来前不参与求值，避免组件渲染崩溃白屏 */
    get formResolved() {
      return p.current?.formSchema
        ? resolveForm(p.current.formSchema, p.formValues, { remoteOptions: remoteOptions.value })
        : null
    },
    /** 必填缺失校验（基于联动后的 required/visible） */
    get missing() {
      const snap = p.formResolved
      if (!snap) { return [] }
      return snap.fields
        .filter(field => field.visible && field.required && field.type !== 'switch')
        .filter(field => isBlank(p.formValues[field.code]))
        .map(field => field.label)
    },
    valueOf(code) { return p.current?.values?.[code]?.value ?? '' },
    setValue(code, value) {
      const drug = p.current
      if (!drug || drug.node === 'stored') { return false }
      if (!drug.fields.some(item => item.code === code)) { return false }
      drug.values[code] = { value, source: '手工' }
      scheduleRemoteReload()
      return true
    },
    /** 切换 TAB：重置分页后按新口径取数（筛选条件保持不变） */
    switchTab(tab) {
      if (!p.tabs.some(item => item.id === tab)) { return }
      if (p.tab === tab) { return }
      p.tab = tab
      p.page = 1
      p.retrySelection = []
      loadDrugs()
    },
    goToPage(page) {
      const max = Math.max(1, Math.ceil(data.total / p.size))
      const next = Math.max(1, Math.min(Number(page) || 1, max))
      // 页码没变就不重复请求：分页组件换每页条数时可能顺带回发一次 current=1，
      // 而 changePageSize 已经把页码重置为 1 并取过数了
      if (next === p.page) {
        return
      }
      p.page = next
      p.retrySelection = []
      loadDrugs()
    },
    changePageSize(size) {
      p.size = [5, 10, 20].includes(Number(size)) ? Number(size) : 10
      p.page = 1
      // 换条数后勾选不再对应可见行，直接清空，避免提交「看不见的」药品
      p.retrySelection = []
      loadDrugs()
    },
    /** 刷新药品列表与相关队列：保持当前筛选/分页，仅重新拉取最新数据（拖选随之清空） */
    async refreshDrugs() {
      if (p.listLoading) { return }
      p.retrySelection = []
      await Promise.all([loadDrugs(), loadReviewQueue(), loadMaterialsQueue(), loadTabCounts()])
    },
    async importFiles(files, mode = 'fast') {
      if (p.busy || !files?.length) { return }
      const { accepted, rejected } = acceptFiles(files)
      if (!accepted.length) {
        p.rejected = [...rejected]
        context.toast(`未导入文件：${rejected[0]?.reason || '没有可用文件'}`)
        return
      }
      // 上传前先查重（只传文件名）：命中就弹确认框，把「将跳过哪些」提前告知
      p.busy = true
      let duplicates = []
      try {
        const result = await drugApi.checkImportDuplicates(accepted.map(file => file.name))
        duplicates = result.duplicates || []
      }
      catch (error) {
        // 查重失败不阻断：服务端导入时还会再查一次并跳过同名
        console.warn('[pharmacy] 导入前查重失败，按未重复处理', error)
      }
      finally {
        p.busy = false
      }
      p.pendingImport = { files: accepted, mode, rejected }
      p.importDuplicates = duplicates
      if (duplicates.length) {
        p.importDuplicateOpen = true
        return
      }
      await p.runImport()
    },
    /** 查重弹窗确认：继续导入剩下的文件 */
    async confirmImportWithDuplicates() {
      p.importDuplicateOpen = false
      await p.runImport()
    },
    /** 查重弹窗取消：放弃本次导入，不发请求 */
    cancelImportWithDuplicates() {
      p.importDuplicateOpen = false
      p.pendingImport = null
      p.importDuplicates = []
    },
    /** 真正上传：沿用 pendingImport 里的文件与模式（同名文件由服务端跳过并回报） */
    async runImport() {
      const pending = p.pendingImport
      if (!pending || p.busy) {
        return
      }
      const { files: accepted, mode, rejected } = pending
      p.pendingImport = null
      let added = 0
      let batches = 0
      let unsent = 0
      let skippedCount = 0
      const failed = []
      p.busy = true
      try {
        // 文件数上限 50 由 acceptFiles 先挡：服务端每 5 份提交一个识别工作流，返回的 runId 按组分
        // 服务端按文件名去重，跳过的文件进 skipped，并入下面的失败提示列表
        const { items: imported, skipped } = await drugApi.importPdf(accepted, mode)
        added = imported.length
        batches = new Set(imported.map(item => item.runId).filter(Boolean)).size
        unsent = imported.filter(item => item.recognizeError).length
        skippedCount = (skipped || []).length
        for (const item of skipped || []) {
          failed.push({ name: item.fileName, reason: item.reason })
        }
      }
      catch (error) {
        for (const file of accepted)
          failed.push({ name: file.name, reason: error?.message || '导入失败' })
      }
      finally {
        p.busy = false
      }
      p.importDuplicates = []
      p.rejected = [...rejected, ...failed]
      if (added) {
        p.statusFilter = 'all'; p.nodeFilter = 'all'; p.search = ''; p.page = 1
        await Promise.all([loadDrugs(), loadReviewQueue(), loadMaterialsQueue(), loadTabCounts()])
        const parts = [`已导入 ${added} 个 PDF`]
        if (skippedCount) {
          parts.push(`${skippedCount} 个同名文件已跳过`)
        }
        if (batches > 1) { parts.push(`分 ${batches} 批提交识别任务`) }
        else if (batches === 1) { parts.push('已提交识别任务') }
        if (unsent) { parts.push(`${unsent} 个未能提交识别，可稍后点「重新识别」`) }
        context.toast(`${parts.join('，')}，约需 10-20 分钟，可稍后刷新查看进度`)
      }
      else if (rejected.length || failed.length) {
        context.toast(`未导入文件：${(rejected[0] || failed[0])?.reason || '没有可用文件'}`)
      }
    },
    async recognize(ids, mode = 'fast') {
      // 重新识别：后端异步提交 First-Time 药品信息提取工作流，状态置「识别中」
      if (p.busy || !ids?.length) {
        return
      }
      p.busy = true
      let submitted = 0
      let firstError = ''
      try {
        for (const id of ids) {
          try {
            await drugApi.recognize(id, mode)
            submitted += 1
          }
          catch (error) {
            firstError = firstError || (error?.message || '识别任务提交失败')
          }
        }
      }
      finally {
        p.busy = false
      }
      await Promise.all([loadDrugs(), loadReviewQueue(), loadMaterialsQueue()])
      if (submitted) {
        context.toast(`已提交 ${submitted} 个识别任务，识别约需 10-20 分钟，可稍后刷新查看`)
      }
      else {
        context.toast(firstError || '识别任务提交失败')
      }
    },
    /** 勾选 / 取消单个待重试药品（只影响当前页，翻页与换筛选会清空） */
    toggleRetry(id) {
      p.retrySelection = p.retrySelection.includes(id)
        ? p.retrySelection.filter(item => item !== id)
        : [...p.retrySelection, id]
    },
    /** 表头全选 / 取消全选：只作用于当前页已加载的药品 */
    toggleAllRetry() {
      const visible = data.rows.map(drug => drug.id)
      p.retrySelection = p.retryAllSelected
        ? p.retrySelection.filter(id => !visible.includes(id))
        : [...new Set([...p.retrySelection, ...visible])]
    },
    /**
     * 批量重新识别第一步：勾选是常驻能力（任意识别状态都能勾），但后端只接受「待识别 / 识别失败」。
     * 点击按钮先按当前勾选算好「将重试 / 将跳过」的快照，弹确认框说明情况，用户确认后才真正提交。
     */
    askRetrySelected() {
      if (p.busy || !p.retrySelection.length) {
        return
      }
      const picked = data.rows.filter(drug => p.retrySelection.includes(drug.id))
      const retryable = picked.filter(isRetryable).map(drug => ({ id: drug.id, name: drug.name }))
      p.retryPending = retryable
      p.retryPendingSkipped = picked.length - retryable.length
      p.retryConfirmOpen = true
    },
    closeRetryConfirm() {
      p.retryConfirmOpen = false
      p.retryPending = []
      p.retryPendingSkipped = 0
    },
    /** 批量重新识别第二步：确认后只提交快照里的可重试项；无可重试项时只提示、不发请求 */
    async confirmRetrySelected() {
      const ids = p.retryPending.map(item => item.id)
      const skipped = p.retryPendingSkipped
      p.closeRetryConfirm()
      p.retrySelection = []
      if (!ids.length) {
        context.toast('所选药品均无需重试（仅「待识别 / 识别失败」可提交识别任务）')
        return
      }
      await p.recognize(ids)
      if (skipped) {
        context.toast(`已跳过 ${skipped} 个非「待识别 / 识别失败」的药品`)
      }
    },
    async openReview(id) {
      const drug = data.rows.find(item => item.id === id)
        || reviewQueue.value.find(item => item.id === id)
      if (!drug || drug.status !== '已识别') { context.toast('仅已识别的药品可以核对字段'); return false }
      p.currentId = id
      p.materialsDrugId = ''; p.materialsSelection = []; materialsRow.value = null
      p.lastSaved = ''
      currentDetail.value = drug // 先用列表行占位，详情回来后补全
      await openDetail(id)
      return true
    },
    backToList() { p.currentId = ''; currentDetail.value = null; p.lastSaved = '' },
    async openMaterials(id) {
      const drug = materialsQueue.value.find(item => item.id === id)
        || data.rows.find(item => item.id === id)
      if (!drug) {
        context.toast('药品不存在或已被移除')
        return false
      }
      p.closeMaterialPreview()
      p.materialsDrugId = ''
      p.currentId = ''; currentDetail.value = null; p.materialsSelection = []; p.materialPendingDelete = []
      p.materialSearch = ''; p.materialCategory = 'all'
      p.materialPage = 1; p.materialPageSize = 10
      p.materialItems = []; p.materialTotal = 0; p.materialAllTotal = 0
      p.materialsLoading = true
      materialsRow.value = drug
      p.materialsDrugId = id
      await loadMaterials()
      return true
    },
    closeMaterials() {
      p.closeMaterialPreview()
      materialToken += 1
      clearTimeout(materialTimer)
      p.materialsDrugId = ''; p.materialsSelection = []; p.materialPendingDelete = []
      p.materialSearch = ''; p.materialCategory = 'all'
      p.materialPage = 1; p.materialItems = []; p.materialTotal = 0; p.materialAllTotal = 0; p.materialsLoading = false
      materialsRow.value = null
    },
    goMaterialPage(page) {
      if (!p.materialsDrugId) { return }
      const next = Math.max(1, Number(page) || 1)
      // 页码没变就不重复请求：分页组件换每页条数时可能顺带回发一次 current=1
      if (next === p.materialPage) {
        return
      }
      p.materialPage = next
      p.materialsSelection = []
      loadMaterials()
    },
    changeMaterialPageSize(size) {
      if (!p.materialsDrugId) { return }
      p.materialPageSize = [5, 10, 20].includes(Number(size)) ? Number(size) : 10
      p.materialPage = 1
      p.materialsSelection = []
      loadMaterials()
    },
    /** 刷新资料列表与药品队列：保持当前筛选/分页，头部状态同步更新 */
    async refreshMaterials() {
      if (!p.materialsDrugId || p.materialsLoading) { return }
      await Promise.all([loadMaterials(), loadMaterialsQueue()])
    },
    toggleMaterial(id) {
      p.materialsSelection = p.materialsSelection.includes(id)
        ? p.materialsSelection.filter(item => item !== id)
        : [...p.materialsSelection, id]
    },
    toggleAllMaterials() {
      const visible = p.materialItems.map(item => item.id)
      p.materialsSelection = p.materialsAllSelected
        ? p.materialsSelection.filter(id => !visible.includes(id))
        : [...new Set([...p.materialsSelection, ...visible])]
    },
    async setMaterialCategory(id, category) {
      const material = p.materialItems.find(item => item.id === id)
      if (!material || material.category === category || !p.materialsDrugId) { return }
      const previous = material.category
      material.category = category
      try {
        const updated = await pharmacyMaterialsApi.updateCategory(p.materialsDrugId, id, category)
        material.category = updated.category
      }
      catch {
        material.category = previous
      }
    },
    async addMaterialFiles(files) {
      const drug = p.materialsDrug
      if (!drug || p.materialsBusy || !files?.length) { return }
      // 格式/空文件/大小在前端先挡；重复文件与服务端内容校验由后端逐文件返回
      const { accepted, rejected } = acceptMaterialFiles(files, [])
      const skippedResults = rejected.map(item => ({ name: item.name, status: 'skipped', reason: item.reason }))
      if (!accepted.length) {
        context.toast(`未添加资料：${rejected[0]?.reason || '没有可用文件'}`)
        return
      }
      p.materialsBusy = true
      let added = 0; let skipped = rejected.length; let failed = 0; let results = skippedResults
      try {
        const uploaded = await pharmacyMaterialsApi.upload(drug.id, accepted)
        added = uploaded.added
        skipped += uploaded.skipped
        failed = uploaded.failed
        results = [...skippedResults, ...uploaded.results]
      }
      catch (error) {
        failed = accepted.length
        results = [...skippedResults, ...accepted.map(file => ({ name: file.name, status: 'failed', reason: error?.message || '服务不可用，资料未能保存' }))]
      }
      finally {
        p.materialsBusy = false
      }
      if (added) {
        p.materialPage = 1
        p.materialsSelection = []
        await loadMaterials()
      }
      if (!added) {
        const first = results.find(item => item.status === 'failed') || results[0]
        context.toast(failed ? `资料未能保存：${first?.reason || '服务不可用'}` : `未添加资料：${first?.reason || '没有可用文件'}`)
        return
      }
      const extra = [skipped ? `${skipped} 份已跳过` : '', failed ? `${failed} 份保存失败` : ''].filter(Boolean).join('，')
      context.toast(`已上传 ${added} 份资料${extra ? `（${extra}）` : ''}`)
    },
    async downloadMaterials(ids, archive = false) {
      const targets = (ids || []).filter(id => p.materialItems.some(item => item.id === id))
      if (!targets.length) { context.toast('请先选择要下载的资料'); return }
      if (!p.materialsDrugId) {
        context.toast('请先打开药品资料')
        return
      }
      if (!archive && targets.length === 1) {
        const material = p.materialItems.find(item => item.id === targets[0])
        try {
          const file = await pharmacyMaterialsApi.download(p.materialsDrugId, targets[0])
          saveBlob(file.blob, file.fileName || material.name)
        }
        catch (error) {
          context.toast(error?.message || '资料原文件已失效，请重新上传后再下载')
        }
        return
      }
      if (p.materialsZipping) { return }
      p.materialsZipping = true
      try {
        const archive = await pharmacyMaterialsApi.batchDownload(p.materialsDrugId, targets)
        saveBlob(archive.blob, archive.fileName || `资料-${Date.now()}.zip`)
        if (archive.skipped) { context.toast(`有 ${archive.skipped} 份资料原文件已失效，已跳过`) }
      }
      catch (error) {
        context.toast(error?.message || '打包失败，请稍后重试或减少下载数量')
      }
      finally {
        p.materialsZipping = false
      }
    },
    async previewMaterial(id) {
      const material = p.materialItems.find(item => item.id === id)
      if (!material) { context.toast('资料不存在或已被删除'); return }
      if (!p.materialsDrugId) {
        context.toast('请先打开药品资料')
        return
      }
      if (!p.canPreview(material.name)) { context.toast('该格式暂不支持在线预览，请下载后查看'); return }
      try {
        const preview = await pharmacyMaterialsApi.preview(p.materialsDrugId, id)
        const file = await pharmacyMaterialsApi.previewFile(preview.url)
        p.closeMaterialPreview()
        p.materialPreview = {
          id,
          name: preview.name,
          kind: preview.kind,
          url: URL.createObjectURL(file.blob),
        }
      }
      catch (error) {
        context.toast(error?.message || '资料原文件已失效，请重新上传后再预览')
      }
    },
    closeMaterialPreview() {
      if (p.materialPreview.url?.startsWith('blob:')) { URL.revokeObjectURL(p.materialPreview.url) }
      p.materialPreview = { id: '', name: '', kind: '', url: '' }
    },
    askDeleteMaterials(ids) {
      const targets = (ids || []).filter(id => p.materialItems.some(item => item.id === id))
      if (!targets.length) { context.toast('请先选择要删除的资料'); return }
      p.materialPendingDelete = targets
    },
    cancelDeleteMaterials() { p.materialPendingDelete = [] },
    async confirmDeleteMaterials() {
      const ids = [...p.materialPendingDelete]
      p.materialPendingDelete = []
      if (!ids.length) { return }
      if (!p.materialsDrugId) {
        context.toast('请先打开药品资料')
        return
      }
      let deleted = 0; let failed = 0
      try {
        if (ids.length === 1) {
          await pharmacyMaterialsApi.remove(p.materialsDrugId, ids[0])
          deleted = 1
        }
        else {
          const result = await pharmacyMaterialsApi.batchRemove(p.materialsDrugId, ids)
          deleted = result.deleted
          failed = ids.length - result.deleted
        }
      }
      catch {
        failed = ids.length
      }
      p.materialsSelection = p.materialsSelection.filter(id => !ids.includes(id))
      if (ids.includes(p.materialPreview.id)) { p.closeMaterialPreview() }
      if (deleted) { await loadMaterials() }
      if (failed) { context.toast(`${failed} 份删除失败，已保留在列表中`); return }
      context.toast(ids.length > 1 ? `已删除 ${ids.length} 份资料` : '资料已删除')
    },
    askDeleteDrug(id) {
      const drug = p.list.rows.find(item => item.id === id)
      if (!drug) { context.toast('药品不存在'); return }
      if (drug.node === 'stored') { context.toast('已入库的药品不可删除'); return }
      p.drugPendingDelete = drug
    },
    cancelDeleteDrug() { p.drugPendingDelete = null },
    openReviewLogs,
    closeReviewLogs() { p.logsOpen = false },
    /** 操作记录翻页：换页后按新页码重新拉取 */
    goLogsPage(page) {
      if (!p.logsDrug || p.logsLoading) { return }
      // 同上：换条数已把页码归位并取过数，分页组件再回发同页时不重复请求
      if (Number(page) === p.logsPage) {
        return
      }
      loadReviewLogs(p.logsDrug.id, page)
    },
    /** 操作记录每页条数：可选 5/10/20，切换后回到第一页 */
    changeLogsPageSize(size) {
      if (!p.logsDrug) { return }
      p.logsSize = [5, 10, 20].includes(Number(size)) ? Number(size) : 10
      p.logsPage = 1
      loadReviewLogs(p.logsDrug.id, 1)
    },
    async confirmDeleteDrug() {
      const drug = p.drugPendingDelete
      p.drugPendingDelete = null
      if (!drug) { return }
      try {
        await drugApi.remove(drug.id)
        context.toast('药品已删除')
        if (p.currentId === drug.id) { p.currentId = ''; currentDetail.value = null }
        await p.refreshDrugs()
      }
      catch (error) {
        context.toast(error?.message || '删除失败，请稍后重试')
      }
    },
    async prev() {
      if (!p.canPrev) {
        return
      }
      p.currentId = reviewQueue.value[p.queueIndex - 1].id

      await openDetail(p.currentId)
    },
    async next() {
      if (!p.canNext) {
        return
      }
      p.currentId = reviewQueue.value[p.queueIndex + 1].id

      await openDetail(p.currentId)
    },
    async saveDraft() {
      const drug = p.current
      if (!drug) {
        return false
      }
      if (drug.node === 'stored') {
        context.toast('已入库的药品不可再修改')
        return false
      }
      p.savingDraft = true
      try {
        const values = collectFieldValues(drug)
        await drugApi.saveDraft(drug.id, values)
        applyDrugName(values, drug)
        drug.draftAt = now()
        p.lastSaved = `已暂存 · ${drug.draftAt}`
        context.toast('字段核对已暂存')
        return true
      }
      catch (error) {
        context.toast(error?.message || '暂存失败，请稍后重试')
        return false
      }
      finally {
        p.savingDraft = false
      }
    },
    async approve() {
      const drug = p.current
      if (!drug) {
        return false
      }
      if (drug.node === 'stored') {
        context.toast('该药品已入库，审核流程已结束')
        return false
      }
      const missing = p.missing
      if (missing.length) {
        context.toast(`还有 ${missing.length} 个必填字段未填写：${missing.join('、')}`)
        return false
      }
      p.approving = true
      try {
        // 先落库当前字段值，再流转审核节点
        const values = collectFieldValues(drug)
        await drugApi.saveDraft(drug.id, values)
        applyDrugName(values, drug)
        const result = await drugApi.review(drug.id, 'pass')
        drug.node = result.node
        drug.reviewedAt = now()
        p.lastSaved = ''
        context.toast(result.node === 'stored' ? '审核通过，药品已入库' : `审核通过，流转至${p.displayNode(result.node)}`)
        loadDrugs()
        loadReviewQueue()
        loadMaterialsQueue()
        loadTabCounts()
        return true
      }
      catch (error) {
        context.toast(error?.message || '审核失败，请稍后重试')
        return false
      }
      finally {
        p.approving = false
      }
    },

    /**
     * 导出第一步：导出是「固定口径全量」，与当前列表的筛选/TAB/分页无关，
     * 所以先按导出口径取条数（复用列表接口：待入库 + 节点=IT部确认 + 已识别，正好等于导出条件），
     * 再弹确认框说明范围；没有可导出数据时只提示、不开框。
     */
    async askExport() {
      if (p.exporting || p.exportPreparing) {
        return
      }
      p.exportPreparing = true
      try {
        const result = await drugApi.list({ page: 1, pageSize: 1, storeState: 'toStore', node: 'it', status: '已识别' })
        p.exportCount = result.total || 0
        if (!p.exportCount) {
          context.toast('当前没有可导出的药品（需已完成识别并流转到「IT部确认」）')
          return
        }
        p.exportConfirmOpen = true
      }
      catch (error) {
        context.toast(error?.message || '导出准备失败，请稍后重试')
      }
      finally {
        p.exportPreparing = false
      }
    },
    closeExportConfirm() { p.exportConfirmOpen = false },
    /** 导出第二步：用户确认后才真正下载（下载期间弹窗保持打开并显示「正在导出…」） */
    async confirmExport() {
      await p.exportDrugs()
      p.exportConfirmOpen = false
    },
    /** 导出药品列表：后端按固定条件（已识别 + it 节点）生成 xlsx，浏览器保存文件 */
    async exportDrugs() {
      if (p.exporting) {
        return false
      }
      p.exporting = true
      try {
        const file = await drugApi.exportDrugs()
        saveBlob(file.blob, file.fileName || `药品导出-${Date.now()}.xlsx`)
        return true
      }
      catch (error) {
        context.toast(error?.message || '导出失败，请稍后重试')
        return false
      }
      finally {
        p.exporting = false
      }
    },
  })

  // 注意：每页条数（p.size）不在监听列表里——它由 changePageSize 自己重置页码、清勾选并取数。
  // 加进来会变成「改一次条数取两次数」：watcher 走 220ms 防抖请求一次，changePageSize 又立刻请求一次。
  watch(() => [p.statusFilter, p.nodeFilter, p.search, p.dateRange[0], p.dateRange[1]], () => {
    p.page = 1
    // 换筛选后勾选不再对应可见行，直接清空，避免提交「看不见的」药品
    p.retrySelection = []
    scheduleListLoad()
  }, { flush: 'sync' })
  watch(() => [p.materialSearch, p.materialCategory, p.materialDateRange[0], p.materialDateRange[1]], () => {
    if (!p.materialsDrugId) {
      return
    }
    p.materialsSelection = []
    p.materialPage = 1
    scheduleMaterialLoad()
  }, { flush: 'sync' })

  // 初始加载：列表 + 审核队列 + 资料管理队列 + TAB 角标
  loadDrugs()
  loadReviewQueue()
  loadMaterialsQueue()
  loadTabCounts()
  return p
}
