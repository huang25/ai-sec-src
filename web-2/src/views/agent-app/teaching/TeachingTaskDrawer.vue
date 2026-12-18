<script setup lang="ts">
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import { computed, reactive, ref, watch } from 'vue'
import { Button, Select, Upload, message } from 'ant-design-vue'
import type { UploadFile } from 'ant-design-vue'
import type { TeachingRule } from '@/api/backend/api/teachingAgent'
import { UploadOutlined } from '@ant-design/icons-vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import { teachingAgentApi } from '@/api/backend/api/teachingAgent'
import { schoolStages, schoolSubjects } from './teaching-report'
import RuleDetailContent from './RuleDetailContent.vue'

const props = defineProps<{
  open: boolean
  teacher?: string
}>()
const emit = defineEmits(['close', 'submit'])

const rules = ref<TeachingRule[]>([])
const rows = ref<TeachUploadRow[]>([])
const error = ref('')
const submitting = ref(false)
/** 规则详情查看弹窗当前展示的规则 */
const viewingRule = ref<TeachingRule | null>(null)
/** 当前选中规则的完整对象（用于查看详情） */
const selectedRule = computed(() => rules.value.find(r => r.id === form.templateId) || null)

/** 上传行：antd UploadFile 扩展视频总时长（HH:MM:SS，读到前为空串） */
interface TeachUploadRow extends UploadFile {
  duration?: string
}

const form = reactive({
  course: '',
  teacher: props.teacher || '',
  teachingDate: '',
  stage: '',
  grade: '',
  subject: '',
  templateId: '',
})

const grades = computed(() => schoolStages[form.stage] || [])

watch(
  () => form.stage,
  () => {
    form.grade = ''
  },
)

watch(
  () => props.open,
  async (val) => {
    if (val) {
      try {
        rules.value = await teachingAgentApi.rules(true)
        if (rules.value.length && !form.templateId) {
          form.templateId = rules.value[0].id
        }
      }
      catch {
        // ignore
      }
    }
  },
)

function beforeUpload(file: File): boolean {
  // 单文件限制：已有一个文件时拒绝再选，避免误操作覆盖或堆叠
  if (rows.value.length) {
    message.warning('一次只能上传一个视频，请先移除已选文件')
    return false
  }
  const valid = /\.(mp4|mov|webm)$/i.test(file.name)
  if (!valid) {
    message.error('仅支持 MP4、MOV、WEBM 视频格式文件')
    return false
  }
  if (!file.size) {
    message.error('空文件无法上传')
    return false
  }
  const row: TeachUploadRow = {
    uid: `T-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name,
    size: file.size,
    originFileObj: file,
    duration: '',
  } as TeachUploadRow
  rows.value.push(row)
  // 异步读取总时长（不阻断选文件；读不到则提交时后端兜底探测）。
  // 取数组上的响应式引用再赋值，确保列表中「时长 xx」能实时刷新
  const reactiveRow = rows.value[rows.value.length - 1]
  readVideoDuration(file).then((duration) => {
    if (duration) {
      reactiveRow.duration = duration
    }
  })
  return false
}

/** 用 video 元素解码元数据读取总时长，返回 HH:MM:SS；失败/超时返回空串 */
function readVideoDuration(file: File): Promise<string> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (val: string) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      video.onloadedmetadata = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
      resolve(val)
    }
    timer = setTimeout(() => finish(''), 8000)
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () => {
      const dur = video.duration
      finish(Number.isFinite(dur) && dur > 0 ? durationToClock(dur) : '')
    }
    video.onerror = () => finish('')
    video.src = url
  })
}

/** 秒 → HH:MM:SS（与后端 duration 字段格式一致） */
function durationToClock(seconds: number): string {
  const s = Math.round(seconds)
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map(n => String(n).padStart(2, '0'))
    .join(':')
}

function removeFile(uid: string) {
  rows.value = rows.value.filter(r => r.uid !== uid)
}

/** 提交成功后清空全部表单，下次打开为干净状态 */
function resetForm() {
  form.course = ''
  form.teacher = props.teacher || ''
  form.teachingDate = ''
  form.stage = ''
  form.grade = ''
  form.subject = ''
  form.templateId = rules.value[0]?.id || ''
  error.value = ''
}

/**
 * window.confirm 为存量交互方式（原实现即如此），此处保持不变
 */
function close() {
  // eslint-disable-next-line no-alert
  if (!rows.value.length || window.confirm('关闭后将放弃尚未提交的资料和任务信息，确定关闭吗？')) {
    emit('close')
  }
}

async function submit() {
  error.value = ''
  if (!rows.value.length) {
    error.value = '请先添加视频。'
    return
  }
  if (!form.course.trim() || !form.teacher.trim() || !form.teachingDate) {
    error.value = '请填写课程名称、授课教师和教学日期。'
    return
  }
  if (!rules.value.some(rule => rule.id === form.templateId)) {
    error.value = '请选择有效规则；暂无可用规则时请联系管理员。'
    return
  }

  submitting.value = true
  try {
    const selectedRule = rules.value.find(r => r.id === form.templateId)
    // 单文件限制：列表中固定只有一个待提交文件
    const row = rows.value[0]
    const file = row.originFileObj as File

    // 第一步：上传音视频文件（与任务提交解耦，避免长链路超时）
    const media = await teachingAgentApi.uploadMedia(file, file.name)

    // 前端解码读不到时长时，调后端容器解析接口兜底探测
    if (!row.duration) {
      try {
        const probed = await teachingAgentApi.probeDuration(media.objectKey)
        if (probed?.duration) {
          row.duration = probed.duration
        }
      }
      catch {
        // 探测失败不阻断：保持待解析，后续可手动补录
      }
    }

    // 第二步：JSON 提交创建任务（统一进入待评测，由管理员启动）
    await teachingAgentApi.submit(media.objectKey, file.name, {
      idempotencyKey: `teach-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      course: form.course,
      teacher: form.teacher,
      subject: form.subject,
      stage: form.stage,
      grade: form.grade,
      teachingDate: form.teachingDate,
      templateId: form.templateId,
      ruleSnapshot: selectedRule ? JSON.parse(JSON.stringify(selectedRule)) : undefined,
      requiresReview: true,
      duration: row.duration || undefined,
    })

    message.success('任务已提交')
    rows.value = []
    resetForm()
    emit('submit')
    emit('close')
  }
  catch (e: any) {
    error.value = `${e?.message || '提交失败，请稍后重试'}`
  }
  finally {
    submitting.value = false
  }
}
</script>

<template>
  <ConsoleDialog drawer
    :open="open"
    title="新建AI课程评测"
    :width="560"
    :mask-closable="false"
    @close="close"
  >

    <section class="teach-form-section">
      <h3><span>01</span>上传教学资料</h3>
      <Upload.Dragger
        v-if="!rows.length"
        :before-upload="beforeUpload"
        :show-upload-list="false"
        :multiple="false"
        accept=".mp4,.webm,.mov"
      >
        <p class="ant-upload-drag-icon"><UploadOutlined /></p>
        <p class="ant-upload-text">将文件拖到这里，或点击选择文件</p>
        <p class="teach-upload-hint">一次仅支持上传一个视频文件</p>
      </Upload.Dragger>
      <div v-if="rows.length" class="teach-file-list">
        <div v-for="row in rows" :key="row.uid" class="teach-upload-file">
          <div class="teach-upload-file-head">
            <div>
              <strong>{{ row.name }}</strong>
              <small>{{ ((row.size || 0) / 1024 / 1024).toFixed(2) }} MB</small>
              <small v-if="row.duration">时长 {{ row.duration }}</small>
              <small v-else class="teach-duration-pending">时长待识别</small>
            </div>
            <Button type="link" size="small" danger @click="removeFile(row.uid)">
              移除
            </Button>
          </div>
        </div>
      </div>
    </section>

    <section class="teach-form-section">
      <h3><span>02</span>填写教学信息</h3>
      <div class="teach-fields">
        <div class="teach-field">
          <label>课程名称 <b>*</b></label>
          <ConsoleInput v-model:value="form.course" :maxlength="100" placeholder="例如：三角形的性质" />
        </div>
        <div class="teach-field">
          <label>授课教师 <b>*</b></label>
          <ConsoleInput v-model:value="form.teacher" :maxlength="50" placeholder="填写授课教师" />
        </div>
        <div class="teach-field">
          <label>教学日期 <b>*</b></label>
          <ConsoleDate v-model="form.teachingDate" placeholder="选择教学日期" />
        </div>
        <div class="teach-field">
          <label>学段</label>
          <Select :value="form.stage || undefined" placeholder="请选择学段" allow-clear @update:value="form.stage = String($event ?? '')">
            <Select.Option v-for="(_, stage) in schoolStages" :key="stage" :value="stage">{{ stage }}</Select.Option>
          </Select>
        </div>
        <div class="teach-field">
          <label>年级</label>
          <Select :value="form.grade || undefined" placeholder="请选择年级" :disabled="!form.stage" allow-clear @update:value="form.grade = String($event ?? '')">
            <Select.Option v-for="grade in grades" :key="grade" :value="grade">{{ grade }}</Select.Option>
          </Select>
        </div>
        <div class="teach-field">
          <label>学科</label>
          <Select :value="form.subject || undefined" placeholder="请选择学科（选填）" allow-clear @update:value="form.subject = String($event ?? '')">
            <Select.Option v-for="subject in form.stage === '其他' ? ['其他'] : schoolSubjects" :key="subject" :value="subject">{{ subject }}</Select.Option>
          </Select>
        </div>
      </div>
    </section>

    <section class="teach-form-section">
      <h3><span>03</span>选择规则</h3>
      <div class="teach-rule-picker">
        <Select v-model:value="form.templateId" style="width: 100%" placeholder="选择评测规则">
          <Select.Option v-for="rule in rules" :key="rule.id" :value="rule.id">
            {{ rule.name }}
          </Select.Option>
        </Select>
        <Button v-if="selectedRule" type="link" size="small" @click="viewingRule = selectedRule">
          查看
        </Button>
      </div>
    </section>

    <p v-if="error" class="teach-error" role="alert">
      {{ error }}
    </p>

    <template #footer>
      <div class="teach-drawer-footer">
        <span>{{ rows.length ? '已选择 1 个文件' : '还未选择文件' }}</span>
        <div>
          <Button @click="close">
            取消
          </Button>
          <Button type="primary" :loading="submitting" @click="submit">
            提交上传
          </Button>
        </div>
      </div>
    </template>

    <!-- 规则详情查看弹窗 -->
    <ConsoleDialog
      :open="!!viewingRule"
      :title="viewingRule?.name || '规则详情'"
      :width="600"
      :footer="null"
      :mask-closable="false"
      @cancel="viewingRule = null"
    >
      <RuleDetailContent v-if="viewingRule" :rule="viewingRule" />
    </ConsoleDialog>
  </ConsoleDialog>
</template>

<style scoped>
.teach-drawer-intro {
  color: var(--ui-muted);
  font-size: 13px;
  margin-bottom: 20px;
  line-height: 1.8;
}
.teach-form-section {
  margin-bottom: 28px;
}
.teach-form-section h3 {
  font-size: 16px;
  color: var(--ui-text);
  margin-bottom: 16px;
}
.teach-form-section h3 span {
  display: inline-block;
  width: 24px;
  height: 24px;
  line-height: 24px;
  text-align: center;
  border-radius: 50%;
  background: #eef2ff;
  color: var(--ui-accent);
  font-size: 12px;
  margin-right: 8px;
}
.teach-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.teach-field {
  display: grid;
  gap: 6px;
}
.teach-field label {
  font-size: 13px;
  color: var(--ui-secondary);
}
.teach-field label b {
  color: var(--ui-danger);
}
.teach-file-list {
  margin-top: 12px;
}
.teach-upload-file {
  border: 1px solid #e1e7f0;
  border-radius: 8px;
  padding: 12px 16px;
  margin-bottom: 8px;
}
.teach-upload-file-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.teach-upload-file-head small {
  color: var(--ui-placeholder);
  font-size: 12px;
  margin-left: 8px;
}
.teach-duration-pending {
  color: var(--ui-warning);
}
.teach-upload-hint {
  font-size: 12px;
  color: var(--ui-placeholder);
  margin: 0;
}
.teach-error {
  color: var(--ui-danger);
  font-size: 13px;
  margin-top: 12px;
}
.teach-rule-picker {
  display: flex;
  align-items: center;
  gap: 8px;
}
.teach-drawer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.teach-drawer-footer > div {
  display: flex;
  gap: 12px;
}
</style>
