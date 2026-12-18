<script lang="ts" setup>
import { CopyOutlined, InfoCircleOutlined } from '@ant-design/icons-vue'
import { Button, Card, Collapse, CollapsePanel, Descriptions, DescriptionsItem, message, Popconfirm, Table, Tag, Tooltip } from 'ant-design-vue'
import { h, onMounted, ref } from 'vue'
import Api from '@/api/'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { copyToClipboard } from '@/utils/clipboard'
import { formatToDateTime } from '@/utils/dateUtil'
import { mcpConnection } from '@/utils/mcpConnection'

defineOptions({
  name: 'AccountSettings',
})

// ─── 状态 ──────────────────────────────────────────────
const status = ref<API.McpCredentialStatus | null>(null)
const usageLogs = ref<API.McpUsageLog[]>([])
const usageLoading = ref(false)
const usageTotal = ref(0)
const usagePage = ref(1)
const usagePageSize = ref(10)
const secretResult = ref<API.McpCredentialResult | null>(null)
const secretModalVisible = ref(false)

const capabilities = ref<API.McpCapability[]>([])
const capabilityLoading = ref(false)
const capabilityTotal = ref(0)
const capabilityPage = ref(1)
const capabilityPageSize = ref(10)

const activating = ref(false)
const disabling = ref(false)
const resetting = ref(false)
const copying = ref(false)

// ─── 使用记录表格列 ────────────────────────────────────
const usageColumns = [
  { title: '时间', dataIndex: 'createdAt', width: 180, customRender: ({ text }: any) => text ? formatToDateTime(new Date(text)) : '—' },
  { title: '动作', dataIndex: 'action', width: 180, ellipsis: true },
  {
    title: '结果',
    dataIndex: 'result',
    width: 100,
    customRender: ({ text }: any) => {
      return text === 'success' ? '✅ 成功' : '❌ 失败'
    },
  },
  { title: '详情', dataIndex: 'detail', ellipsis: true },
]

// ─── 可用能力：分类文案与标签色 ────────────────────────
const categoryMeta: Record<API.McpCapabilityCategory, { label: string, color: string }> = {
  builtin: { label: '内置工具', color: 'blue' },
  netdisk: { label: '网盘工具', color: 'green' },
  datasource: { label: '数据源能力', color: 'purple' },
}

// ─── 能力详情 ──────────────────────────────────────────
const capabilityDetail = ref<API.McpCapability | null>(null)
const capabilityDetailVisible = ref(false)

const openCapabilityDetail = (item: API.McpCapability) => {
  capabilityDetail.value = item
  capabilityDetailVisible.value = true
}

// ─── 可用能力表格列 ────────────────────────────────────
const capabilityColumns = [
  {
    title: '能力',
    dataIndex: 'title',
    width: 220,
    customRender: ({ record }: any) => record.title,
  },
  {
    title: '工具名',
    dataIndex: 'name',
    width: 240,
    ellipsis: true,
    customRender: ({ text }: any) => h('span', { class: 'mono' }, text),
  },
  {
    title: '类别',
    dataIndex: 'category',
    width: 110,
    customRender: ({ text }: any) => {
      const meta = categoryMeta[text as API.McpCapabilityCategory]
      return meta ? h(Tag, { color: meta.color }, () => meta.label) : '—'
    },
  },
  {
    title: '读写',
    dataIndex: 'readOnly',
    width: 90,
    customRender: ({ text }: any) => (text ? h(Tag, { color: 'default' }, () => '只读') : h(Tag, { color: 'warning' }, () => '写入')),
  },
  {
    title: '说明',
    dataIndex: 'description',
    ellipsis: true,
  },
  {
    title: '操作',
    key: 'action',
    width: 100,
    customRender: ({ record }: any) => h(Button, {
      type: 'link',
      size: 'small',
      onClick: () => openCapabilityDetail(record),
    }, () => '查看详情'),
  },
]

/**
 * ─── 数据加载 ──────────────────────────────────────────
 */
const loadStatus = async () => {
  try {
    status.value = mcpConnection(await Api.mcp.mcpCredentialStatus({ showErrorMsg: false }))
  }
  catch (e: any) {
    message.error(e?.message || '加载 MCP 状态失败')
  }
}

const loadUsageLogs = async () => {
  usageLoading.value = true
  try {
    const res = await Api.mcp.mcpUsageLogs({ page: usagePage.value, pageSize: usagePageSize.value })
    usageLogs.value = res.items
    usageTotal.value = res.total
  }
  catch {
    usageLogs.value = []
    usageTotal.value = 0
  }
  finally {
    usageLoading.value = false
  }
}

const handleUsagePageChange = (current: number, size: number) => {
  usagePage.value = current
  usagePageSize.value = size
  loadUsageLogs()
}

const loadCapabilities = async () => {
  capabilityLoading.value = true
  try {
    const res = await Api.mcp.mcpCapabilities({ page: capabilityPage.value, pageSize: capabilityPageSize.value })
    capabilities.value = res.items
    capabilityTotal.value = res.total
  }
  catch {
    capabilities.value = []
    capabilityTotal.value = 0
  }
  finally {
    capabilityLoading.value = false
  }
}

const handleCapabilityPageChange = (current: number, size: number) => {
  capabilityPage.value = current
  capabilityPageSize.value = size
  loadCapabilities()
}

// ─── 能力详情 ──────────────────────────────────────────
// (状态与打开详情函数已在表格列之前定义，供列渲染引用)

/**
 * ─── 操作 ──────────────────────────────────────────────
 */
const handleActivate = async () => {
  activating.value = true
  try {
    const result = await Api.mcp.mcpCredentialActivate({ showErrorMsg: false, successMsg: '开通成功' })
    secretResult.value = mcpConnection(result)
    secretModalVisible.value = true
    await loadStatus()
    await loadUsageLogs()
  }
  catch (e: any) {
    message.error(e?.message || '开通失败')
  }
  finally {
    activating.value = false
  }
}

const handleDisable = async () => {
  disabling.value = true
  try {
    await Api.mcp.mcpCredentialDisable({ showErrorMsg: false, successMsg: '停用成功' })
    await loadStatus()
  }
  catch (e: any) {
    message.error(e?.message || '停用失败')
  }
  finally {
    disabling.value = false
  }
}

const handleReset = async () => {
  resetting.value = true
  try {
    const result = await Api.mcp.mcpCredentialReset({ showErrorMsg: false, successMsg: '重置成功' })
    secretResult.value = mcpConnection(result)
    secretModalVisible.value = true
    await loadStatus()
    await loadUsageLogs()
  }
  catch (e: any) {
    message.error(e?.message || '重置失败')
  }
  finally {
    resetting.value = false
  }
}

const handleCopyText = async (text?: string, success = '已复制到剪贴板') => {
  if (!text) {
    return
  }
  try {
    await copyToClipboard(text)
    message.success(success)
  }
  catch {
    message.error('复制失败，请手动复制')
  }
}

const handleCopyToolName = () => handleCopyText(capabilityDetail.value?.name, '工具名已复制到剪贴板')

const handleCopyConfig = async () => {
  copying.value = true
  try {
    await handleCopyText(status.value?.configExample, '配置已复制到剪贴板')
  }
  finally {
    copying.value = false
  }
}

const handleCopySecretConfig = () => handleCopyText(secretResult.value?.configExample, '配置已复制到剪贴板')

const handleCloseSecretModal = () => {
  secretModalVisible.value = false
  secretResult.value = null
}

// ─── 初始化 ────────────────────────────────────────────
onMounted(async () => {
  await loadStatus()
  if (status.value?.status !== 'not_active') {
    await loadUsageLogs()
  }
  await loadCapabilities()
})
</script>

<template>
  <div class="mcp-settings-page">
    <Card title="MCP 接入管理" :bordered="false" class="mcp-card">
      <template #extra>
        <Tooltip title="平台提供统一 MCP 服务，供 TeleAgent 等客户端连接">
          <InfoCircleOutlined />
        </Tooltip>
      </template>

      <!-- 状态展示区 -->
      <Descriptions :column="2" bordered size="small" class="mcp-desc">
        <DescriptionsItem label="服务地址">
          <span>{{ status?.mcpServiceUrl || '-' }}</span>
          <Button type="link" size="small" aria-label="复制 MCP 服务地址" :disabled="!status?.mcpServiceUrl" @click="handleCopyText(status?.mcpServiceUrl)">
            <CopyOutlined />
          </Button>
        </DescriptionsItem>
        <DescriptionsItem label="密钥状态">
          <Tag v-if="status?.status === 'active'" color="success">
            有效
          </Tag>
          <Tag v-else-if="status?.status === 'disabled'" color="error">
            已停用
          </Tag>
          <Tag v-else color="default">
            未开通
          </Tag>
        </DescriptionsItem>
        <DescriptionsItem label="创建时间">
          {{ status?.createdAt ? formatToDateTime(new Date(status.createdAt)) : '—' }}
        </DescriptionsItem>
        <DescriptionsItem label="最近使用时间">
          {{ status?.lastUsedAt ? formatToDateTime(new Date(status.lastUsedAt)) : '—' }}
        </DescriptionsItem>
        <DescriptionsItem label="密钥（脱敏）">
          <span class="fingerprint">{{ status?.fingerprint || '—' }}</span>
        </DescriptionsItem>
      </Descriptions>

      <!-- 操作按钮区 -->
      <div class="mcp-actions">
        <Button
          v-if="status?.status === 'not_active' || status?.status === 'disabled'"
          type="primary"
          :loading="activating"
          @click="handleActivate"
        >
          开通
        </Button>
        <template v-if="status?.status === 'active'">
          <Button type="default" :loading="copying" @click="handleCopyConfig">
            复制配置
          </Button>
          <Button type="default" :loading="resetting" @click="handleReset">
            重置
          </Button>
          <Popconfirm title="确认停用 MCP 密钥？停用后所有客户端将无法连接。" @confirm="handleDisable">
            <Button type="default" danger :loading="disabling">
              停用
            </Button>
          </Popconfirm>
        </template>
      </div>

      <!-- 使用记录区（P2） -->
      <div v-if="status?.status !== 'not_active'" class="mcp-usage-section">
        <Collapse>
          <CollapsePanel key="usage" header="使用记录">
            <Table
              :data-source="usageLogs"
              :columns="usageColumns"
              :scroll="{ x: 760 }"
              :pagination="false"
              size="small"
              row-key="id"
              :loading="usageLoading"
            />
            <FrontPager
              :model-value="usagePage"
              :size="usagePageSize"
              :total="usageTotal"
              :size-options="[10, 20, 50, 100]"
              label="使用记录"
              @change="handleUsagePageChange"
            />
          </CollapsePanel>
        </Collapse>
      </div>
    </Card>

    <!-- 可用 MCP 能力：仅列出当前账号实际可调用的工具，与客户端 tools/list 同源 -->
    <Card title="可用 MCP 能力" :bordered="false" class="mcp-card mcp-capability-card">
      <template #extra>
        <Tooltip title="清单按当前账号的角色与权限实时计算，与 MCP 客户端 tools/list 返回一致">
          <InfoCircleOutlined />
        </Tooltip>
      </template>

      <Table
        :data-source="capabilities"
        :columns="capabilityColumns"
        :scroll="{ x: 980 }"
        :pagination="false"
        size="small"
        row-key="name"
        :loading="capabilityLoading"
      />
      <FrontPager
        :model-value="capabilityPage"
        :size="capabilityPageSize"
        :total="capabilityTotal"
        :size-options="[10, 20, 50]"
        label="可用能力"
        @change="handleCapabilityPageChange"
      />
    </Card>

    <!-- 密钥展示弹窗（开通/重置成功后） -->
    <ConsoleDialog
      v-model:open="secretModalVisible"
      title="MCP 密钥已生成"
      :mask-closable="false"
      width="640px"
    >

      <Descriptions :column="1" bordered size="small">
        <DescriptionsItem label="完整密钥">
          <span class="secret-text">{{ secretResult?.secret }}</span>
          <Button type="link" size="small" aria-label="复制 MCP 完整密钥" :disabled="!secretResult?.secret" @click="handleCopyText(secretResult?.secret)">
            <CopyOutlined />
          </Button>
        </DescriptionsItem>
        <DescriptionsItem label="服务地址">
          <span>{{ secretResult?.mcpServiceUrl }}</span>
          <Button type="link" size="small" aria-label="复制弹窗中的 MCP 服务地址" :disabled="!secretResult?.mcpServiceUrl" @click="handleCopyText(secretResult?.mcpServiceUrl)">
            <CopyOutlined />
          </Button>
        </DescriptionsItem>
      </Descriptions>
      <div class="config-example-section">
        <div class="config-example-header">
          <span>TeleAgent 配置示例</span>
          <Button type="link" size="small" @click="handleCopySecretConfig">
            复制
          </Button>
        </div>
        <pre class="config-example-code">{{ secretResult?.configExample }}</pre>
      </div>
      <template #footer>
        <Button type="primary" @click="handleCloseSecretModal">
          我已保存
        </Button>
      </template>
    </ConsoleDialog>

    <!-- 能力详情弹窗：完整说明可能很长，单独展示并支持复制工具名 -->
    <ConsoleDialog
      v-model:open="capabilityDetailVisible"
      title="能力详情"
      width="680px"
    >
      <Descriptions :column="1" bordered size="small">
        <DescriptionsItem label="能力名称">
          {{ capabilityDetail?.title }}
        </DescriptionsItem>
        <DescriptionsItem label="工具名">
          <span class="mono">{{ capabilityDetail?.name }}</span>
          <Button type="link" size="small" aria-label="复制工具名" @click="handleCopyToolName">
            <CopyOutlined />
          </Button>
        </DescriptionsItem>
        <DescriptionsItem label="类别">
          <Tag
            v-if="capabilityDetail"
            :color="categoryMeta[capabilityDetail.category]?.color"
          >
            {{ categoryMeta[capabilityDetail.category]?.label }}
          </Tag>
        </DescriptionsItem>
        <DescriptionsItem label="读写">
          <Tag :color="capabilityDetail?.readOnly ? 'default' : 'warning'">
            {{ capabilityDetail?.readOnly ? '只读' : '写入' }}
          </Tag>
        </DescriptionsItem>
      </Descriptions>
      <div class="capability-desc-section">
        <div class="config-example-header">
          <span>能力说明</span>
        </div>
        <pre class="config-example-code">{{ capabilityDetail?.description }}</pre>
      </div>
      <template #footer>
        <Button type="primary" @click="capabilityDetailVisible = false">
          关闭
        </Button>
      </template>
    </ConsoleDialog>
  </div>
</template>

<style scoped>
  .mcp-settings-page {
  padding: 16px;
}

.mcp-card {
  max-width: 800px;
}

/* 能力表格列更多，单独放宽，避免说明列被挤成省略号 */
.mcp-capability-card {
  max-width: 1080px;
  margin-top: 16px;
}

.mono {
  font-family: 'Monaco', 'Consolas', monospace;
}

.capability-desc-section {
  margin-top: 16px;
}

.mcp-desc {
  margin-bottom: 16px;
}

.mcp-actions {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
}

.fingerprint {
  font-family: monospace;
  color: var(--ui-muted);
}

.secret-text {
  font-family: monospace;
  font-weight: bold;
  word-break: break-all;
}

.mcp-usage-section {
  margin-top: 8px;
}

.config-example-section {
  margin-top: 16px;
}

.config-example-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-weight: 500;
}

.config-example-code {
  background: #f5f5f5;
  border: 1px solid #d9d9d9;
  border-radius: 4px;
  padding: 12px;
  font-size: 13px;
  font-family: 'Monaco', 'Consolas', monospace;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 300px;
  overflow-y: auto;
}
</style>
