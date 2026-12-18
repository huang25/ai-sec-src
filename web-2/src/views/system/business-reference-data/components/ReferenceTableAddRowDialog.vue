<script setup>
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import { usePrototypeContext } from '../context.js'

const { businessReferenceData: p } = usePrototypeContext()
</script>

<template>
  <ConsoleDialog
    v-if="p.addRowOpen"
    :open="true"
    title="新增数据行"
    description="包含全部列：无效列只是暂不展示，填写后仍会保存，列以后重新启用时能直接看到。新增内容不能与已有行完全一致。"
    :width="640"
    ok-text="保存"
    :confirm-loading="p.busy"
    @ok="p.saveAddRow()"
    @cancel="p.closeAddRow()"
  >
    <a-form layout="vertical" :colon="false">
      <a-row :gutter="16">
        <a-col v-for="column in p.allColumns" :key="column.id" :span="12">
          <a-form-item>
            <template #label>
              {{ column.label }}
              <span v-if="!column.active" class="ds-inactive-flag">无效列，可不填</span>
            </template>
            <a-input
              v-model:value="p.addRowForm[column.id]"
              :aria-label="`新增行 ${column.label}`"
            />
          </a-form-item>
        </a-col>
      </a-row>
      <p v-if="p.addRowError" class="ds-field-error" role="alert">
        {{ p.addRowError }}
      </p>
    </a-form>
  </ConsoleDialog>
</template>
