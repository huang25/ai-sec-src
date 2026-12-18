<script lang="ts" setup>
import type { DocCategory, DocTemplate } from '@/api/backend/api/docStudio'
import { SettingOutlined, UploadOutlined } from '@ant-design/icons-vue'
import { Button, Empty, message, Modal, Spin } from 'ant-design-vue'
import dayjs from 'dayjs'
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { docStudioApi } from '@/api/backend/api/docStudio'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import { hasPermission } from '@/permission'
import { useUserStore } from '@/store/modules/user'
import TeachingEvaluationLoading from '@/views/agent-app/teaching/TeachingEvaluationLoading.vue'
import { canUseTemplate, compilePhase, compileStatusName, compileStatusTone, editableTemplateFields, isCompileActive, validationMessages } from '../doc-studio-state'
import CategoryManageDialog from './CategoryManageDialog.vue'
import DocTemplateMenu from './DocTemplateMenu.vue'
import TemplateUploadDialog from './TemplateUploadDialog.vue'
// [隐藏编制模板功能] 编制弹框暂时注释（改为点击后直接提交编制请求，2026-11-23）
// import TemplateCompileDialog from './TemplateCompileDialog.vue'
import '@/styles/doc-studio.less'

defineOptions({ name: 'DocTemplateCenter' })

const router = useRouter()
function formatTemplateDate(value: string) {
  const date = dayjs(value)
  return date.isValid() ? date.format('YYYY-MM-DD HH:mm:ss') : '—'
}

const userStore = useUserStore()
const isSuperAdmin = computed(() => userStore.userInfo.roles?.some(role => role.value === 'admin') ?? false)
/** 可上传模板 / 管理分类：需要 submit 权限 */
const isAdmin = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:submit'))
const canView = computed(() => isSuperAdmin.value || hasPermission('agent-app:doc-studio:list'))
const currentUserId = computed(() => Number(userStore.userInfo?.id) || 0)

/**
 * 单张模板的可写权限：只有上传者本人或管理员能编辑/启停/删除。
 */
function canWrite(record: DocTemplate) {
  return isSuperAdmin.value || (isAdmin.value && record.createdBy === currentUserId.value)
}

const templates = ref<DocTemplate[]>([])
const categories = ref<DocCategory[]>([])
const loading = ref(false)
const loadError = ref('')
const search = ref('')
const category = ref('')
/** 启停状态筛选：空串表示全部 */
const status = ref('')
let disposed = false
let requestSeq = 0

/** 分类下模板总数（用于「全部分类」数量） */
const totalCount = computed(() => categories.value.reduce((sum, item) => sum + (item.templateCount ?? 0), 0))

/** 展示用列表 */
const visibleTemplates = computed(() => templates.value)

/** 搜索防抖定时器 */
let searchTimer: ReturnType<typeof setTimeout> | null = null

async function loadCategories() {
  try {
    categories.value = await docStudioApi.categories()
  }
  catch (error: any) {
    if (!disposed) {
      loadError.value = error?.message || '分类加载失败'
    }
  }
}

async function loadTemplates() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  const params = {
    query: search.value.trim() || undefined,
    category: category.value || undefined,
    status: status.value || undefined,
  }
  try {
    let items: DocTemplate[]
    try {
      items = await docStudioApi.listAllTemplates(params)
    }
    catch {
      await new Promise(resolve => setTimeout(resolve, 1000))
      if (disposed || seq !== requestSeq) {
        return
      }
      items = await docStudioApi.listAllTemplates(params)
    }
    if (disposed || seq !== requestSeq) {
      return
    }
    templates.value = items
  }
  catch (error: any) {
    if (disposed || seq !== requestSeq) {
      return
    }
    templates.value = []
    loadError.value = error?.message || '模板加载失败'
  }
  finally {
    if (!disposed && seq === requestSeq) {
      loading.value = false
    }
  }
}

/** 搜索关键字变化：防抖 */
watch(search, () => {
  if (searchTimer) {
    clearTimeout(searchTimer)
  }
  searchTimer = setTimeout(() => {
    searchTimer = null
    loadTemplates()
  }, 300)
})

/** 分类切换 */
watch(category, () => {
  loadTemplates()
})

/** 启停状态切换 */
watch(status, () => {
  loadTemplates()
})

async function refresh() {
  await Promise.all([loadCategories(), loadTemplates()])
}

const templateDialogOpen = ref(false)
const categoryDialogOpen = ref(false)
// [隐藏编制模板功能] 编制弹窗状态暂时注释（改为直接提交编制，2026-11-23；需要恢复弹窗时取消注释并还原 openCompile）
// const compileDialogOpen = ref(false)
// const compilingTemplate = ref<DocTemplate | null>(null)

// [直接编制] 点击编制入口后不再弹框，直接提交编制请求并自动验收；
// 提交前先取模板详情，把现有字段策略（必填/可留白/人工填写）原样作为 overrides 传给接口，
// 避免直接提交时策略被重置；进度由列表的编制状态自动刷新展示。
const compileSubmitting = ref(false)
async function openCompile(record: DocTemplate) {
  if (!canWrite(record) || compileSubmitting.value) {
    return
  }
  // 批次仍在排队/执行：只刷新列表查看进度，不重复提交。
  if (isCompileActive(compilePhase(record))) {
    await loadTemplates()
    return
  }
  compileSubmitting.value = true
  try {
    const detail = await docStudioApi.template(record.id)
    await docStudioApi.submitTemplateCompile(record.id, {
      overrides: editableTemplateFields(detail).map(({ key, label, policy, hint }) => ({ key, label, policy, hint })),
    })
    message.info(`已提交「${record.name}」自动编制，等待编制引擎执行，状态将自动刷新`)
    await loadTemplates()
  }
  catch (e: any) {
    message.error(`编制提交未完成：${e?.message || '未知错误'}。模板已保留，可重试，不会重复登记。`)
    // 提交失败时重新读取服务端状态，不本地推断编制结果。
    await loadTemplates()
  }
  finally {
    compileSubmitting.value = false
  }
}

/** 编制中的批次：区分“排队等待引擎”和“引擎执行中”，不再统一显示“工作流编制中”。 */
function compileActionName(record: DocTemplate) {
  if (record.compileStatus === 'compiling') {
    return compilePhase(record) === 'running' ? '编制中' : ''
  }
  return record.compileStatus === 'ready'
    ? ''
    : record.compileStatus === 'failed' ? '重新编制' : '编制模板'
}

/**
 * 列表里仍有编制批次时按固定间隔刷新状态；离开页面立即停止。
 * 这里只读取服务端状态，不代表本页发起或推进编制。
 */
const hasCompilingTemplate = computed(() => templates.value.some(item => item.compileStatus === 'compiling'))
let compileTimer: ReturnType<typeof setTimeout> | null = null
function scheduleCompileRefresh() {
  if (compileTimer || disposed) {
    return
  }
  compileTimer = setTimeout(async () => {
    compileTimer = null
    if (disposed || !hasCompilingTemplate.value) {
      return
    }
    await loadTemplates()
    scheduleCompileRefresh()
  }, 10000)
}
watch(hasCompilingTemplate, (active) => {
  if (active) {
    scheduleCompileRefresh()
  }
})
/** 正在编辑的模板；null 表示新增 */
const editingTemplate = ref<DocTemplate | null>(null)

function openTemplateModal(record?: DocTemplate) {
  if (!isAdmin.value) {
    return
  }
  editingTemplate.value = record ?? null
  templateDialogOpen.value = true
}

function openCategories() {
  if (!isAdmin.value) {
    return
  }
  categoryDialogOpen.value = true
}

/** 分类被新增/重命名/删除/排序后刷新数据 */
async function onCategoriesChanged() {
  await refresh()
  if (category.value && !categories.value.some(item => item.name === category.value)) {
    category.value = ''
  }
}

function preview(record: DocTemplate) {
  router.push(`/agent-app/doc-studio/templates/preview/${record.id}`)
}

async function toggleEnabled(record: DocTemplate) {
  try {
    await docStudioApi.updateTemplate(record.id, {
      status: record.status === 'enabled' ? 'disabled' : 'enabled',
    })
    message.success(record.status === 'enabled' ? '模板已停用' : '模板已启用')
    await loadTemplates()
  }
  catch (error: any) {
    message.error(error?.message || '操作失败')
  }
}

function removeTemplate(record: DocTemplate) {
  Modal.confirm({
    title: '删除模板',
    content: `确定删除「${record.name}」吗？若已有文档引用该模板，将改为停用而不删除。`,
    okText: '确认删除',
    okType: 'danger',
    cancelText: '取消',
    onOk: async () => {
      try {
        const result = await docStudioApi.deleteTemplate(record.id)
        message[result.disabled ? 'warning' : 'success'](result.message || '模板已删除')
        await refresh()
      }
      catch (error: any) {
        message.error(error?.message || '删除失败')
      }
    },
  })
}

/** 使用模板：跳到独立创建页，并预选当前模板 */
function useTemplate(record: DocTemplate) {
  // [隐藏编制模板功能] 编制通过校验暂时注释（7a5eb63 提交状态）
  if (!isAdmin.value || !canUseTemplate(record)) {
    message.warning('请选择已启用且编制通过的模板版本')
    return
  }
  router.push({
    path: '/agent-app/doc-studio/create',
    query: { templateId: record.id },
  })
}

/** 下载模板原件 */
async function downloadTemplate(record: DocTemplate) {
  try {
    const result = await docStudioApi.templateDownload(record.id)
    const anchor = document.createElement('a')
    anchor.href = result.url
    anchor.download = result.fileName
    anchor.target = '_blank'
    anchor.click()
  }
  catch (error: any) {
    message.error(error?.message || '模板下载失败')
  }
}

/** 卡片「更多」菜单动作分发 */
function onTemplateAction(record: DocTemplate, key: string) {
  switch (key) {
    case 'preview':
      preview(record)
      break
    case 'use':
      useTemplate(record)
      break
    case 'download':
      downloadTemplate(record)
      break
    // [隐藏编制模板功能] compile 动作入口暂时注释（7a5eb63 提交状态）
    case 'compile':
      openCompile(record)
      break
    case 'edit':
      openTemplateModal(record)
      break
    case 'toggle':
      toggleEnabled(record)
      break
    case 'delete':
      removeTemplate(record)
      break
  }
}

onMounted(() => {
  refresh()
})

/**
 * keep-alive 页面从预览页等路由返回时不会重新走 onMounted，
 * 这里在重新激活时刷新列表，保证编制状态（如「编制中」）与最新数据一致；
 * 首次挂载的激活紧跟 onMounted，已刷新过，跳过避免重复请求。
 */
let firstActivated = false
onActivated(() => {
  if (!firstActivated) {
    firstActivated = true
    return
  }
  refresh()
})

onBeforeUnmount(() => {
  disposed = true
  requestSeq++
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
  if (compileTimer) {
    clearTimeout(compileTimer)
    compileTimer = null
  }
})
</script>

<template>
  <div class="ds-scope doc-templates-page">
    <p v-if="!canView" class="ds-empty" role="status">
      暂无模板中心访问权限，请联系管理员授权。
    </p>

    <template v-else>
      <div class="tpl-hero">
        <div class="tpl-hero-copy">
          <div v-if="isAdmin" class="tpl-hero-actions">
            <Button type="primary" @click="openTemplateModal()">
              <template #icon>
                <UploadOutlined />
              </template>
              上传模板
            </Button>
            <Button @click="openCategories">
              <template #icon>
                <SettingOutlined />
              </template>
              分类管理
            </Button>
          </div>
        </div>
      </div>

      <p v-if="loadError" class="ds-alert" role="alert">
        {{ loadError }}
      </p>

      <div class="ds-toolbar">
        <!-- <h2>全部模板 <small>{{ visibleTemplates.length }}</small></h2> -->
        <div class="ds-actions">
          <div class="ds-search-field">
            <ConsoleSearch v-model="search" placeholder="搜索模板名称" aria-label="搜索模板名称" />
          </div>
          <ConsoleSelect
            v-model="status"
            class="ds-status-filter"
            :options="[
              { label: '已启用', value: 'enabled' },
              { label: '已停用', value: 'disabled' },
            ]"
            clearable
            aria-label="按启用状态筛选模板"
            empty-value=""
            style="width: 150px"
            placeholder="全部状态"
          />
        </div>
      </div>
      <div class="ds-categories">
        <button type="button" :class="{ active: !category }" @click="category = ''">
          全部分类 <small>{{ totalCount }}</small>
        </button>
        <button
          v-for="item in categories"
          :key="item.name"
          type="button"
          :class="{ active: category === item.name }"
          @click="category = item.name"
        >
          <span class="ds-category-name" :title="item.name">{{ item.name }}</span>
          <small>{{ item.templateCount ?? 0 }}</small>
        </button>
      </div>

      <Spin :spinning="loading">
        <div class="ds-template-grid">
          <article v-for="(record, index) in visibleTemplates" :key="record.id" class="ds-template-card">
            <div class="ds-template-media">
              <button class="ds-cover-link" type="button" :aria-label="`预览模板：${record.name}`" @click="preview(record)">
                <div class="ds-cover" :class="`tone-${index % 3}`">
                  <span class="ds-cover-label">{{ record.category }}</span>
                  <div class="ds-cover-paper">
                    <small>STANDARD DOCUMENT</small>
                    <b>{{ record.name }}</b>
                    <i /><i /><div /><i /><i />
                  </div>
                  <span class="ds-format"><span>v{{ record.version || 1 }}</span> · DOCX</span>
                </div>
              </button>
              <span v-if="record.compileStatus !== 'compiling'" class="ds-status-overlay" :data-status="record.status">
                {{ record.status === 'enabled' ? '已启用' : '已停用' }}
              </span>
            </div>
            <div class="ds-template-info">
              <button class="ds-template-title" type="button" :title="record.name" @click="preview(record)">
                {{ record.name }}
              </button>
              <div class="ds-template-meta" :title="record.description || '上传素材，按此模板生成规范文档。'">
                <span>{{ record.description }}</span>
              </div>
              <div class="ds-template-compile-summary">
                <span
                  class="ds-status"
                  :class="[compileStatusTone(record.compileStatus), { 'is-compiling': record.compileStatus === 'compiling' }]"
                  :role="record.compileStatus === 'compiling' ? 'status' : undefined"
                >
                  <TeachingEvaluationLoading v-if="record.compileStatus === 'compiling'" :size="15" />
                  {{ compileStatusName(record.compileStatus) }}
                </span>
                <span
                  v-if="record.compileStatus === 'failed'"
                  class="ds-compile-warning"
                  :title="validationMessages(record.compileReport)[0] || '编制未通过，原模板已保留，请查看问题后重试。'"
                >
                  {{ validationMessages(record.compileReport)[0] || '编制未通过，原模板已保留，请查看问题后重试。' }}
                </span>
              </div>
              <div class="ds-template-footer">
                <time class="ds-template-date" :datetime="record.createdAt">{{ formatTemplateDate(record.createdAt) }}</time>
                <div class="ds-template-actions">
                  <Button v-if="canWrite(record)" class="ds-link" type="link" :disabled="record.compileStatus === 'compiling'" @click="openCompile(record)">
                    {{ compileActionName(record) }}
                  </Button>
                  <DocTemplateMenu
                    :usable="isAdmin && canUseTemplate(record)"
                    :enabled="record.status === 'enabled'"
                    :compiling="record.compileStatus === 'compiling'"
                    :editable="canWrite(record)"
                    @action="onTemplateAction(record, $event)"
                  />
                </div>
              </div>
            </div>
          </article>

          <Empty
            v-if="!visibleTemplates.length && !loading"
            class="tpl-empty"
            :description="search || category ? '没有找到模板，请更换筛选条件' : '暂无模板，上传 Word 模板并通过 PI runtime 的自动编制工作流后即可使用'"
          >
            <Button v-if="isAdmin" type="primary" @click="openTemplateModal()">
              <template #icon>
                <UploadOutlined />
              </template>
              上传模板
            </Button>
          </Empty>
        </div>
      </Spin>
    </template>

    <!-- 模板弹框：上传 / 编辑 -->
    <TemplateUploadDialog
      :open="templateDialogOpen"
      :categories="categories"
      :template="editingTemplate"
      @close="templateDialogOpen = false"
      @saved="refresh"
    />

    <!-- [隐藏编制模板功能] 编制弹框暂时注释（2026-11-23，改为点击编制入口直接提交编制请求；需要恢复时取消注释）
    <TemplateCompileDialog
      :open="compileDialogOpen"
      :template-id="compilingTemplate?.id ?? null"
      :editable="!!compilingTemplate && canWrite(compilingTemplate)"
      @close="compileDialogOpen = false"
      @changed="refresh"
    />
    -->

    <!-- 分类管理弹框 -->
    <CategoryManageDialog
      :open="categoryDialogOpen"
      :categories="categories"
      @close="categoryDialogOpen = false"
      @changed="onCategoriesChanged"
    />
  </div>
</template>

<style scoped>
.tpl-hero {
  margin: 0 0 24px;
}
.ds-search-field {
  width: 320px;
  max-width: 100%;
  flex: 0 0 320px;
}
.ds-status-filter {
  flex: none;
}
.ds-search-field :deep(.semi-input-wrapper) {
  width: 100%;
}
@container (max-width: 640px) {
  .ds-search-field {
    width: 100%;
    flex-basis: 100%;
  }
}
.tpl-hero-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.tpl-hero-actions .ant-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: var(--ui-control-height);
  padding: 5px 12px;
  border-radius: var(--ui-control-radius);
  font-size: 13px;
  font-weight: 500;
  box-shadow: none;
}
.tpl-empty {
  grid-column: 1 / -1;
  padding: 48px 0;
}
</style>
