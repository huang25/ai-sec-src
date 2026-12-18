<script setup lang="ts">
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
import { computed, onMounted, ref, watch } from 'vue'
import { Button, Modal, Table, Tag } from 'ant-design-vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import type { TableColumnsType } from 'ant-design-vue'
import { teachingAgentApi, type TeachingRule } from '@/api/backend/api/teachingAgent'
import { ruleRows, validateRule, validateRuleDraft, type RuleDraft, type RuleRow } from './teaching-rule-model'
import TeachingRuleForm from './TeachingRuleForm.vue'
import ReportDimensionIcon from './ReportDimensionIcon.vue'

const props = defineProps<{
  open: boolean
  admin: boolean
}>()
const emit = defineEmits(['close', 'notify'])

const rules = ref<TeachingRule[]>([])
const loading = ref(false)
const creating = ref(false)
/** 正在编辑的自定义规则（非空即处于编辑表单态） */
const editing = ref<TeachingRule | null>(null)
const selected = ref<TeachingRule | null>(null)
const removing = ref<TeachingRule | null>(null)
const error = ref('')
const saving = ref(false)
/** 规则库筛选：all 全部 / published 已发布 / draft 草稿 */
const statusFilter = ref<'all' | 'draft' | 'published'>('all')

const filteredRules = computed(() => {
  if (statusFilter.value === 'all') return rules.value
  return rules.value.filter((r) => (r.status || 'published') === statusFilter.value)
})

const detailColumns: TableColumnsType<RuleRow> = [
  { title: '维度', dataIndex: 'group', key: 'group', width: 240 },
  { title: '指标', dataIndex: 'name', key: 'name', width: 360 },
  { title: '分值', dataIndex: 'weight', key: 'weight', width: 120, customRender: ({ text }) => `${text} 分` },
]

async function loadRules() {
  loading.value = true
  try {
    rules.value = await teachingAgentApi.rules()
  } catch (e: any) {
    error.value = e?.message || '加载规则失败'
  } finally {
    loading.value = false
  }
}

function closeModal() {
  if (creating.value || editing.value) {
    Modal.confirm({
      maskClosable: false,
      title: '放弃尚未保存的规则内容？',
      onOk: () => {
        creating.value = false
        editing.value = null
        error.value = ''
        emit('close')
      },
    })
    return
  }
  selected.value = null
  error.value = ''
  emit('close')
}

function cancelCreate() {
  Modal.confirm({
    maskClosable: false,
    title: '放弃尚未保存的规则内容？',
    onOk: () => {
      creating.value = false
      editing.value = null
      error.value = ''
    },
  })
}

async function saveRule(draft: RuleDraft) {
  await persistRule(draft, 'draft')
}

async function publishRule(draft: RuleDraft) {
  await persistRule(draft, 'published')
}

async function persistRule(draft: RuleDraft, status: 'draft' | 'published') {
  error.value = ''
  let validated
  try {
    // 编辑时排除自身的名称占用（自身名称允许保持不变）
    const editingId = editing.value?.id
    const existingNames = editingId
      ? rules.value.filter((r) => r.id !== editingId)
      : rules.value
    // 草稿走轻校验（仅名称必填）；发布走完整强校验
    validated = status === 'draft'
      ? validateRuleDraft(draft, existingNames)
      : validateRule(draft, existingNames)
  } catch (e: any) {
    error.value = e.message
    return
  }
  saving.value = true
  try {
    const payload: Parameters<typeof teachingAgentApi.createRule>[0] = {
      name: validated.name,
      mode: validated.mode,
      status,
      ...(validated.mode === 'text'
        ? { text: validated.content }
        : { dimensions: validated.dimensions }),
    }
    if (editing.value) {
      await teachingAgentApi.updateRule(editing.value.id, payload)
      await loadRules()
      const rule = rules.value.find((r) => r.id === editing.value?.id) || null
      selected.value = rule
      editing.value = null
      creating.value = false
      error.value = ''
      emit('notify', status === 'draft' ? '规则已保存为草稿，发布后上传课程时可选。' : '规则已发布，上传课程时可选择最新内容。')
    } else {
      const created = await teachingAgentApi.createRule(payload)
      await loadRules()
      const rule = rules.value.find((r) => r.id === created.id) || null
      selected.value = rule
      creating.value = false
      error.value = ''
      emit('notify', status === 'draft' ? '规则已保存为草稿，可在规则库继续编辑后发布。' : '规则已发布，可在上传课程时选择。')
    }
  } catch (e: any) {
    error.value = e?.message || '保存规则失败'
  } finally {
    saving.value = false
  }
}

function confirmDelete(rule: TeachingRule) {
  removing.value = rule
}

async function removeRule() {
  if (!removing.value) return
  const target = removing.value
  try {
    await teachingAgentApi.deleteRule(target.id)
    await loadRules()
    selected.value = null
    removing.value = null
    emit('notify', '规则已删除，新上传课程将不再提供此规则；已有课程和报告保留原规则。')
  } catch (e: any) {
    error.value = e?.message || '删除规则失败'
    removing.value = null
  }
}

function startCreate() {
  creating.value = true
  editing.value = null
  error.value = ''
  selected.value = null
}

/** 进入编辑态：仅自定义规则允许编辑 */
function startEdit(rule: TeachingRule) {
  if (rule.isBuiltin) return
  editing.value = rule
  creating.value = false
  error.value = ''
  selected.value = null
}

function backToLibrary() {
  selected.value = null
}

watch(
  () => props.open,
  (val) => {
    if (val && props.admin) loadRules()
  },
)

onMounted(() => {
  if (props.open && props.admin) loadRules()
})
</script>

<template>
  <ConsoleDialog
    :open="open && admin"
    :title="creating ? '新增规则' : editing ? '编辑规则' : selected ? '规则详情' : '测评规则库'"
    :width="720"
    :footer="null"
    :mask-closable="false"
    @cancel="closeModal"
  >
    <TeachingRuleForm
      v-if="creating || editing"
      :error="error"
      :initial="editing || null"
      @save="saveRule"
      @publish="publishRule"
      @cancel="cancelCreate"
    />

    <template v-else-if="!selected">
      <div class="course-rule-library-toolbar">
        <span class="teach-muted">共 {{ rules.length }} 套规则 · 查看维度、指标与分值</span>
        <div class="course-rule-library-tools">
          <ConsoleSelect
            v-model="statusFilter"
            style="width: 120px"
            :options="[
              { value: 'all', label: '全部规则' },
              { value: 'published', label: '已发布' },
              { value: 'draft', label: '草稿' },
            ]"
          />
          <Button type="primary" @click="startCreate">＋ 新增规则</Button>
        </div>
      </div>

      <div class="teach-rule-grid">
        <article v-for="rule in filteredRules" :key="rule.id" class="teach-rule-card">
          <div class="teach-rule-card-tags">
            <Tag :color="rule.isBuiltin ? 'default' : 'blue'">
              {{ rule.isBuiltin ? '内置规则' : '自定义规则' }}
            </Tag>
            <Tag v-if="!rule.isBuiltin" :color="(rule.status || 'published') === 'draft' ? 'orange' : 'green'">
              {{ (rule.status || 'published') === 'draft' ? '草稿' : '已发布' }}
            </Tag>
          </div>
          <h3>{{ rule.name }}</h3>
          <p class="teach-rule-desc">
            {{ rule.mode === 'text' ? '管理员自定义的纯文本测评规则。' : (rule.isBuiltin ? '内置测评规则，不可编辑或删除。' : '管理员在线创建的课程测评规则。') }}
          </p>
          <small v-if="rule.mode !== 'text'" class="teach-rule-meta">
            {{ new Set(ruleRows(rule).map((item) => item.group)).size }} 个维度 ·
            {{ ruleRows(rule).length }} 项指标 · 满分 100 分
          </small>
          <small v-else class="teach-rule-meta">自定义 · 纯文本规则</small>
          <footer class="teach-rule-card-footer">
            <Button type="link" size="small" @click="selected = rule">查看规则</Button>
            <div class="teach-rule-card-actions">
              <Button
                v-if="!rule.isBuiltin"
                type="link"
                size="small"
                @click="startEdit(rule)"
              >
                编辑
              </Button>
              <Button
                v-if="!rule.isBuiltin"
                type="link"
                size="small"
                danger
                @click="confirmDelete(rule)"
              >
                删除
              </Button>
            </div>
          </footer>
        </article>
      </div>

      <div v-if="!filteredRules.length && !loading" class="teach-empty">
        <h3>暂无{{ statusFilter === 'all' ? '' : statusFilter === 'draft' ? '草稿规则' : '已发布规则' }}</h3>
        <p>请新增规则后提交课程测评任务。</p>
      </div>
    </template>

    <template v-else>
      <div class="rule-detail-head">
        <Button type="link" size="small" @click="backToLibrary">← 返回规则库</Button>
        <Button
          v-if="!selected.isBuiltin"
          type="primary"
          size="small"
          @click="startEdit(selected)"
        >
          编辑规则
        </Button>
      </div>
      <h3 class="rule-detail-title">{{ selected.name }}</h3>


      <div v-if="selected.mode === 'text'" class="rule-text-content">
        {{ selected.text }}
      </div>

      <Table
        v-else
        :columns="detailColumns"
        :data-source="ruleRows(selected)"
        :pagination="false"
        :scroll="{ x: 720 }"
        size="small"
        :row-key="(item: RuleRow) => item.group + item.name"
        :bordered="true"
      >
        <template #bodyCell="{ column, record }">
          <span v-if="column.key === 'group'" class="rule-dimension-label"><ReportDimensionIcon :dimension="record.group" :size="32" />{{ record.group || '未命名维度' }}</span>
          <template v-else-if="column.key === 'weight'">{{ record.weight }} 分</template>
          <template v-else>{{ record.name }}</template>
        </template>
      </Table>


    </template>

    <ConsoleDialog
      :open="!!removing"
      title="删除规则确认"
      :width="420"
      ok-text="确认删除规则"
      ok-type="danger"
      cancel-text="取消"
      @ok="removeRule"
      @cancel="removing = null"
    >
      <p>删除「{{ removing?.name }}」？</p>

    </ConsoleDialog>

    <p v-if="error && !creating && !editing" class="teach-error" role="alert">{{ error }}</p>
  </ConsoleDialog>
</template>

<style scoped>
.rule-dimension-label { display: inline-flex; align-items: center; gap: 8px; }
.course-rule-library-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 20px;
}
.course-rule-library-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}
.teach-rule-card-tags {
  display: flex;
  gap: 6px;
}
.teach-muted {
  font-size: 13px;
  color: var(--ui-muted);
}
.teach-rule-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 16px;
}
.teach-rule-card {
  border: 1px solid #e2e8f3;
  border-radius: 10px;
  padding: 22px;
  background: #fbfcff;
}
.teach-rule-card h3 {
  color: var(--ui-text);
  font-size: 16px;
  margin: 18px 0 12px;
}
.teach-rule-desc {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 1.8;
  min-height: 44px;
}
.teach-rule-meta {
  color: var(--ui-placeholder);
  font-size: 12px;
}
.teach-rule-card-footer {
  display: flex;
  justify-content: space-between;
  margin-top: 24px;
  padding-top: 15px;
  border-top: 1px solid #e7ebf2;
}
.teach-rule-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.teach-empty {
  text-align: center;
  padding: 40px 0;
  color: var(--ui-muted);
}
.teach-empty h3 {
  font-size: 16px;
  margin-bottom: 8px;
}
.rule-detail-title {
  color: var(--ui-text);
  font-size: 18px;
  margin: 12px 0 8px;
}
.rule-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.rule-text-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: #fafbfe;
  border: 1px solid #e1e7f0;
  border-radius: 8px;
  padding: 16px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ui-secondary);
}
.rule-detail-note {
  margin-top: 16px;
}
.teach-error {
  color: var(--ui-danger);
  font-size: 13px;
  margin-top: 12px;
}
</style>
