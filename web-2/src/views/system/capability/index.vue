<script lang="ts" setup>
import type { TableColumnItem, TableListItem } from './columns'
import type { CapabilityEntity, GrantRoleItem } from '@/api/backend/api/capability'
import type { LoadDataParams } from '@/components/core/dynamic-table'
import { ArrowLeftOutlined } from '@ant-design/icons-vue'
import { message as $message } from 'ant-design-vue'
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Api from '@/api/'
import { dataSourceDetail } from '@/api/backend/api/systemDataSource'
import { useTable } from '@/components/core/dynamic-table'
import { baseColumns } from './columns'
import { parseSql } from './sqlParser'

defineOptions({
  name: 'SystemCapabilityList',
})

const route = useRoute()
const router = useRouter()

/** 数据源 id / 名称（从数据源列表跳转时通过 path/query 传入） */
const datasourceId = computed(() => Number(route.params.datasourceId))
const datasourceName = computed(() => (route.query.datasourceName as string) || '')

const [DynamicTable, dynamicTableInstance] = useTable({
  formProps: {
    schemas: [
      {
        field: 'keyword',
        label: '编码/名称',
        component: 'Input',
        componentProps: { placeholder: '请输入编码或名称', allowClear: true },
      },
      {
        field: 'status',
        label: '状态',
        component: 'Select',
        componentProps: {
          options: [
            { label: '启用', value: 'active' },
            { label: '停用', value: 'disabled' },
          ],
          placeholder: '全部状态',
          allowClear: true,
        },
      },
    ],
    autoSubmitOnEnter: true,
  },
})

const loadData = async (params: LoadDataParams & { keyword?: string, status?: 'active' | 'disabled' }) => {
  if (!datasourceId.value) { return { items: [], meta: { totalItems: 0 } } }
  return Api.capability.capabilityList(datasourceId.value, {
    page: params.page,
    pageSize: params.pageSize,
    keyword: params.keyword || undefined,
    status: params.status || undefined,
  })
}

/** 返回数据源列表 */
const goBack = () => router.push('/system/data-source')

/** 删除能力 */
const delRowConfirm = async (record: TableListItem) => {
  await Api.capability.capabilityDelete(record.id)
  dynamicTableInstance?.reload()
}

/** 启用/停用能力 */
const togglingId = ref<number>()
const toggleStatus = async (record: TableListItem) => {
  togglingId.value = record.id
  try {
    const next = record.status === 'active' ? 'disabled' : 'active'
    await Api.capability.capabilityUpdate(record.id, { status: next })
    $message.success(next === 'active' ? '已启用' : '已停用')
    dynamicTableInstance?.reload()
  }
  finally {
    togglingId.value = undefined
  }
}

// ============ 授权弹窗 ============
const grantOpen = ref(false)
const grantRecord = ref<TableListItem | undefined>(undefined)
const grantLoading = ref(false)
const grantSaving = ref(false)
/** 全部角色（弹窗数据源） */
const grantRoles = ref<GrantRoleItem[]>([])
/** 弹窗内的勾选状态（保存时全量提交） */
const grantChecked = ref<number[]>([])

/** 打开授权弹窗：并行拉取角色列表与当前已授权角色 */
const openGrant = async (record: TableListItem) => {
  grantRecord.value = record
  grantRoles.value = []
  grantChecked.value = []
  grantOpen.value = true
  grantLoading.value = true
  try {
    const [roleRes, grantedIds] = await Promise.all([
      Api.capability.grantRoleList({ showErrorMsg: false }),
      Api.capability.capabilityRoleList(record.id, { showErrorMsg: false }),
    ])
    grantRoles.value = roleRes || []
    grantChecked.value = grantedIds || []
  }
  catch (e: any) {
    $message.error(e?.message || '加载授权数据失败')
  }
  finally {
    grantLoading.value = false
  }
}

const onGrantChange = (vals: Array<string | number>) => {
  grantChecked.value = vals.map(Number)
}

const selectAllGrant = () => {
  grantChecked.value = grantRoles.value.map(r => r.id)
}

const clearGrant = () => {
  grantChecked.value = []
}

/** 保存授权：全量更新（后端按差量增删实现） */
const handleGrantSave = async () => {
  if (!grantRecord.value) {
    return
  }
  grantSaving.value = true
  try {
    await Api.capability.capabilityRoleGrant(grantRecord.value.id, [...grantChecked.value], { showErrorMsg: false, successMsg: '授权已更新' })
    grantOpen.value = false
  }
  catch (e: any) {
    $message.error(e?.message || '保存授权失败')
  }
  finally {
    grantSaving.value = false
  }
}

const columns: TableColumnItem[] = [
  ...baseColumns,
  {
    title: '操作',
    width: 230,
    dataIndex: 'ACTION',
    fixed: 'right',
    actionRowSize: 4,
    actions: ({ record }) => [
      {
        label: '编辑',
        auth: 'system:capability:update',
        onClick: () => openModal(record),
      },
      {
        label: '授权',
        auth: 'system:capability:grant',
        onClick: () => openGrant(record),
      },
      {
        label: record.status === 'active' ? '停用' : '启用',
        auth: 'system:capability:update',
        loading: togglingId.value === record.id,
        onClick: () => toggleStatus(record),
      },
      {
        label: '删除',
        auth: 'system:capability:delete',
        danger: true,
        popConfirm: {
          title: '确定要删除该能力吗？',
          okText: '删除',
          cancelText: '取消',
          onConfirm: () => delRowConfirm(record),
        },
      },
    ],
  },
]

// ============ 新建/编辑弹窗 ============
const modalOpen = ref(false)
const editingId = ref<number | undefined>(undefined)
const saving = ref(false)
const parsed = ref(false)

/** 表单模型 */
const form = reactive({
  code: '',
  name: '',
  description: '',
  sqlText: '',
  /** 必输入参：从解析出的入参里勾选 */
  requiredParams: [] as string[],
  /** 每个必输入参的默认值 */
  paramDefaults: {} as Record<string, string>,
  /** 每个必输入参的 MCP 描述（写入 inputSchema.properties.description，给模型看） */
  paramDescriptions: {} as Record<string, string>,
  /** 每个入参的类型（写入 inputSchema.properties.type，与后端执行链 DsParamSpec 对齐） */
  paramTypes: {} as Record<string, string>,
  /** 数组类型入参的元素类型（写入 inputSchema.properties.items.type） */
  paramItemTypes: {} as Record<string, string>,
  /** 加密输出参数：从解析出的出参里勾选 */
  maskColumns: [] as string[],
  remark: '',
})

/** 解析结果（供多选框选择） */
const parsedInputs = ref<string[]>([])
const parsedOutputs = ref<string[]>([])
/** 解析告警（如 SELECT * 无法推断列名） */
const parsedWarnings = ref<string[]>([])

const isEdit = computed(() => !!editingId.value)

/** 当前数据源类型（小写）；详情接口失败时回退路由 query */
const datasourceDbType = ref<string>(((route.query.datasourceType as string) || '').toLowerCase())
/** Oracle / 达梦数据源：动态参数强制全部必填，不可取消勾选 */
const isStrictDs = computed(() => ['oracle', 'dm'].includes(datasourceDbType.value))

/** 参数类型下拉选项（与后端执行链 DsParamSpec.type 对齐） */
const paramTypeOptions = [
  { label: '字符串', value: 'string' },
  { label: '数字', value: 'number' },
  { label: '整数', value: 'integer' },
  { label: '布尔', value: 'boolean' },
  { label: '数组', value: 'array' },
]
/** 数组元素类型选项（数组入参的 items.type，限基本类型） */
const itemTypeOptions = paramTypeOptions.filter(o => o.value !== 'array')

/** 初始化某个参数的四个配置字典（默认值 / 描述 / 类型 / 数组元素类型） */
const initParamDicts = (p: string) => {
  if (form.paramDefaults[p] === undefined) {
    form.paramDefaults[p] = ''
  }
  if (form.paramDescriptions[p] === undefined) {
    form.paramDescriptions[p] = ''
  }
  if (form.paramTypes[p] === undefined) {
    form.paramTypes[p] = 'string'
  }
  if (form.paramItemTypes[p] === undefined) {
    form.paramItemTypes[p] = ''
  }
}

/** 该参数行是否展示配置输入框：Oracle/达梦全参数展示，其余库仅勾选为必填的展示 */
const showParamFields = (p: string) => isStrictDs.value || form.requiredParams.includes(p)

/** 拉取数据源类型（幂等，编辑回显前必须就绪，否则选填参数无法还原） */
const ensureDbType = async () => {
  if (datasourceDbType.value || !datasourceId.value) {
    return
  }
  try {
    const ds = await dataSourceDetail(datasourceId.value)
    if (ds?.dbType) {
      datasourceDbType.value = ds.dbType.toLowerCase()
    }
  }
  catch {
    // 详情获取失败不影响主流程，保留 query 回退值
  }
}

onMounted(() => {
  ensureDbType()
})

/** 重置表单 */
const resetForm = () => {
  form.code = ''
  form.name = ''
  form.description = ''
  form.sqlText = ''
  form.requiredParams = []
  form.paramDefaults = {}
  form.paramDescriptions = {}
  form.paramTypes = {}
  form.paramItemTypes = {}
  form.maskColumns = []
  form.remark = ''
  parsedInputs.value = []
  parsedOutputs.value = []
  parsedWarnings.value = []
  parsed.value = false
}

/** 打开弹窗（新建或编辑） */
const openModal = async (record?: TableListItem) => {
  resetForm()
  editingId.value = record?.id
  // Oracle 规则交互依赖数据源类型，回显前确保已就绪
  await ensureDbType()
  if (record?.id) {
    try {
      const data: CapabilityEntity = await Api.capability.capabilityDetail(record.id, { showErrorMsg: false })
      form.code = data.capabilityCode
      form.name = data.name
      form.description = data.description || ''
      form.sqlText = data.sqlText || ''
      form.maskColumns = [...(data.maskColumns || [])]
      form.remark = data.remark || ''
      applyInputSchema(data.inputSchema)
      // 自动解析一次，让出参/入参复选框可用
      if (form.sqlText) {
        const result = parseSql(form.sqlText)
        parsedInputs.value = result.inputs
        parsedOutputs.value = result.outputs
        parsedWarnings.value = result.warnings || []
        // Oracle/达梦：全部入参强制必填（回显时同样强制勾选，避免历史数据漏勾）
        if (isStrictDs.value) {
          form.requiredParams = [...result.inputs]
        }
        parsed.value = true
      }
    }
    catch (e: any) {
      $message.error(e?.message || '加载能力详情失败')
      return
    }
  }
  modalOpen.value = true
}

/** 解析 SQL：提取入参 / 出参 */
const handleParse = () => {
  if (!form.sqlText.trim()) {
    $message.warning('请先填写 SQL')
    return
  }
  const result = parseSql(form.sqlText)
  parsedInputs.value = result.inputs
  parsedOutputs.value = result.outputs
  parsedWarnings.value = result.warnings || []
  // 保留用户已有的勾选，仅剔除已不在 SQL 中的项；Oracle/达梦强制全部入参必填
  if (isStrictDs.value) {
    form.requiredParams = [...result.inputs]
  }
  else {
    form.requiredParams = form.requiredParams.filter(p => result.inputs.includes(p))
  }
  form.maskColumns = form.maskColumns.filter(c => result.outputs.includes(c))
  // 为展示中的参数初始化默认值/描述/类型/元素类型字典
  const needInit = isStrictDs.value ? result.inputs : form.requiredParams
  for (const p of needInit) {
    initParamDicts(p)
  }
  parsed.value = true
  $message.success(`解析完成：入参 ${result.inputs.length} 个，出参 ${result.outputs.length} 个`)
}

/** 勾选必输入参时同步默认值、描述与类型字典 */
const onRequiredChange = (vals: string[]) => {
  form.requiredParams = vals
  for (const p of vals) {
    initParamDicts(p)
  }
}

/** 构造 MCP 标准 inputSchema：每个参数带 type/description，数组参数带 items.type，默认禁止额外字段 */
const buildInputSchema = (): Record<string, any> => {
  const properties: Record<string, any> = {}
  // Oracle/达梦数据源：全部入参强制必填；其余库必填，或选填必须有默认值
  // 选填参数也要写入 properties（带 default），后端执行时未传的选填参数自动填充 default
  const declared = isStrictDs.value ? parsedInputs.value : form.requiredParams
  for (const p of declared) {
    const defaultValue = form.paramDefaults[p]
    const customDesc = form.paramDescriptions[p]?.trim()
    const fallbackDesc = `查询参数 :${p}${defaultValue ? `，默认值 ${defaultValue}` : ''}`
    const type = form.paramTypes[p] || 'string'
    const prop: Record<string, any> = {
      type,
      description: customDesc || fallbackDesc,
      default: defaultValue ?? '',
    }
    if (type === 'array') {
      prop.items = { type: form.paramItemTypes[p] || 'string' }
    }
    properties[p] = prop
  }
  return {
    type: 'object',
    properties,
    required: isStrictDs.value ? [...parsedInputs.value] : [...form.requiredParams],
    additionalProperties: false,
  }
}

/** 从 inputSchema 还原必输入参、默认值、描述与类型（编辑时）；Oracle/达梦的声明参数全部还原 */
const applyInputSchema = (schema?: Record<string, any>) => {
  if (!schema || typeof schema !== 'object') {
    form.requiredParams = []
    form.paramDefaults = {}
    form.paramDescriptions = {}
    form.paramTypes = {}
    form.paramItemTypes = {}
    return
  }
  const required: string[] = Array.isArray(schema.required) ? schema.required : []
  const props: Record<string, any> = schema.properties || {}
  form.requiredParams = required
  const defaults: Record<string, string> = {}
  const descriptions: Record<string, string> = {}
  const types: Record<string, string> = {}
  const itemTypes: Record<string, string> = {}
  // 还原所有已声明参数（含选填带默认值的），保证编辑回显与再次保存不丢配置
  const declared = isStrictDs.value
    ? new Set([...required, ...Object.keys(props)])
    : new Set(required)
  for (const p of declared) {
    defaults[p] = props[p]?.default !== undefined && props[p]?.default !== null ? String(props[p].default) : ''
    const desc = typeof props[p]?.description === 'string' ? props[p].description : ''
    // 自动生成的兜底描述不回填输入框，避免下次保存被固化成旧文案
    descriptions[p] = desc.startsWith(`查询参数 :${p}`) ? '' : desc
    types[p] = typeof props[p]?.type === 'string' ? props[p].type : 'string'
    const items = props[p]?.items
    itemTypes[p] = items && typeof items === 'object' && typeof items.type === 'string' ? items.type : ''
  }
  form.paramDefaults = defaults
  form.paramDescriptions = descriptions
  form.paramTypes = types
  form.paramItemTypes = itemTypes
}

/** 保存（弹窗确定按钮） */
const handleSave = async () => {
  const code = form.code.trim()
  const name = form.name.trim()
  const description = form.description.trim()
  const sqlText = form.sqlText.trim()
  if (!code) {
    $message.warning('请输入能力编码')
    return
  }
  // 后端校验：小写字母开头，仅小写字母/数字/下划线，2~64 位
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(code)) {
    $message.warning('编码需以小写字母开头，仅含小写字母/数字/下划线，2~64 位')
    return
  }
  if (!name) {
    $message.warning('请输入能力名称')
    return
  }
  if (!description) {
    $message.warning('请输入能力描述（供模型理解与调用）')
    return
  }
  if (description.length > 1024) {
    $message.warning('能力描述最长 1024 字')
    return
  }
  if (!sqlText) {
    $message.warning('请输入查询 SQL（只读 SELECT）')
    return
  }
  // Oracle/达梦数据源动态参数规则：全部入参强制必填（以最新 SQL 为准重新勾选，
  // 避免改完 SQL 未重新解析导致 inputSchema 陈旧；后端 assertTextChainAllParamsRequired 同样强校验）
  if (isStrictDs.value) {
    const result = parseSql(sqlText)
    parsedInputs.value = result.inputs
    form.requiredParams = [...result.inputs]
    for (const p of result.inputs) {
      initParamDicts(p)
    }
  }
  // 通用逐参数校验：参数描述与参数类型必填；数组类型必须选择元素类型
  const shownParams = isStrictDs.value ? parsedInputs.value : form.requiredParams
  for (const p of shownParams) {
    if (!String(form.paramDescriptions[p] ?? '').trim()) {
      $message.warning(`参数 :${p} 的「参数描述」必填，请补充后保存`)
      return
    }
    if (!form.paramTypes[p]) {
      $message.warning(`参数 :${p} 的「参数类型」必选，请选择后保存`)
      return
    }
    if (form.paramTypes[p] === 'array' && !form.paramItemTypes[p]) {
      $message.warning(`参数 :${p} 为数组类型，必须选择「数组元素类型」`)
      return
    }
  }
  saving.value = true
  try {
    const payload = {
      code,
      name,
      description,
      sqlText,
      inputSchema: buildInputSchema(),
      maskColumns: form.maskColumns.length ? [...form.maskColumns] : undefined,
      remark: form.remark.trim() || undefined,
    }
    if (isEdit.value && editingId.value) {
      await Api.capability.capabilityUpdate(editingId.value, payload, { showErrorMsg: false })
      $message.success('保存成功')
    }
    else {
      await Api.capability.capabilityCreate(datasourceId.value, payload, { showErrorMsg: false })
      $message.success('创建成功')
    }
    modalOpen.value = false
    dynamicTableInstance?.reload()
  }
  catch (e: any) {
    $message.error(e?.message || '保存失败')
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="capability-list-page">
    <!-- 返回入口：与详情页一致，置于内容区顶部左侧，纯文字 + 左箭头 -->
    <a-button type="text" class="capability-back" @click="goBack">
      <ArrowLeftOutlined /> 返回数据源
    </a-button>
    <DynamicTable
      row-key="id"
      :header-title="`能力列表${datasourceName ? ` · ${datasourceName}` : ''}`"
      :data-request="loadData"
      :columns="columns"
      :scroll="{ x: 1200 }"
      bordered
      size="small"
    >
      <template #toolbar>
        <a-button type="primary" :disabled="!$auth('system:capability:create')" @click="openModal()">
          <span aria-hidden="true" class="console-create-plus">+</span>新增
        </a-button>
      </template>
    </DynamicTable>

    <!-- 新建/编辑能力弹窗 -->
    <ConsoleDialog
      v-model:open="modalOpen"
      wrap-class-name="capability-dialog"
      :title="isEdit ? '编辑能力' : '新建能力'"
      width="1080px"
      :confirm-loading="saving"
      :mask-closable="false"
      ok-text="保存"
      @ok="handleSave"
    >
      <FrontScope class="capability-dialog-surface">
        <div class="capability-datasource-hint">
          数据源：{{ datasourceName || `ID ${datasourceId}` }}
        </div>
        <a-form layout="vertical" class="capability-form">
          <a-row :gutter="16">
            <a-col :span="12">
              <a-form-item label="编码" required>
                <a-input v-model:value="form.code" placeholder="如 contract_month_sum" :disabled="isEdit" />
              </a-form-item>
            </a-col>
            <a-col :span="12">
              <a-form-item label="名称" required>
                <a-input v-model:value="form.name" placeholder="能力显示名称" />
              </a-form-item>
            </a-col>
          </a-row>

          <a-form-item label="能力描述">
            <a-textarea
              v-model:value="form.description"
              class="capability-desc-input"
              :rows="2"
              placeholder="描述该能力的用途，供模型理解与调用"
              :maxlength="1024"
              show-count
            />
          </a-form-item>

          <a-form-item label="SQL">
            <div class="sql-editor-wrap">
              <a-textarea
                v-model:value="form.sqlText"
                class="capability-sql-input"
                :rows="5"
                placeholder="SELECT ... FROM ... WHERE col = :param（只读 SELECT，命名参数用 :name 占位）"
              />
              <a-button type="primary" class="parse-btn" @click="handleParse">
                <!-- <span class="parse-btn-icon">⚡</span> -->
                解析 SQL
              </a-button>
            </div>
            <div class="sql-parse-bar">
              <span class="parse-tip">解析出 SQL 中的入参与出参，用于下方勾选</span>
              <span v-if="parsed" class="parse-summary">
                <a-tag color="blue">入参 {{ parsedInputs.length }}</a-tag>
                <a-tag color="green">出参 {{ parsedOutputs.length }}</a-tag>
              </span>
            </div>
            <div v-if="parsedWarnings.length" class="parse-warnings">
              <a-alert
                v-for="w in parsedWarnings"
                :key="w"
                type="warning"
                show-icon
                :message="w"
                banner
                class="parse-warning-item"
              />
            </div>
          </a-form-item>

          <a-alert
            v-if="isStrictDs"
            type="warning"
            show-icon
            class="oracle-rule-alert"
            :message="`${datasourceDbType === 'dm' ? '达梦' : 'Oracle'} 数据源动态参数规则`"
            description="每个 :name 参数强制勾选为「必填」且不可取消，同时必须填写参数描述与参数类型（数组类型还需选择元素类型）。"
          />

          <a-row :gutter="16">
            <a-col :span="12">
              <a-form-item label="动态入参">
                <div class="field-hint">
                  {{ isStrictDs
                    ? `SQL 中的 :name 命名参数：${datasourceDbType === 'dm' ? '达梦' : 'Oracle'} 数据源要求全部必填（强制勾选、不可取消）`
                    : 'SQL 中的 :name 命名参数（与后端执行时的绑定行为一致），勾选后填写默认值、描述与类型' }}
                </div>
                <div v-if="parsedInputs.length" class="param-box">
                  <a-checkbox-group :value="form.requiredParams" @change="(vals: any) => onRequiredChange(vals.map(String))">
                    <div v-for="p in parsedInputs" :key="p" class="param-row">
                      <a-checkbox :value="p" :disabled="isStrictDs">
                        <code>:{{ p }}</code>
                      </a-checkbox>
                      <a-select
                        v-if="showParamFields(p)"
                        v-model:value="form.paramTypes[p]"
                        class="type-select"
                        size="small"
                        placeholder="参数类型"
                        :options="paramTypeOptions"
                      />
                      <a-select
                        v-if="showParamFields(p) && form.paramTypes[p] === 'array'"
                        v-model:value="form.paramItemTypes[p]"
                        class="item-type-select"
                        size="small"
                        placeholder="元素类型"
                        :options="itemTypeOptions"
                      />
                      <a-input
                        v-if="showParamFields(p)"
                        v-model:value="form.paramDefaults[p]"
                        class="default-input"
                        placeholder="默认值"
                        size="small"
                      />
                      <a-input
                        v-if="showParamFields(p)"
                        v-model:value="form.paramDescriptions[p]"
                        class="desc-input"
                        placeholder="参数描述（必填，给模型看）"
                        size="small"
                      />
                    </div>
                  </a-checkbox-group>
                </div>
                <div v-else class="empty-hint">
                  点击「解析 SQL」后展示 SQL 中的入参
                </div>
              </a-form-item>
            </a-col>
            <a-col :span="12">
              <a-form-item label="加密输出参数">
                <div class="field-hint">
                  勾选需要脱敏/加密输出的结果列（如身份证、手机号）
                </div>
                <div v-if="parsedOutputs.length" class="param-box">
                  <a-checkbox-group v-model:value="form.maskColumns">
                    <div v-for="c in parsedOutputs" :key="c" class="param-row">
                      <a-checkbox :value="c">
                        <code>{{ c }}</code>
                      </a-checkbox>
                    </div>
                  </a-checkbox-group>
                </div>
                <div v-else class="empty-hint">
                  点击「解析 SQL」后展示 SQL 的出参列
                </div>
              </a-form-item>
            </a-col>
          </a-row>

          <a-form-item label="备注">
            <a-textarea v-model:value="form.remark" :rows="2" placeholder="选填" :maxlength="512" show-count />
          </a-form-item>
        </a-form>
      </FrontScope>
    </ConsoleDialog>

    <!-- 授权弹窗 -->
    <ConsoleDialog
      v-model:open="grantOpen"
      wrap-class-name="capability-grant-dialog"
      :title="`能力授权 · ${grantRecord?.name || ''}`"
      width="640px"
      :confirm-loading="grantSaving"
      :mask-closable="false"
      ok-text="保存"
      @ok="handleGrantSave"
    >
      <FrontScope class="capability-dialog-surface">
        <div v-if="grantRecord" class="capability-datasource-hint">
          能力：{{ grantRecord.capabilityCode }}（{{ grantRecord.name }}）
        </div>
        <div class="grant-toolbar">
          <span class="field-hint">勾选要授权的角色，保存时全量更新（未勾选的角色将被取消授权）</span>
          <a-button size="small" @click="selectAllGrant">
            全选
          </a-button>
          <a-button size="small" @click="clearGrant">
            清空
          </a-button>
        </div>
        <a-spin :spinning="grantLoading">
          <div v-if="grantRoles.length" class="grant-box">
            <a-checkbox-group :value="grantChecked" class="grant-group" @change="onGrantChange">
              <div v-for="role in grantRoles" :key="role.id" class="grant-row">
                <a-checkbox :value="role.id">
                  <span class="grant-role-name">{{ role.name }}</span>
                  <code class="grant-role-value">{{ role.value }}</code>
                </a-checkbox>
                <a-tag :color="grantChecked.includes(role.id) ? 'green' : 'default'">
                  {{ grantChecked.includes(role.id) ? '已授权' : '未授权' }}
                </a-tag>
              </div>
            </a-checkbox-group>
          </div>
          <div v-else-if="!grantLoading" class="empty-hint">
            暂无角色数据
          </div>
        </a-spin>
        <div v-if="grantRoles.length >= 100" class="field-hint grant-limit-hint">
          角色较多，仅展示前 100 个，超出部分请通过角色名称筛选后处理
        </div>
      </FrontScope>
    </ConsoleDialog>
  </div>
</template>

<style lang="less" scoped>
/** 返回入口：复刻详情页 .teach-detail-back 的观感（无边框、左箭头、次级文字色） */
.capability-back {
  /* 文字起点 = 按钮左移 -30px + 内边距 8px + 箭头 14px + 间距 8px ≈ 0，
     使「返回数据源」文字与下方查询框左对齐，箭头单独凸出到更左侧 */
  margin: -8px 0 16px -30px;
  padding-inline: 8px;
  color: var(--ui-secondary, #4d4d4d);

  &:hover {
    color: var(--ui-accent, #4a53f8);
  }
}

.oracle-rule-alert {
  margin-bottom: 12px;
}

.parse-warnings {
  margin-top: 8px;
}

.parse-warning-item {
  margin-bottom: 4px;
}

/** 数据源提示：18px 加粗纯文字，去掉浅蓝背景块 */
.capability-datasource-hint {
  color: var(--ui-text, #191c21);
  font-size: 18px;
  font-weight: 600;
  margin-bottom: 12px;
  padding: 0;
  background: none;
  border-radius: 0;
}

/**
 * 新建/编辑弹窗表单：收紧间距。
 * 全局 console-dialog.less 里 .ant-form-item margin-bottom:20px、label padding-bottom:8px，
 * 选择器特异性很高（body:has(.figma-console-scope) ...），这里用 !important 仅在本表单内覆盖，
 * 不影响其他弹窗。
 */
.capability-form {
  :deep(.ant-form-item) {
    margin-bottom: 12px !important;
  }

  :deep(.ant-form-item-label) {
    padding-bottom: 4px !important;
  }

  /** 能力描述固定 2-3 行高，避免被全局 .ant-input 的 min-height 撑高 */
  :deep(.capability-desc-input) {
    height: 76px !important;
    min-height: 0 !important;
    resize: vertical;
  }
}

/** SQL 编辑区：解析按钮悬浮在输入框内部右下角 */
.sql-editor-wrap {
  position: relative;

  :deep(.capability-sql-input) {
    padding-bottom: 40px;
  }

  /* antd-vue 的 a-button 根元素不继承本组件 scopeId，必须用 :deep 命中，
     否则 scoped 会把 .parse-btn 编译成 .parse-btn[data-v-xxx] 而匹配不上 */
  :deep(.parse-btn) {
    position: absolute;
    right: 10px;
    bottom: 10px;
    margin: 0;
    font-weight: 600;
    /* 压过全局 console-buttons.less 的亮色渐变主按钮规范（body:has(...) 高特异性），改为浅色轻量按钮 */
    background: var(--ui-accent-tint, #e6e7fc) !important;
    color: var(--ui-accent, #4a53f8) !important;
    box-shadow: none !important;
  }

  :deep(.parse-btn-icon) {
    font-size: 14px;
    margin-right: 4px;
  }
}

.sql-parse-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 6px;
  padding: 4px 12px;
  background: rgba(24, 144, 255, 0.05);
  border: 1px solid rgba(24, 144, 255, 0.18);
  border-radius: 6px;
  line-height: 20px;

  .parse-tip {
    color: var(--ui-muted, #666);
    font-size: 13px;
  }
}

.parse-summary {
  display: inline-flex;
  gap: 6px;
  margin-left: auto;
}

.field-hint {
  color: var(--ui-muted, #999);
  font-size: 12px;
  margin-bottom: 8px;
}

.param-box {
  border: 1px solid var(--ui-line, #f0f0f0);
  border-radius: 6px;
  padding: 10px 12px;
  max-height: 200px;
  overflow-y: auto;
}

.grant-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;

  .field-hint {
    flex: 1;
    margin-bottom: 0;
  }
}

.grant-box {
  border: 1px solid var(--ui-line, #f0f0f0);
  border-radius: 6px;
  padding: 10px 12px;
  max-height: 360px;
  overflow-y: auto;
}

.grant-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 4px;
  border-bottom: 1px dashed var(--ui-line, #f0f0f0);

  &:last-child {
    border-bottom: none;
  }

  .grant-role-name {
    margin-right: 8px;
  }

  .grant-role-value {
    color: var(--ui-muted, #999);
    font-size: 12px;
  }
}

.grant-limit-hint {
  margin-top: 8px;
}

.param-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  min-height: 30px;
  padding: 4px 0;

  code {
    font-size: 12px;
  }
}

.default-input {
  width: 110px;
  flex-shrink: 0;
}

.type-select {
  width: 92px;
  flex-shrink: 0;
}

.item-type-select {
  width: 104px;
  flex-shrink: 0;
}

.desc-input {
  flex: 1;
  min-width: 0;
}

.empty-hint {
  border: 1px dashed var(--ui-line, #d9d9d9);
  border-radius: 6px;
  padding: 14px;
  text-align: center;
  color: var(--ui-muted, #999);
  font-size: 12px;
}
</style>
