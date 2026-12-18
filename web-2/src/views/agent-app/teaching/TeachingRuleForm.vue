<script setup lang="ts">
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
import { computed, ref, watch } from 'vue'
import { Button, InputNumber } from 'ant-design-vue'

const emit = defineEmits(['save', 'publish', 'cancel'])

interface DraftIndicator {
  name: string
  score: number | string
}
interface DraftDimension {
  name: string
  indicators: DraftIndicator[]
}
interface Draft {
  name: string
  mode: 'system' | 'text'
  content: string
  dimensions: DraftDimension[]
}

const dimension = (): DraftDimension => ({ name: '', indicators: [{ name: '', score: '' }] })

const emptyDraft = (): Draft => ({ name: '', mode: 'system', content: '', dimensions: [dimension()] })

/** 编辑时回填的既有规则数据（内置/自定义均可，仅由父组件传入非内置规则的编辑场景） */
interface EditSource {
  name?: string
  mode?: 'system' | 'text'
  text?: string
  dimensions?: Array<{
    name: string
    indicators: Array<{ name: string, score: number }>
  }>
  /** 规则状态：已发布规则不允许退回草稿 */
  status?: 'draft' | 'published'
}

const props = defineProps<{
  error?: string
  initial?: EditSource | null
}>()

const draft = ref<Draft>(emptyDraft())

watch(
  () => props.initial,
  (initial) => {
    if (!initial) {
      draft.value = emptyDraft()
      return
    }
    const isText = initial.mode === 'text'
    draft.value = {
      name: initial.name || '',
      mode: isText ? 'text' : 'system',
      content: isText ? (initial.text || '') : '',
      dimensions: isText
        ? [dimension()]
        : (Array.isArray(initial.dimensions) && initial.dimensions.length
            ? initial.dimensions.map((g) => ({
                name: g.name || '',
                indicators: Array.isArray(g.indicators) && g.indicators.length
                  ? g.indicators.map((i) => ({ name: i.name || '', score: i.score ?? '' }))
                  : [{ name: '', score: '' }],
              }))
            : [dimension()]),
    }
  },
  { immediate: true },
)

const total = computed(() =>
  draft.value.dimensions
    .flatMap((group) => group.indicators)
    .reduce((sum, item) => sum + (Number(item.score) || 0), 0),
)

function subtotal(group: DraftDimension): string {
  return group.indicators
    .reduce((sum, item) => sum + (Number(item.score) || 0), 0)
    .toFixed(2)
    .replace(/\.00$/, '')
}

function addDimension() {
  draft.value.dimensions.push(dimension())
}

function removeDimension(index: number) {
  if (draft.value.dimensions.length > 1) draft.value.dimensions.splice(index, 1)
}

function addIndicator(group: DraftDimension) {
  group.indicators.push({ name: '', score: '' })
}

function removeIndicator(group: DraftDimension, index: number) {
  if (group.indicators.length > 1) group.indicators.splice(index, 1)
}

function submit() {
  emit('save', draft.value)
}

function publish() {
  emit('publish', draft.value)
}
</script>

<template>
  <div class="course-rule-form">
    <div class="rule-mode">
      <Button :type="draft.mode === 'system' ? 'primary' : 'default'" @click="draft.mode = 'system'">
        系统格式
      </Button>
      <Button :type="draft.mode === 'text' ? 'primary' : 'default'" @click="draft.mode = 'text'">
        自定义
      </Button>
    </div>

    <div class="course-rule-name">
      <label class="rule-field-label">
        {{ draft.mode === 'text' ? '规则标题' : '规则名称' }} <b>*</b>
      </label>
      <ConsoleInput
        v-model:value="draft.name"
        :maxlength="100"
        :show-count="true"
        :placeholder="draft.mode === 'text' ? '请输入规则标题' : '请输入规则名称'"
      />
    </div>

    <template v-if="draft.mode === 'text'">
      <div class="rule-content">
        <label class="rule-field-label">规则内容 <b>*</b></label>
        <ConsoleInput multiline
          v-model:value="draft.content"
          :rows="10"
          :maxlength="5000"
          :show-count="true"
          placeholder="请输入完整的评测规则内容（最多5000字）"
        />
      </div>
    </template>

    <template v-else>
      <ConsoleHelp >
        按维度添加指标并设置分值，所有指标合计100分。每个维度至少保留一个指标。
      </ConsoleHelp>
      <section
        v-for="(group, index) in draft.dimensions"
        :key="index"
        class="course-rule-dimension"
      >
        <header class="dimension-header">
          <div class="dimension-name-field">
            <label class="rule-field-label">维度 {{ index + 1 }} <b>*</b></label>
            <ConsoleInput
              v-model:value="group.name"
              :maxlength="50"
              :show-count="true"
              placeholder="例如：教学过程"
            />
          </div>
          <span class="dimension-subtotal">小计 {{ subtotal(group) }} 分</span>
          <Button type="link" size="small" :disabled="draft.dimensions.length === 1" @click="removeDimension(index)">
            删除维度
          </Button>
        </header>

        <div v-for="(item, i) in group.indicators" :key="i" class="course-rule-indicator">
          <div class="indicator-name-field">
            <label class="rule-field-label">指标 {{ i + 1 }} <b>*</b></label>
            <ConsoleInput
              v-model:value="item.name"
              :maxlength="100"
              :show-count="true"
              placeholder="请输入指标名称"
            />
          </div>
          <div class="indicator-score-field">
            <label class="rule-field-label">分值 <b>*</b></label>
            <InputNumber
              v-model:value="item.score"
              :min="0.01"
              :max="100"
              :step="0.01"
              :precision="2"
              placeholder="分"
              style="width: 100px"
            />
          </div>
          <Button type="link" size="small" :disabled="group.indicators.length === 1" @click="removeIndicator(group, i)">
            删除指标
          </Button>
        </div>

        <Button type="link" size="small" @click="addIndicator(group)">＋ 添加指标</Button>
      </section>

      <Button type="dashed" @click="addDimension">＋ 添加维度</Button>
    </template>

    <p v-if="error" class="teach-error" role="alert">{{ error }}</p>

    <footer class="rule-form-footer">
      <strong v-if="draft.mode === 'system'">总分 {{ Number(total.toFixed(2)) }} / 100 分</strong>
      <span v-else></span>
      <div class="rule-form-actions">
        <Button @click="emit('cancel')">取消</Button>
        <!-- 已发布规则不允许退回草稿：编辑时隐藏「保存草稿」，仅可发布态编辑 -->
        <Button v-if="props.initial?.status !== 'published'" @click="submit">保存草稿</Button>
        <Button type="primary" @click="publish">{{ props.initial ? '发布修改' : '发布规则' }}</Button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.rule-mode {
  display: flex;
  gap: 10px;
  margin-bottom: 20px;
}
.course-rule-name {
  display: grid;
  gap: 8px;
  max-width: 480px;
  margin-bottom: 16px;
}
.rule-field-label {
  font-size: 13px;
  color: var(--ui-secondary);
}
.rule-field-label b {
  color: var(--ui-danger);
}
.rule-content {
  display: grid;
  gap: 8px;
  margin-top: 20px;
}
.teach-muted {
  font-size: 13px;
  color: var(--ui-muted);
  margin: 12px 0;
}
.course-rule-dimension {
  padding: 20px;
  border: 1px solid #e1e7f0;
  background: #fafbfe;
  border-radius: 8px;
  margin: 18px 0;
}
.dimension-header {
  display: flex;
  gap: 18px;
  align-items: flex-end;
  margin-bottom: 18px;
}
.dimension-name-field {
  display: grid;
  gap: 8px;
  flex: 1;
}
.dimension-subtotal {
  font-size: 12px;
  color: var(--ui-muted);
  white-space: nowrap;
  padding-bottom: 6px;
}
.course-rule-indicator {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 140px auto;
  gap: 14px;
  align-items: flex-end;
  margin-bottom: 16px;
}
.indicator-name-field,
.indicator-score-field {
  display: grid;
  gap: 8px;
}
.rule-form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid #e5eaf3;
  font-size: 14px;
  color: var(--ui-secondary);
}
.rule-form-actions {
  display: flex;
  gap: 12px;
}
.teach-error {
  color: var(--ui-danger);
  font-size: 13px;
  margin-top: 12px;
}
</style>
