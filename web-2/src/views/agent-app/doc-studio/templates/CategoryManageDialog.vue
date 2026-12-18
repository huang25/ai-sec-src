<script lang="ts" setup>
import type { DocCategory } from '@/api/backend/api/docStudio'
import { Button, Input } from 'ant-design-vue'
import { ref, watch } from 'vue'
import { docStudioApi } from '@/api/backend/api/docStudio'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'

defineOptions({ name: 'CategoryManageDialog' })

const props = defineProps<{
  open: boolean
  categories: DocCategory[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'changed'): void
}>()

const error = ref('')
const categoryForm = ref<{ original?: string, name: string }>({ name: '' })

watch(
  () => props.open,
  (open) => {
    if (!open) {
      return
    }
    error.value = ''
    categoryForm.value = { name: '' }
  },
)

async function saveCategory() {
  const name = categoryForm.value.name.trim()
  if (!name) {
    error.value = '请输入分类名称。'
    return
  }
  if (props.categories.some(item => item.name === name && item.name !== categoryForm.value.original)) {
    error.value = '请输入不重复的分类名称。'
    return
  }
  try {
    await docStudioApi.saveCategory({ name, original: categoryForm.value.original })
    categoryForm.value = { name: '' }
    error.value = ''
    emit('changed')
  }
  catch (e: any) {
    error.value = e?.message || '分类保存失败'
  }
}

async function removeCategory(name: string) {
  try {
    await docStudioApi.removeCategory(name)
    error.value = ''
    emit('changed')
  }
  catch (e: any) {
    error.value = e?.message || '该分类仍有模板，请先编辑模板并移至其他分类'
  }
}

async function reorder(index: number, offset: number) {
  const target = index + offset
  if (target < 0 || target >= props.categories.length) {
    return
  }
  try {
    await docStudioApi.reorderCategory({ name: props.categories[index].name, offset })
    emit('changed')
  }
  catch (e: any) {
    error.value = e?.message || '排序失败'
  }
}
</script>

<template>
  <ConsoleDialog
    :open="open"
    title="管理模板分类"
    :width="660"
    :mask-closable="false"
    :footer="null"
    @close="emit('close')"
  >
    <p class="dt-note">
      分类会同步用于模板浏览和生成时的模板选择。
    </p>

    <div class="dt-category-list">
      <div v-for="(item, index) in categories" :key="item.name" class="dt-category-row">
        <div class="dt-category-info">
          <span class="dt-category-name" :title="item.name">{{ item.name }}</span>
          <span class="dt-category-count">{{ item.templateCount }} 个模板</span>
        </div>
        <div class="dt-category-ops">
          <Button size="small" type="text" class="dt-op-arrow" :disabled="index === 0" :aria-label="`置顶 ${item.name}`" @click="reorder(index, -index)">
            ↑
          </Button>
          <Button size="small" type="text" class="dt-op-arrow" :disabled="index === categories.length - 1" :aria-label="`下移 ${item.name}`" @click="reorder(index, 1)">
            ↓
          </Button>
          <Button size="small" type="text" @click="categoryForm = { original: item.name, name: item.name }">
            重命名
          </Button>
          <Button size="small" type="text" danger @click="removeCategory(item.name)">
            删除
          </Button>
        </div>
      </div>
    </div>

    <div class="dt-category-form">
      <Input v-model:value="categoryForm.name" :maxlength="24" placeholder="例如：行政办公" @press-enter="saveCategory" />
      <Button type="primary" @click="saveCategory">
        {{ categoryForm.original ? '保存' : '添加' }}
      </Button>
      <Button v-if="categoryForm.original" @click="categoryForm = { name: '' }">
        取消
      </Button>
    </div>

    <p v-if="error" class="dt-form-error" role="alert">
      {{ error }}
    </p>
  </ConsoleDialog>
</template>

<style scoped>
.dt-note {
  color: var(--ui-muted);
  font-size: 12px;
  margin: 0 0 16px;
}

.dt-category-list {
  display: grid;
  gap: 8px;
  margin-bottom: 16px;
  max-height: 320px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 4px;
}
.dt-category-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-control-radius, 8px);
  padding: 8px 12px;
  transition:
    border-color 0.15s,
    background-color 0.15s;

  &:hover {
    border-color: var(--ui-accent);
    background: var(--ui-control-fill);
  }
}

.dt-category-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.dt-category-name {
  max-width: 100%;
  color: var(--ui-text);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.dt-category-count {
  color: var(--ui-muted);
  font-size: 12px;
  line-height: 16px;
}

.dt-category-ops {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 2px;

  :deep(.ant-btn) {
    height: 28px;
    padding: 0 8px;
    font-size: 12px;
    color: var(--ui-secondary);
  }
  :deep(.ant-btn:hover:not(:disabled)) {
    background: var(--ui-control-hover);
  }
  :deep(.dt-op-arrow.ant-btn) {
    width: 26px;
    padding: 0;
    font-size: 14px;
    line-height: 1;
  }
  :deep(.ant-btn-text.ant-btn-dangerous) {
    color: var(--ui-danger);
  }
}

.dt-category-form {
  display: flex;
  gap: 8px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-line);
}
.dt-form-error {
  color: var(--ui-danger);
  font-size: 13px;
  margin: 12px 0 0;
}
</style>
