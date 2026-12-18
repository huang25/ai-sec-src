<script setup>
import { computed, ref } from 'vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import { Icon } from '@/components/basic/icon'
import { usePrototypeContext } from '../context.js'
import Surface from './shared/Surface.vue'

const { businessReferenceData: p } = usePrototypeContext()
const source = computed(() => p.current)
/** 全部列：有效列在前、无效列在后，组内按原始列序（后端已排好） */
const orderedColumns = computed(() => [...p.allColumns].sort((a, b) => Number(b.active) - Number(a.active) || a.ord - b.ord))
const appendInput = ref()

async function pickAppend(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) {
    await p.selectReimportFile(file)
  }
}
function startAppend() {
  if (p.beginReimport(p.currentId, 'append')) {
    appendInput.value?.click()
  }
}
function formatDate(value) {
  if (!value) {
    return '—'
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
function changeSize(size) {
  p.rowsSize = size
  p.setRowPage(1)
}
/** 空态区分「加载中 / 搜索无匹配 / 整表确实没有数据行」，避免搜索无结果时误报整表为空 */
const emptyText = computed(() => {
  if (p.rowsLoading) {
    return '正在加载…'
  }
  const keyword = String(p.rowKeyword || '').trim()
  if (keyword) {
    return `没有匹配「${keyword}」的数据行，可换关键词或清空搜索。`
  }
  return '该基础数据表没有数据行，可点击工具栏「追加数据」导入文件，或用「新增行」手工补录。'
})
</script>

<template>
  <template v-if="source">
    <div class="ds-detail-head">
      <button class="ay-link ds-back" @click="p.closeDetail()">
        ← 返回基础数据表列表
      </button>
      <h2>{{ source.name }}</h2>
    </div>
    <Surface class="resource-panel">
      <div class="table-toolbar">
        <div class="filters">
          <ConsoleSearch
            v-model="p.rowKeyword"
            class="search-input"
            placeholder="搜索单元格内容"
            aria-label="搜索数据行"
            @press-enter="p.setRowPage(1)"
          />
          <span class="muted">共 {{ p.rowsTotal }} 行{{ p.selectedRowCount ? ` · 已选 ${p.selectedRowCount} 行` : '' }}</span>
          <button v-if="p.selectedRowCount" class="ay-link" @click="p.clearRows()">
            取消选择
          </button>
        </div>
        <div class="ay-actions">
          <button v-if="p.canDelete" class="ay-btn ay-btn-small" :disabled="!p.selectedRowCount" @click="p.askDeleteRows()">
            删除所选行
          </button>
          <button v-if="p.canImport" class="ay-btn ay-btn-small" @click="startAppend()">
            追加数据
          </button>
          <button v-if="p.canExport" class="ay-btn ay-btn-small" @click="p.exportSource(p.current.id)">
            导出有效列
          </button>
          <button v-if="p.canUpdate" class="ay-btn ay-btn-small" @click="p.openAddRow()">
            新增行
          </button>
          <button v-if="p.canUpdate || p.canDelete" class="ay-btn ay-btn-small ay-btn-primary" @click="p.openColumns()">
            设置有效列
          </button>
          <input ref="appendInput" class="ds-file-input" type="file" accept=".xlsx,.xls,.csv" aria-label="选择要追加的文件" @change="pickAppend">
        </div>
      </div>
      <div class="table-scroll ds-grid-scroll">
        <table class="ds-grid">
          <thead>
            <tr>
              <th class="ds-grid-check">
                <input type="checkbox" :checked="p.allRowsSelected" :disabled="!p.rows.length" aria-label="全选数据行" @change="p.toggleAllRows()">
              </th>
              <th class="ds-grid-index">
                #
              </th>
              <th v-for="column in orderedColumns" :key="column.id" :class="{ 'ds-col-inactive': !column.active }">
                {{ column.label }}<small v-if="!column.active" class="ds-key-flag">无效</small>
              </th>
              <th class="ds-grid-action">
                操作
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in p.rows" :key="row.id" :class="{ selected: p.rowSelection.includes(row.id) }">
              <td class="ds-grid-check">
                <input type="checkbox" :checked="p.rowSelection.includes(row.id)" :aria-label="`选择第 ${row.ord + 1} 行`" @change="p.toggleRow(row.id)">
              </td>
              <td class="ds-grid-index">
                {{ row.ord + 1 }}
              </td>
              <td v-for="column in orderedColumns" :key="column.id" :class="{ 'ds-col-inactive': !column.active }">
                <input
                  :value="row.cells[column.id] ?? ''"
                  :disabled="!p.canUpdate"
                  :aria-label="`第 ${row.ord + 1} 行 ${column.label}`"
                  @input="p.editCell(row.id, column.id, $event.target.value)"
                >
              </td>
              <td class="ds-grid-action">
                <button v-if="p.canDelete" class="ay-link ds-danger" :aria-label="`删除第 ${row.ord + 1} 行`" @click="p.askDeleteRow(row.id)">
                  删除
                </button>
              </td>
            </tr>
            <tr v-if="!p.rows.length">
              <td :colspan="orderedColumns.length + 3" class="ds-empty">
                {{ emptyText }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <FrontPager
        :model-value="p.rowsPage"
        :size="p.rowsSize"
        :size-options="[10, 20, 50, 100]"
        :total="p.rowsTotal"
        label="数据行"
        @update:model-value="p.setRowPage($event)"
        @update:size="changeSize"
      />
      <div class="info-strip">
        <Icon class="icon" icon="ant-design:info-circle-outlined" />
        <div class="ds-info-text">
          <p>
            {{ source.description || '未填写描述' }} · 来源 {{ source.fileName || '—' }} ·
            {{ source.rowCount }} 行 × 有效 {{ p.activeColumns.length }} 列（共 {{ orderedColumns.length }} 列） · 更新于 {{ formatDate(source.updatedAt) }}
          </p>
          <p>
            有效列 {{ p.activeColumns.length }} / 共 {{ orderedColumns.length }} 列 · 无效列仍在表格中可见，但不参与导出与对外读取。
            表格内容可直接修改，改完自动保存；「追加数据」在末尾新增行。
          </p>
          <span v-if="source.tags?.length" class="ds-tags">
            <span v-for="tag in source.tags" :key="tag" class="ds-tag">{{ tag }}</span>
          </span>
        </div>
      </div>
    </Surface>
  </template>
</template>
