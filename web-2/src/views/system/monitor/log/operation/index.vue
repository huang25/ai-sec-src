<script setup lang="tsx">
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import type { TableColumn } from '@/components/core/dynamic-table'
import { Tag, message } from 'ant-design-vue'
import { ref, computed } from 'vue'
import dayjs from 'dayjs'
import Api from '@/api/'
import { jsonToSheetXlsx } from '@/components/basic/excel'
import { useTable } from '@/components/core/dynamic-table'
import { formatToDateTime } from '@/utils/dateUtil'
import { hasPermission } from '@/permission'

defineOptions({
  name: 'SystemMonitorOperationLog',
})

const [DynamicTable] = useTable({ size: 'small' })

/** 未选择日期时不附加时间范围。 */
async function loadOperationLogs(params: Recordable) {
  const time = params.time?.length === 2 ? params.time : undefined
  return Api.systemLog.logOperationList({ ...params, time })
}

/** 导出加载状态 */
const exportLoading = ref(false)

/** 导出操作日志 */
async function handleExport() {
  if (exportLoading.value)
    return

  // 通过 DynamicTable 暴露的 searchFormRef 获取当前搜索表单的筛选条件
  const searchFormRef = dynamicTableRef.value?.searchFormRef
  const searchParams = searchFormRef?.value?.getFieldsValue?.() || {}
  // 导出沿用列表范围，未选择日期时导出全部匹配记录
  const time = searchParams.time?.length === 2
    ? searchParams.time
    : undefined

  exportLoading.value = true
  try {
    const res = await Api.systemLog.logOperationExport({
      ...searchParams,
      time,
    })

    const items = res.items || []

    if (items.length === 0) {
      message.warning('当前筛选条件下无数据可导出')
      return
    }

    // 构造导出数据：列与前端列表对齐
    const exportData = items.map((item: API.OperationLogInfo) => ({
      操作者: item.operatorName || '-',
      来源: sourceLabelMap.get(item.source ?? '') || item.source || '-',
      模块: moduleLabelMap.get(item.module) || item.module,
      动作: actionLabelMap.get(item.action) || item.action,
      对象类型: targetTypeLabelMap.get(item.targetType ?? '') || item.targetType || '-',
      对象名称: item.targetName || '-',
      业务用户: item.targetUserName || '-',
      变更摘要: item.summary || '-',
      结果: item.result === 'success' ? '成功' : '失败',
      失败原因: item.errorMsg || '-',
      IP: item.ip || '-',
      请求标识: item.requestId || '-',
      操作时间: formatToDateTime(item.createdAt),
    }))

    const fileName = `操作日志_${dayjs().format('YYYY-MM-DD_HH-mm-ss')}.xlsx`

    jsonToSheetXlsx({
      data: exportData,
      filename: fileName,
      write2excelOpts: { bookType: 'xlsx' },
    })

    message.success(`导出成功，共 ${items.length} 条记录`)
  }
  catch (e: any) {
    message.error(e?.message || '导出失败，请稍后重试')
  }
  finally {
    exportLoading.value = false
  }
}

const dynamicTableRef = ref()

/** 详情弹窗状态 */
const detailVisible = ref(false)
const detailLoading = ref(false)
const detailData = ref<API.OperationLogInfo | null>(null)

/** 打开详情弹窗并加载数据 */
async function handleDetail(id: number) {
  detailVisible.value = true
  detailLoading.value = true
  detailData.value = null
  try {
    const res = await Api.systemLog.logOperationDetail(id)
    detailData.value = res
  }
  catch (e: any) {
    message.error(e?.message || '加载详情失败')
  }
  finally {
    detailLoading.value = false
  }
}

/** 详情弹窗中的字段列表 */
const detailFields = computed(() => {
  if (!detailData.value)
    return []
  const d = detailData.value
  return [
    { label: '日志来源', value: sourceLabelMap.get(d.source ?? '') || d.source || '-' },
    { label: '操作者', value: d.operatorName || '-' },
    { label: '操作模块', value: moduleLabelMap.get(d.module) || d.module || '-' },
    { label: '操作动作', value: actionLabelMap.get(d.action) || d.action || '-' },
    { label: '对象类型', value: targetTypeLabelMap.get(d.targetType ?? '') || d.targetType || '-' },
    { label: '对象名称', value: d.targetName || '-' },
    { label: '业务用户', value: d.targetUserName || '-' },
    { label: '变更摘要', value: d.summary || '-' },
    { label: '操作结果', value: d.result === 'success' ? '成功' : '失败' },
    { label: '失败原因', value: d.errorMsg || '-' },
    { label: '操作IP', value: d.ip || '-' },
    { label: 'User-Agent', value: d.ua || '-' },
    { label: '请求标识', value: d.requestId || '-' },
    { label: '事件标识', value: d.eventId || '-' },
    { label: '关联任务标识', value: d.taskId || '-' },
    { label: '操作时间', value: formatToDateTime(d.createdAt) },
  ]
})

/** 详情弹窗中的 detail JSON 文本 */
const detailJsonText = computed(() => {
  if (!detailData.value?.detail)
    return ''
  try {
    return JSON.stringify(detailData.value.detail, (key, value) =>
      /^(?:id|(?:user|newapi_?user|platform_?user|operator|target_?user|subject|model|channel|token|key|account|role|grant)_?ids?)$/i.test(key) ? undefined : value, 2)
  }
  catch {
    return String(detailData.value.detail)
  }
})

const sourceOptions = [
  { label: '平台', value: 'platform' },
  { label: '业务', value: 'business' },
  { label: '系统', value: 'system' },
]

const moduleOptions = [
  { label: '用户', value: 'user' },
  { label: '角色', value: 'role' },
  { label: '菜单', value: 'menu' },
  { label: '部门', value: 'dept' },
  { label: '渠道', value: 'channel' },
  { label: '模型', value: 'model' },
  { label: '额度', value: 'quota' },
  { label: '文件', value: 'file' },
  { label: '认证', value: 'auth' },
  { label: '业务', value: 'business' },
  { label: '日志', value: 'log' },
]

const targetTypeOptions = [
  { label: '用户', value: 'user' },
  { label: '角色', value: 'role' },
  { label: '文件', value: 'file' },
  { label: '账号', value: 'account' },
  { label: '模型', value: 'model' },
  { label: '渠道', value: 'channel' },
  { label: '任务', value: 'task' },
  { label: '密钥', value: 'key' },
  { label: '标签', value: 'tag' },
  { label: '工作流', value: 'workflow' },
  { label: '连接', value: 'connection' },
  { label: '操作日志', value: 'operation_log' },
]

const actionOptions = [
  { label: '创建', value: 'create' },
  { label: '更新', value: 'update' },
  { label: '删除', value: 'delete' },
  { label: '启用', value: 'enable' },
  { label: '停用', value: 'disable' },
  { label: '授权', value: 'grant' },
  { label: '撤销', value: 'revoke' },
  { label: '调整', value: 'adjust' },
  { label: '登录', value: 'login' },
  { label: '登出', value: 'logout' },
  { label: '上传', value: 'upload' },
  { label: '创建目录', value: 'mkdir' },
  { label: '重命名', value: 'rename' },
  { label: '剪切', value: 'cut' },
  { label: '复制', value: 'copy' },
  { label: '提交', value: 'submit' },
  { label: '确认', value: 'confirm' },
  { label: '审批', value: 'approve' },
  { label: '拒绝', value: 'reject' },
  { label: '完成', value: 'complete' },
  { label: '失败', value: 'fail' },
  { label: '取消', value: 'cancel' },
  { label: '导出', value: 'export' },
]

const resultOptions = [
  { label: '成功', value: 'success' },
  { label: '失败', value: 'failed' },
]

/** 来源/模块/动作/对象类型的中文映射，用于列表渲染和导出时转换 */
const sourceLabelMap = new Map(sourceOptions.map(o => [o.value, o.label]))
const moduleLabelMap = new Map(moduleOptions.map(o => [o.value, o.label]))
const actionLabelMap = new Map(actionOptions.map(o => [o.value, o.label]))
const targetTypeLabelMap = new Map(targetTypeOptions.map(o => [o.value, o.label]))

const columns: TableColumn<API.OperationLogInfo>[] = [
  {
    title: '操作者',
    dataIndex: 'operatorName',
    width: 120,
  },
  {
    title: '来源',
    dataIndex: 'source',
    width: 80,
    hideInSearch: true,
    customRender: ({ record }) => {
      return sourceLabelMap.get(record.source) ?? record.source
    },
  },
  {
    title: '模块',
    dataIndex: 'module',
    width: 100,
    formItemProps: {
      component: 'Select',
      componentProps: {
        options: moduleOptions,
        allowClear: true,
      },
    },
    customRender: ({ record }) => {
      const found = moduleOptions.find(o => o.value === record.module)
      return found?.label ?? record.module
    },
  },
  {
    title: '动作',
    dataIndex: 'action',
    width: 100,
    formItemProps: {
      component: 'Select',
      componentProps: {
        options: actionOptions,
        allowClear: true,
      },
    },
    customRender: ({ record }) => {
      const found = actionOptions.find(o => o.value === record.action)
      return found?.label ?? record.action
    },
  },
  {
    title: '对象类型',
    dataIndex: 'targetType',
    width: 100,
    hideInSearch: true,
    customRender: ({ record }) => {
      return targetTypeLabelMap.get(record.targetType ?? '') ?? record.targetType ?? '-'
    },
  },
  {
    title: '对象名称',
    dataIndex: 'targetName',
    width: 150,
  },
  {
    title: '业务用户',
    dataIndex: 'targetUserName',
    width: 120,
    hideInSearch: true,
  },
  {
    title: '变更摘要',
    dataIndex: 'summary',
    width: 250,
    hideInSearch: true,
    ellipsis: true,
  },
  {
    title: '结果',
    dataIndex: 'result',
    width: 80,
    formItemProps: {
      component: 'Select',
      componentProps: {
        options: resultOptions,
        allowClear: true,
      },
    },
    customRender: ({ record }) => {
      return record.result === 'success'
        ? <Tag color="green">成功</Tag>
        : <Tag color="red">失败</Tag>
    },
  },
  {
    title: '失败原因',
    dataIndex: 'errorMsg',
    width: 200,
    hideInSearch: true,
    ellipsis: true,
  },
  {
    title: 'IP',
    dataIndex: 'ip',
    width: 120,
    hideInSearch: true,
    customRender: ({ record }) => {
      return record.ip ? <Tag color="blue">{record.ip}</Tag> : '-'
    },
  },
  {
    title: '请求标识',
    dataIndex: 'requestId',
    width: 120,
    hideInSearch: true,
    ellipsis: true,
  },
  {
    title: '操作时间',
    dataIndex: 'time',
    width: 160,
    customRender({ record }) {
      return formatToDateTime(record.createdAt)
    },
    formItemProps: {
      component: 'RangePicker',
      componentProps: {
        valueFormat: 'YYYY-MM-DD HH:mm:ss',
      },
      transform(value) {
        // 清空日期后恢复全部数据
        if (!value || !value.length) {
          return undefined
        }
        const [startDate, endDate] = value
        if (startDate && endDate) {
          return [
            dayjs(startDate).startOf('day').format('YYYY-MM-DD HH:mm:ss'),
            dayjs(endDate).endOf('day').format('YYYY-MM-DD HH:mm:ss'),
          ]
        }
        return undefined
      },
    },
  },
  {
    title: '操作',
    dataIndex: 'action_btn',
    width: 80,
    hideInSearch: true,
    fixed: 'right',
    customRender: ({ record }) => {
      return (
        <a-button class="console-table-action" type="link" size="small" onClick={() => handleDetail(record.id)}>
          详情
        </a-button>
      )
    },
  },
]
</script>

<template>
  <!-- Transition 要求单根元素：DynamicTable 与详情弹窗必须有共同父节点，否则切页动画中断导致内容区空白 -->
  <div class="operation-log-page">
    <DynamicTable
      ref="dynamicTableRef"
      header-title="操作日志"
    :data-request="loadOperationLogs"
    :columns="columns"
    :scroll="{ x: 2000 }"
  >
    <template #toolbar>
      <a-button
        v-if="hasPermission('system:log:operation:export')"
        type="primary"
        :loading="exportLoading"
        @click="handleExport"
      >
        导出
      </a-button>
    </template>
  </DynamicTable>

  <!-- 操作日志详情弹窗 -->
  <ConsoleDialog
    v-model:open="detailVisible"
    title="操作日志详情"
    width="720px"
    :footer="null"
    destroy-on-close
  >
    <a-spin :spinning="detailLoading">
      <a-descriptions v-if="detailData" :column="2" bordered size="small">
        <a-descriptions-item
          v-for="field in detailFields"
          :key="field.label"
          :label="field.label"
          :span="field.label === '变更摘要' || field.label === '失败原因' || field.label === 'User-Agent' || field.label === '请求标识' || field.label === '事件标识' || field.label === '关联任务标识' ? 2 : 1"
        >
          {{ field.value }}
        </a-descriptions-item>
      </a-descriptions>

      <div v-if="detailJsonText" class="detail-json-section">
        <div class="detail-json-label">
          变更详情 (detail)
        </div>
        <ConsoleInput multiline
          :value="detailJsonText"
          :auto-size="{ minRows: 4, maxRows: 20 }"
          readonly
          class="detail-json-textarea"
        />
      </div>
    </a-spin>
  </ConsoleDialog>
  </div>
</template>

<style scoped>
.detail-json-section {
  margin-top: 16px;
}

.detail-json-label {
  margin-bottom: 8px;
  font-weight: 600;
  color: var(--ui-text);
}

.detail-json-textarea {
  font-family: 'Monaco', 'Menlo', 'Consolas', 'Courier New', monospace;
  font-size: 12px;
}
</style>
