<script setup>
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import { usePrototypeContext } from '../context.js'

const { businessReferenceData: p } = usePrototypeContext()
</script>

<template>
  <ConsoleDialog
    :open="true"
    title="编辑基础数据表"
    :width="600"
    ok-text="保存"
    :confirm-loading="p.busy"
    @ok="p.saveEdit()"
    @cancel="p.closeEdit()"
  >
    <a-form layout="vertical" :colon="false">
      <a-form-item
        label="名称"
        required
        :validate-status="p.editForm.error ? 'error' : undefined"
        :help="p.editForm.error || undefined"
      >
        <a-input
          v-model:value="p.editForm.name"
          aria-label="基础数据表名称"
          placeholder="用于列表识别与搜索"
        />
      </a-form-item>
      <a-form-item label="描述">
        <a-textarea
          v-model:value="p.editForm.description"
          :rows="3"
          aria-label="基础数据表描述"
          placeholder="说明这份台账的用途与更新约定"
        />
      </a-form-item>
      <a-form-item>
        <template #label>
          标签 <span class="ds-label-note">（最多 {{ p.tagMax }} 个标签，单个不超过 {{ p.tagMaxLength }} 字；可点击历史标签直接填入）</span>
        </template>
        <div class="ds-tag-editor">
          <span v-for="tag in p.editForm.tags" :key="tag" class="ds-tag">
            {{ tag }}
            <button type="button" class="ds-tag-remove" :aria-label="`移除标签 ${tag}`" @click="p.removeTag(tag)">×</button>
          </span>
          <input
            v-model="p.editForm.tagDraft"
            class="ds-tag-input"
            aria-label="添加标签"
            :maxlength="p.tagMaxLength"
            placeholder="输入标签后回车添加"
            @keydown.enter.prevent="p.addTag()"
            @focus="p.loadTagSuggestions('')"
          >
        </div>
        <div v-if="p.tagSuggestions.length" class="ds-suggest" role="listbox" aria-label="历史标签">
          <button
            v-for="item in p.tagSuggestions"
            :key="item.tag"
            type="button"
            class="ds-suggest-item"
            :class="{ used: p.editForm.tags.includes(item.tag) }"
            @click="p.pickTag(item.tag)"
          >
            {{ item.tag }}
          </button>
        </div>
      </a-form-item>
    </a-form>
  </ConsoleDialog>
</template>
