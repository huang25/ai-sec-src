import { computed, reactive, ref, watch } from 'vue'
import { teachingAgentApi, type TeachingTaskRecord, type TeachingTaskDetail, type TeachingTaskPage, type TeachingSummary } from '@/api/backend/api/teachingAgent'
import { createUuid } from '@/utils/uuid'

export interface TeachingFilters {
  query: string
  teacher: string
  status: string
  start: string
  end: string
  stage: string
  grade: string
  subject: string
}

export function useTeaching() {
  const tasks = ref<TeachingTaskRecord[]>([])
  const loading = ref(false)
  const detail = ref<TeachingTaskDetail | null>(null)
  const detailLoading = ref(false)
  const summary = ref<TeachingSummary>({ totalTasks: 0, doneTasks: 0, totalDuration: 0 })
  const filters = reactive<TeachingFilters>({
    query: '', teacher: '', status: '', start: '', end: '', stage: '', grade: '', subject: '',
  })
  const page = ref(1)
  const pageSize = ref(40)
  const total = ref(0)
  const resumeRequests = new Map<number, string>()

  async function loadTasks() {
    loading.value = true
    try {
      const res: TeachingTaskPage = await teachingAgentApi.list({
        page: page.value, pageSize: pageSize.value,
        query: filters.query || undefined,
        teacher: filters.teacher || undefined,
        status: filters.status as any || undefined,
        stage: filters.stage || undefined,
        grade: filters.grade || undefined,
        subject: filters.subject || undefined,
        start: filters.start || undefined,
        end: filters.end || undefined,
      })
      tasks.value = res.items
      total.value = res.total
    } finally {
      loading.value = false
    }
  }

  async function loadDetail(id: number) {
    detailLoading.value = true
    try {
      detail.value = await teachingAgentApi.detail(id)
    } finally {
      detailLoading.value = false
    }
  }

  async function loadSummary() {
    summary.value = await teachingAgentApi.summary()
  }

  async function submit(objectKey: string, fileName: string, meta: Parameters<typeof teachingAgentApi.submit>[2]) {
    const result = await teachingAgentApi.submit(objectKey, fileName, meta)
    await loadTasks()
    await loadSummary()
    return result
  }

  async function removeTask(id: number) {
    await teachingAgentApi.remove(id)
    await loadTasks()
    await loadSummary()
  }

  async function startTask(id: number) {
    const result = await teachingAgentApi.start(id)
    await loadTasks()
    return result
  }

  async function batchStartTask(ids: number[]) {
    const result = await teachingAgentApi.batchStart(ids)
    await loadTasks()
    return result
  }

  async function retryTask(id: number) {
    const result = await teachingAgentApi.retry(id)
    await loadTasks()
    return result
  }

  async function resumeTask(id: number) {
    const requestId = resumeRequests.get(id) ?? createUuid()
    resumeRequests.set(id, requestId)
    const result = await teachingAgentApi.resume(id, requestId)
    resumeRequests.delete(id)
    await loadTasks()
    return result
  }

  async function updateTask(id: number, data: Parameters<typeof teachingAgentApi.update>[1]) {
    await teachingAgentApi.update(id, data)
    await loadTasks()
  }

  const visibleTasks = computed(() => tasks.value)

  /**
   * 筛选条件变化：页码回到第 1 页后重新加载。
   * 注意 filters 是 reactive 对象，必须单独 watch 并开启 deep，
   * 否则按数组 watch 时深层属性变更不会触发。
   */
  watch(filters, () => {
    if (page.value !== 1) {
      page.value = 1 // 页码变化会由下面的 watch 触发加载
    }
    else {
      loadTasks()
    }
  }, { deep: true })
  watch([page, pageSize], () => loadTasks())

  return {
    tasks, visibleTasks, loading, detail, detailLoading, summary,
    filters, page, pageSize, total,
    loadTasks, loadDetail, loadSummary,
    submit, removeTask, startTask, batchStartTask, retryTask, resumeTask, updateTask,
  }
}
