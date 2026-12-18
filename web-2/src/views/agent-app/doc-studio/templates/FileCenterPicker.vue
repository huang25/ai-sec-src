<script lang="ts" setup>
import type { SFileInfo } from '@/api/backend/api/typings'
import { Button, Empty, Input, message, Spin } from 'ant-design-vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { netDiskManageDownload, netDiskManageRecent } from '@/api/backend/api/netDiskManage'

defineOptions({ name: 'FileCenterPicker' })

const props = defineProps<{
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'pick', file: File): void
}>()

const keyword = ref('')
const rows = ref<SFileInfo[]>([])
const loading = ref(false)
const pickingId = ref('')
const error = ref('')
let disposed = false
let timer: ReturnType<typeof setTimeout> | null = null

function formatSize(value: string) {
  const size = Number(value) || 0
  return size < 1024 * 1024
    ? `${(size / 1024).toFixed(1)} KB`
    : `${(size / 1024 / 1024).toFixed(1)} MB`
}

/** 默认取最近上传的 5 个 .docx；搜索时按关键字取最近 20 个（后端已过滤类型/后缀，不限制大小） */
const DEFAULT_LIMIT = 5
const SEARCH_LIMIT = 20

async function load() {
  loading.value = true
  error.value = ''
  try {
    const key = keyword.value.trim()
    const data = await netDiskManageRecent({ key: key || undefined, limit: key ? SEARCH_LIMIT : DEFAULT_LIMIT })
    if (disposed) {
      return
    }
    rows.value = data.list ?? []
  }
  catch (e: any) {
    if (!disposed) {
      rows.value = []
      error.value = e?.message || '文件中心加载失败'
    }
  }
  finally {
    if (!disposed) {
      loading.value = false
    }
  }
}

watch(keyword, () => {
  if (timer) {
    clearTimeout(timer)
  }
  timer = setTimeout(() => {
    timer = null
    load()
  }, 300)
})

/** 选中文件：下载为 File 后交回父组件，走与本地上传相同的解析链路 */
async function pick(item: SFileInfo) {
  if (props.disabled || pickingId.value) {
    return
  }
  pickingId.value = item.id
  error.value = ''
  try {
    const url = await netDiskManageDownload({ path: item.belongTo || '', name: item.name, preview: true })
    const response = await fetch(url, { credentials: 'include' })
    if (!response.ok) {
      throw new Error(`文件下载失败（${response.status}）`)
    }
    const blob = await response.blob()
    emit('pick', new File([blob], item.name, {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }))
    message.success(`已选择「${item.name}」`)
  }
  catch (e: any) {
    error.value = e?.message || '读取文件中心文件失败'
  }
  finally {
    pickingId.value = ''
  }
}

load()

onBeforeUnmount(() => {
  disposed = true
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
})
</script>

<template>
  <div class="fc-picker">
    <Input v-model:value="keyword" size="small" allow-clear placeholder="搜索文件名" :disabled="disabled" />
    <!-- <p class="fc-hint">
      支持 .docx，最大 30 MB
    </p> -->
    <Spin :spinning="loading" size="small">
      <ul v-if="rows.length" class="fc-list">
        <li v-for="item in rows" :key="item.id" class="fc-row">
          <span class="fc-file-name" :title="item.name">{{ item.name }}</span>
          <small class="fc-file-size">{{ formatSize(item.fsize) }}</small>
          <Button
            type="link"
            size="small"
            :disabled="disabled"
            :loading="pickingId === item.id"
            @click="pick(item)"
          >
            选择
          </Button>
        </li>
      </ul>
      <Empty v-else-if="!loading" :image="null" :description="keyword ? '没有匹配的 .docx 文件' : '最近没有上传 .docx 文件'" class="fc-empty" />
      <div v-else class="fc-placeholder" />
    </Spin>
    <p v-if="error" class="fc-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>

<style scoped>
.fc-picker {
  height: var(--dt-source-height, 180px);
  display: flex;
  flex-direction: column;
}
.fc-picker > :deep(.ant-input-affix-wrapper),
.fc-picker > :deep(.ant-input) {
  flex: none;
}
.fc-hint {
  flex: none;
  font-size: 12px;
  color: var(--ui-placeholder);
  margin: 6px 0 0;
}
.fc-picker :deep(.ant-spin-nested-loading),
.fc-picker :deep(.ant-spin-container) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.fc-list {
  flex: 1;
  min-height: 0;
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid #e1e7f0;
  border-radius: 6px;
}
.fc-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid #f0f2f5;
}
.fc-row:last-child {
  border-bottom: 0;
}
.fc-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ui-text);
}
.fc-file-size {
  flex: none;
  font-size: 11px;
  color: var(--ui-placeholder);
}
.fc-empty,
.fc-placeholder {
  flex: 1;
  min-height: 0;
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.fc-error {
  flex: none;
  color: var(--ui-danger);
  font-size: 12px;
  margin: 6px 0 0;
}
</style>
