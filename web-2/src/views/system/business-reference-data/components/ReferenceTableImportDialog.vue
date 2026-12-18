<script setup>
import { computed } from 'vue'
import { usePrototypeContext } from '../context.js'
import ReferenceTableDialog from './ReferenceTableDialog.vue'

const { businessReferenceData: p } = usePrototypeContext()

/** 文件里的全部列：取消的列仍显示，方便再点回来 */
const allImportColumns = computed(() => {
  const columns = p.importPreview?.fileColumns || p.importPreview?.columns
  return Array.isArray(columns) ? columns : []
})
const excludedImportColumns = computed(() => p.importPreview?.excludedColumns || [])
const selectedColumnCount = computed(() => allImportColumns.value.length - excludedImportColumns.value.length)
</script>

<template>
  <ReferenceTableDialog v-if="p.importPreview" title="导入基础数据表" @close="p.cancelImport()">
    <div class="ds-form">
      <label v-if="p.importPreview.sheetNames?.length > 1">
        工作表
        <select class="ds-field" :value="p.importPreview.sheetName" :disabled="p.busy" @change="p.changeImportSheet($event.target.value)">
          <option v-for="name in p.importPreview.sheetNames" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <section v-if="p.importPreview.errors?.length" class="ds-alert ds-alert-danger" role="alert">
        <p>发现 {{ p.importPreview.errors.length }} 项问题，已阻止导入。行号为原始文件行号。</p>
        <p v-for="(error, i) in p.importPreview.errors.slice(0, 10)" :key="i">第 {{ error.row }} 行 {{ error.column }}：{{ error.reason }}</p>
        <button class="ay-btn" @click="p.downloadImportErrors(p.importPreview)">下载全部错误明细</button>
      </section>

      <label>
        <span>基础数据表名称 <b aria-hidden="true">*</b></span>
        <input v-model="p.importName" class="ds-field" aria-label="导入后的基础数据表名称" placeholder="默认取文件名">
      </label>
      <!-- 不能用 label 包裹：× 是 labelable 元素，会顶掉输入框成为 label 的隐式控件，点标签区任意位置都会删掉第一个标签 -->
      <div class="ds-form-field">
        <span>标签</span>
        <div class="ds-tag-editor">
          <span v-for="tag in p.importTags" :key="tag" class="ds-tag">
            {{ tag }}
            <button type="button" class="ds-tag-remove" :aria-label="`移除标签 ${tag}`" @click.stop="p.removeImportTag(tag)">×</button>
          </span>
          <input
            v-model="p.importTagDraft"
            class="ds-tag-input"
            aria-label="导入时附加标签"
            :maxlength="p.tagMaxLength"
            placeholder="输入标签后回车添加"
            @keydown.enter.prevent="p.addImportTag()"
            @focus="p.loadTagSuggestions('')"
          >
        </div>
        <div v-if="p.tagSuggestions.length" class="ds-suggest" role="listbox" aria-label="历史标签">
          <button
            v-for="item in p.tagSuggestions"
            :key="item.tag"
            type="button"
            class="ds-suggest-item"
            :class="{ used: p.importTags.includes(item.tag) }"
            @click="p.pickImportTag(item.tag)"
          >
            {{ item.tag }}
          </button>
        </div>
        <span class="ds-field-hint">最多 {{ p.tagMax }} 个标签，单个不超过 {{ p.tagMaxLength }} 字；可点击历史标签直接填入。</span>
      </div>
      <div class="ds-preview-meta">
        <p>文件：{{ p.importFile?.name }}</p>
        <p>工作表：{{ p.importPreview.sheetName }} · {{ p.importPreview.rowCount }} 行 × {{ p.importPreview.columnCount }} 列</p>
        <p v-if="p.importPreview.duplicateFile" class="ds-field-error">
          已有基础数据表使用相同的文件导入。
        </p>
      </div>
      <div class="ds-preview-columns">
        <span class="muted">识别到的列（已选 {{ selectedColumnCount }} / 共 {{ allImportColumns.length }}）：点击列名可取消或恢复</span>
        <button
          v-for="column in allImportColumns"
          :key="column"
          type="button"
          class="ds-tag ds-tag-toggle"
          :class="{ 'ds-tag-off': excludedImportColumns.includes(column) }"
          :aria-pressed="!excludedImportColumns.includes(column)"
          :disabled="p.busy"
          @click="p.toggleImportColumn(column)"
        >
          {{ column }}
        </button>
      </div>
      <ul v-if="p.importPreview.warnings?.length" class="ds-alert">
        <li v-for="warning in p.importPreview.warnings" :key="warning">
          {{ warning }}
        </li>
      </ul>
      <p class="ds-field-hint">
        文件必须包含表头；只有表头也可以创建空表，之后可手工新增行或追加数据。
      </p>
    </div>
    <template #footer>
      <button class="ay-btn" @click="p.cancelImport()">
        取消
      </button>
      <button class="ay-btn ay-btn-primary" :disabled="p.busy || p.importPreview.valid === false" @click="p.confirmImport()">
        确认导入
      </button>
    </template>
  </ReferenceTableDialog>
</template>
