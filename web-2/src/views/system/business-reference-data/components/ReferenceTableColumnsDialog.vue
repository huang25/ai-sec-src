<script setup>
import { computed } from 'vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import { usePrototypeContext } from '../context.js'

const { businessReferenceData: p } = usePrototypeContext()

const active = computed(() => p.allColumns.filter(column => column.active))
const inactive = computed(() => p.allColumns.filter(column => !column.active))

function toggle(column, checked) {
  p.setColumnActive(p.current.id, column.id, checked)
}
</script>

<template>
  <ConsoleDialog
    :open="true"
    title="设置有效列"
    description="有效列决定导出范围，以及对外（AI / 药品录入）能读到的字段。取消有效后该列仍保留在表格中，可继续编辑，重新开启即可对外使用。"
    :width="640"
    ok-text="完成"
    @ok="p.closeColumns()"
    @cancel="p.closeColumns()"
  >
    <section class="ds-column-group">
      <h3>有效 <small>{{ active.length }}</small></h3>
      <ul>
        <li v-for="column in active" :key="column.id" class="ds-column-row">
          <span>{{ column.label }}</span>
          <a-switch
            :checked="column.active"
            :disabled="!p.canUpdate"
            :aria-label="`${column.label} 有效`"
            @change="toggle(column, $event)"
          />
        </li>
        <li v-if="!active.length" class="ds-column-empty">
          至少保留一列有效
        </li>
      </ul>
    </section>

    <section class="ds-column-group inactive">
      <h3>无效 <small>{{ inactive.length }}</small></h3>
      <ul>
        <li v-for="column in inactive" :key="column.id" class="ds-column-row">
          <span>{{ column.label }}</span>
          <a-switch
            :checked="column.active"
            :disabled="!p.canUpdate"
            :aria-label="`${column.label} 有效`"
            @change="toggle(column, $event)"
          />
        </li>
        <li v-if="!inactive.length" class="ds-column-empty">
          全部列当前都有效
        </li>
      </ul>
    </section>
  </ConsoleDialog>
</template>
