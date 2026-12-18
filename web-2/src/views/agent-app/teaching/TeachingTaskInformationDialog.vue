<script setup lang="ts">
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import type { TaskLike } from './teaching-utils'
import { teachingAgentApi, type TeachingRule } from '@/api/backend/api/teachingAgent'
import { Button, Select } from 'ant-design-vue'
import { computed, reactive, ref, watch } from 'vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import { schoolStages, schoolSubjects } from './teaching-report'
import { durationPending, taskInformation } from './teaching-utils'
import RuleDetailContent from './RuleDetailContent.vue'

const props = defineProps<{
  open: boolean
  task: TaskLike
  error?: string
}>()
const emit = defineEmits(['close', 'save'])

const form = reactive(taskInformation(props.task))

/** 已发布规则（编辑任务时可选择） */
const rules = ref<TeachingRule[]>([])
const rulesLoading = ref(false)
/** 当前选中的规则 ID（回显 task.templateId） */
const templateId = ref<string | undefined>(props.task.templateId || undefined)
/** 是否处于可变更规则状态：待评测 或 失败 */
const canChangeRule = computed(() => {
  const status = props.task.status
  const awaiting = !!props.task.awaitingReview
  return awaiting || status === 'failed'
})
/** 查看规则详情视图开关 */
const viewingRule = ref<TeachingRule | null>(null)

/** 将已选学段/年级/学科以外的自定义值补充进选项，避免回显值不在列表里 */
const stageOptions = computed(() => [
  ...new Set([...Object.keys(schoolStages), form.stage].filter(Boolean)),
])
const gradeOptions = computed(() => [
  ...new Set([
    ...(schoolStages[form.stage] || []),
    ...(form.stage === props.task.stage && props.task.grade ? [props.task.grade] : []),
  ]),
])
const subjectOptions = computed(() => [
  ...new Set([...schoolSubjects, props.task.subject].filter(Boolean)),
])

/** 仅当后端 duration 仍为「待解析」时，才展示补录时长输入框 */
const canEditDuration = computed(() => durationPending(props.task))
const durationValid = computed(() => /^\d{1,3}:[0-5]\d:[0-5]\d$/.test(form.duration || ''))

/** 保存按钮禁用：仅在可补录且填了非法值时（未填不阻断其他字段保存） */
const saveDisabled = computed(() => canEditDuration.value && !!form.duration && !durationValid.value)

/** 加载已发布规则（打开弹窗时）；同时尝试回显当前规则 */
async function loadRules() {
  rulesLoading.value = true
  try {
    rules.value = await teachingAgentApi.rules(true)
    // 当前绑定规则若仍已发布，则回显选中；否则置空（该规则已下架/删除），
    // 由用户自行选择已发布规则；不强制更换时仍沿用原快照保存基本信息
    const current = props.task.templateId
    templateId.value = current && rules.value.some(r => r.id === current)
      ? current
      : undefined
  } catch (e) {
    rules.value = []
  } finally {
    rulesLoading.value = false
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      syncFromTask()
      void loadRules()
    }
  },
)

/**
 * 回显：从 task 重建表单（task 字段即权威值，不做任何清空）。
 * duration 特殊处理：「待解析」回显为空串，避免提示文案占满输入框导致校验失败
 */
function syncFromTask() {
  Object.assign(form, taskInformation(props.task))
  if (canEditDuration.value) {
    form.duration = ''
  }
}
watch(() => props.task, () => syncFromTask())

/**
 * 用户手动切换学段时清空年级：与 task 学段不一致即视为用户交互，
 *  回显（同步到 task 自身学段）不会触发清空
 */
watch(
  () => form.stage,
  (val, old) => {
    if (val === old || val === props.task.stage) {
      return
    }
    form.grade = ''
  },
)

/** 当前选中规则的完整对象（用于查看详情） */
const selectedRule = computed<TeachingRule | undefined>(() =>
  rules.value.find(r => r.id === templateId.value),
)

function save() {
  if (saveDisabled.value) {
    return
  }
  // 可变更状态才提交 template_id（选中新规则时）；未选/沿用原快照时不传，后端保持原规则
  const payload: Record<string, string> = { ...form }
  if (canChangeRule.value && templateId.value) {
    payload.template_id = templateId.value
  }
  emit('save', payload)
}
</script>

<template>
  <ConsoleDialog
    :open="open"
    title="编辑任务信息"
    :width="560"
    :footer="null"
    :mask-closable="false"
    @cancel="emit('close')"
  >
    <!-- 规则详情查看视图 -->
    <div v-if="viewingRule" class="teach-modal-rule-view">
      <Button type="link" size="small" @click="viewingRule = null">← 返回编辑</Button>
      <RuleDetailContent :rule="viewingRule" />
    </div>

    <template v-else>
      <div class="teach-modal-task">
        <strong>{{ task.title || task.course }}</strong>
        <small>{{ task.id }}</small>
      </div>
      <div class="teach-fields">
        <div class="teach-field">
          <label>任务名称 <b>*</b></label>
          <ConsoleInput v-model:value="form.title" :maxlength="100" placeholder="任务名称" />
        </div>
        <div class="teach-field">
          <label>课程名称 <b>*</b></label>
          <ConsoleInput v-model:value="form.course" :maxlength="100" placeholder="课程名称" />
        </div>
        <div class="teach-field">
          <label>授课教师 <b>*</b></label>
          <ConsoleInput v-model:value="form.teacher" :maxlength="50" placeholder="授课教师" />
        </div>
        <div class="teach-field">
          <label>教学日期 <b>*</b></label>
          <ConsoleDate v-model="form.teachingDate" placeholder="选择教学日期" />
        </div>
        <div class="teach-field">
          <label>学段</label>
          <Select v-model:value="form.stage" placeholder="未填写" allow-clear style="width: 100%">
            <Select.Option v-for="s in stageOptions" :key="s" :value="s">
              {{ s }}
            </Select.Option>
          </Select>
        </div>
        <div class="teach-field">
          <label>年级</label>
          <Select
            v-model:value="form.grade"
            :disabled="!form.stage"
            placeholder="请先选择学段"
            allow-clear
            style="width: 100%"
          >
            <Select.Option v-for="g in gradeOptions" :key="g" :value="g">
              {{ g }}
            </Select.Option>
          </Select>
        </div>
        <div class="teach-field">
          <label>学科</label>
          <Select v-model:value="form.subject" placeholder="未填写" allow-clear style="width: 100%">
            <Select.Option v-for="s in subjectOptions" :key="s" :value="s">
              {{ s }}
            </Select.Option>
          </Select>
        </div>
        <div v-if="canEditDuration" class="teach-field">
          <label>视频时长（待补录）</label>
          <ConsoleInput
            v-model:value="form.duration"
            placeholder="00:00:00"
            :status="form.duration && !durationValid ? 'error' : undefined"
          />
          <small v-if="form.duration && !durationValid" class="teach-duration-tip">格式为时:分:秒，如 00:12:30</small>
          <small v-else class="teach-duration-tip">自动识别失败时可手动填写，仅可补录一次</small>
        </div>
      </div>

      <!-- 评测规则：仅待评测/失败状态可变更；其他状态只读展示 -->
      <div class="teach-field teach-field-rule">
        <label>评测规则</label>
        <div class="teach-rule-picker">
          <Select
            v-model:value="templateId"
            :disabled="!canChangeRule"
            :loading="rulesLoading"
            placeholder="选择评测规则"
            style="width: 100%"
          >
            <Select.Option v-for="r in rules" :key="r.id" :value="r.id">
              {{ r.name }}
            </Select.Option>
          </Select>
          <Button
            v-if="selectedRule"
            type="link"
            size="small"
            @click="viewingRule = selectedRule"
          >
            查看
          </Button>
        </div>
        <small v-if="!canChangeRule" class="teach-duration-tip">评测中/已完成任务沿用既定规则</small>
        <small v-else-if="canChangeRule" class="teach-duration-tip">待评测/失败任务可更换评测规则，保存后沿用新规则</small>
      </div>

      <p v-if="error" class="teach-error" role="alert">{{ error }}</p>
      <div class="teach-modal-footer">
        <Button @click="emit('close')">
          取消
        </Button>
        <Button type="primary" :disabled="saveDisabled" @click="save">
          保存
        </Button>
      </div>
    </template>
  </ConsoleDialog>
</template>

<style scoped>
.teach-modal-task {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
  padding: 12px 16px;
  background: #f7f9fc;
  border-radius: 8px;
}
.teach-modal-task strong {
  font-size: 16px;
  color: var(--ui-text);
}
.teach-modal-task small {
  font-size: 12px;
  color: var(--ui-muted);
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
.teach-field-rule {
  grid-column: 1 / -1;
  margin-top: 4px;
}
.teach-rule-picker {
  display: flex;
  align-items: center;
  gap: 8px;
}
.teach-duration-tip {
  font-size: 12px;
  color: var(--ui-muted);
}
.teach-muted {
  font-size: 12px;
  color: var(--ui-muted);
  margin-top: 16px;
}
.teach-error {
  color: var(--ui-danger);
  font-size: 13px;
  margin-top: 8px;
}
.teach-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 24px;
}
.teach-modal-rule-view {
  min-height: 260px;
}
</style>