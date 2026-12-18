<script lang="ts" setup>
import type { DocCategory, DocDocument } from '@/api/backend/api/docStudio'
import { computed, onActivated, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { docStudioApi } from '@/api/backend/api/docStudio'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import { Icon } from '@/components/basic/icon'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import {
  ACTIVE_STATUS,
  documentStageName,
  downloadDocument,
  formatTime,
  statusName,
  statusTone,
  templateVersionName,
} from './doc-studio-utils'
import '@/styles/doc-studio.less'

defineOptions({ name: 'DocStudioWorkbench' })

const router = useRouter()

const userStore = useUserStore()
const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
const canView = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:list'))
const canSubmit = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:submit'))

// ---------------------------------------------------------------------------
// 数据
// ---------------------------------------------------------------------------
/** 全量数据：用于分类计数、轮询判断与表格的前端过滤 */
const allDocuments = ref<DocDocument[]>([])
const categories = ref<DocCategory[]>([])
const loading = ref(false)
const loadError = ref('')
const search = ref('')
const category = ref('')
const status = ref('')

let disposed = false
let pollTimer: ReturnType<typeof setTimeout> | null = null

/** 各分类下的文档数量（按模板分类聚合；未分类文档不计入具体分类） */
const categoryCounts = computed(() => {
  const map: Record<string, number> = {}
  for (const item of allDocuments.value) {
    if (item.templateCategory) {
      map[item.templateCategory] = (map[item.templateCategory] ?? 0) + 1
    }
  }
  return map
})

/** 状态筛选项：值与 STATUS_TONE 的色系或「待处理」聚合口径对应 */
const statusOptions = [
  { value: 'attention', label: '待处理（待补充 / 失败）' },
  { value: 'running', label: '生成中' },
  { value: 'done', label: '已完成' },
  { value: 'needs', label: '待补充' },
  { value: 'failed', label: '生成失败' },
  { value: 'cancelled', label: '已取消' },
]

/** 前端筛选值映射的后端状态集合（与后端 ListDocDocumentsDto.status 同口径，用于 documents 过滤） */
const STATUS_QUERY: Record<string, string> = {
  attention: 'needs_input,failed,validation_failed,interrupted',
  running: 'queued,running,recovering',
  done: 'done',
  needs: 'needs_input',
  failed: 'interrupted,failed,validation_failed',
  cancelled: 'cancelled',
}

/** 表格数据：搜索 / 分类 / 状态全部在前端过滤（搜索口径与后端 d.name ILIKE 等价），不再发请求 */
const documents = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  const statuses = status.value ? (STATUS_QUERY[status.value] ?? '').split(',').filter(Boolean) : []
  return allDocuments.value.filter((item) => {
    if (keyword && !item.title.toLowerCase().includes(keyword)) {
      return false
    }
    if (category.value && item.templateCategory !== category.value) {
      return false
    }
    if (statuses.length && !statuses.includes(item.status)) {
      return false
    }
    return true
  })
})

/** 并发合并：请求进行中再触发时只记一次补拉，避免同一份数据重复请求 */
let loadInFlight = false
let loadPending = false

async function loadDocuments() {
  if (loadInFlight) {
    loadPending = true
    return
  }
  loadInFlight = true
  loading.value = true
  loadError.value = ''
  try {
    const all = await docStudioApi.listAllDocuments()
    if (disposed) {
      return
    }
    allDocuments.value = all
  }
  catch (error: any) {
    if (disposed) {
      return
    }
    allDocuments.value = []
    loadError.value = error?.message || '文档列表加载失败'
  }
  finally {
    loadInFlight = false
    if (!disposed) {
      loading.value = false
      if (loadPending) {
        loadPending = false
        void loadDocuments()
      }
      else {
        schedulePolling()
      }
    }
  }
}

async function loadCategories() {
  try {
    categories.value = await docStudioApi.categories()
  }
  catch {
    categories.value = []
  }
}

/** 有进行中的任务时静默刷新全量数据（分类 / 状态 / 搜索过滤在前端完成） */
function schedulePolling() {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
  if (disposed) {
    return
  }
  if (!allDocuments.value.some(item => ACTIVE_STATUS.includes(item.status))) {
    return
  }
  pollTimer = setTimeout(async () => {
    pollTimer = null
    await loadDocuments()
  }, 20000)
}

/** 新建文档：进入独立创建页 */
function start() {
  if (!canSubmit.value) {
    return
  }
  router.push('/agent-app/doc-studio/create')
}

/** 打开文档详情（独立路由页，可直达/分享） */
function openDetail(record: DocDocument) {
  router.push(`/agent-app/doc-studio/detail/${record.id}`)
}

async function refreshAll() {
  await Promise.all([loadDocuments(), loadCategories()])
}

/** keepAlive 缓存下从创建/详情页返回时刷新列表（首次进入不重复加载） */
let activatedOnce = false
onActivated(() => {
  if (!activatedOnce) {
    activatedOnce = true
    return
  }
  loadDocuments()
})

onMounted(() => {
  refreshAll()
})

onBeforeUnmount(() => {
  disposed = true
  if (pollTimer) {
    clearTimeout(pollTimer)
  }
})
</script>

<template>
  <div class="ds-scope doc-studio-page">
    <p v-if="!canView" class="ds-empty" role="status">
      暂无 AI 文档生成访问权限，请联系管理员授权。
    </p>

    <template v-else>
      <div class="ds-heading">
        <div class="ds-actions">
          <Button v-if="canSubmit" class="ds-btn primary" type="primary" @click="start()">
            <Icon class="icon" icon="ant-design:plus-outlined" />新建文档
          </Button>
        </div>
      </div>
      <p v-if="loadError" class="ds-alert" role="alert">{{ loadError }}</p>

      <section class="ds-hero">
        <div class="ds-hero-copy">
          <span class="ds-tag">AI 文档生成</span>
          <h2>你的内容，<br />以标准的样子呈现。</h2>
          <p>教案、报告、总结、项目方案……<br />一份模板，让每一次输出都井然有序。</p>
          <RouterLink to="/agent-app/doc-studio/templates" class="ds-btn">
            探索模板 <Icon class="icon" icon="ant-design:arrow-right-outlined" />
          </RouterLink>
        </div>
        <div class="ds-flow" aria-label="素材与模板组合为 Word 文档">
          <div class="ds-source">
            <span><Icon class="icon" icon="ant-design:file-outlined" />业务资料.pdf</span>
            <span><Icon class="icon" icon="ant-design:file-outlined" />参考数据.xlsx</span>
            <span><Icon class="icon" icon="ant-design:file-outlined" />工作记录.docx</span>
          </div>
          <span class="ds-flow-plus">＋</span>
          <div class="ds-mini-paper">
            <small>你的模板</small>
            <b>文档标题</b>
            <i /><i /><div /><i />
          </div>
          <Icon class="icon" icon="ant-design:arrow-right-outlined" />
          <div class="ds-output">
            <span>W</span><b>标准文档</b><small>内容完整 · 格式统一</small><em>.docx</em>
          </div>
        </div>
      </section>

      <!-- <div class="ds-metrics">
        <button type="button" @click="status = ''">
          <span>全部文档</span>
          <strong>{{ documents.length }}<small>份</small></strong>
        </button>
        <button type="button" @click="status = 'done'">
          <span><i class="ds-dot green" />已完成</span><strong>{{ counts.done }}</strong>
        </button>
        <button type="button" @click="status = 'running'">
          <span><i class="ds-dot blue" />生成中</span><strong>{{ counts.running }}</strong>
        </button>
        <button type="button" @click="status = 'attention'">
          <span><i class="ds-dot amber" />待补充 / 失败</span><strong>{{ counts.needs }}</strong>
        </button>
      </div> -->
      <div class="ds-toolbar" style="padding-top: 20px;">
        <!-- <h2>文档记录 <small>{{ visibleDocuments.length }}</small></h2> -->
        <div class="ds-actions">
          <ConsoleSearch v-model="search" placeholder="搜索文档" aria-label="搜索文档" />
          <ConsoleSelect
            v-model="status"
            :options="statusOptions"
            placeholder="全部状态"
            aria-label="按状态筛选文档"
            style="width: 150px"
            clearable
            empty-value=""
          />
        </div>
      </div>

      <div class="ds-categories">
        <button type="button" :class="{ active: !category }" @click="category = ''">
          全部分类<small>{{ documents.length }}</small>
        </button>
        <button
          v-for="item in categories"
          :key="item.name"
          type="button"
          :class="{ active: category === item.name }"
          @click="category = item.name"
        >{{ item.name }}<small>{{ categoryCounts[item.name] ?? 0 }}</small></button>
      </div>

      <a-spin :spinning="loading">
        <div v-if="documents.length" class="table-scroll">
          <table v-table-actions class="ay-table ds-document-table">
            <colgroup>
              <col style="width: 300px">
              <col style="width: 190px">
              <col style="width: 160px">
              <col v-if="isSuperAdmin" style="width: 110px">
              <col style="width: 180px">
              <col style="width: 130px">
            </colgroup>
            <thead>
              <tr>
                <th>文档名称</th>
                <th>使用模板</th>
                <th>状态</th>
                <th v-if="isSuperAdmin">创建人</th>
                <th>创建时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in documents" :key="record.id">
                <td>
                  <button class="ds-document-name" type="button" @click="openDetail(record)">
                    <span class="ds-word-icon">W</span>
                    <strong>{{ record.title }}</strong>
                  </button>
                  <small>{{ record.materials.length }} 份素材 · {{ record.templateCategory || '未分类' }}</small>
                </td>
                <td>
                  {{ record.templateName || '—' }}
                  <small class="ds-sub">{{ templateVersionName({ version: record.templateVersion }) }}</small>
                </td>
                <td>
                  <span class="ds-status" :class="statusTone(record)"><i />{{ statusName(record) }}</span>
                  <small v-if="statusTone(record) === 'running'" class="ds-sub">{{ documentStageName(record.stage) }}</small>
                </td>
                <td v-if="isSuperAdmin">{{ record.createdBy }}</td>
                <td>{{ formatTime(record.createdAt) }}</td>
                <td>
                  <div class="review-row-actions ds-actions">
                    <button class="ay-link ds-link" type="button" @click="openDetail(record)">详情</button>
                    <button v-if="record.status === 'done'" class="ay-link ds-link" type="button" @click="downloadDocument(record)">下载</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else-if="!loading" class="ds-empty">
          <Icon class="icon" icon="ant-design:file-outlined" />
          <h3>这里还没有文档</h3>
          <p style="padding-top:10px; padding-bottom: 10px">更换筛选条件，或选择一个模板开始生成。</p>
          <Button v-if="canSubmit" class="ds-btn primary" type="primary" @click="start()" >
            <Icon class="icon" icon="ant-design:plus-outlined" />新建文档
          </Button>
        </div>
      </a-spin>

      <p class="ds-footnote">
        <Icon class="icon" icon="ant-design:lock-outlined" />
        {{ isSuperAdmin ? '管理员视图 · 可查看全部文档' : '个人视图 · 仅展示本人生成的文档' }}
        <span>AI 生成内容为参考稿，请核对后使用</span>
      </p>
    </template>
  </div>
</template>
