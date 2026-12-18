<script setup>
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import { usePrototypeContext } from '../context.js'
import ReferenceTableAddRowDialog from './ReferenceTableAddRowDialog.vue'
import ReferenceTableColumnsDialog from './ReferenceTableColumnsDialog.vue'
import ReferenceTableDetail from './ReferenceTableDetail.vue'
import ReferenceTableDialog from './ReferenceTableDialog.vue'
import ReferenceTableFormDialog from './ReferenceTableFormDialog.vue'
import ReferenceTableImportDialog from './ReferenceTableImportDialog.vue'
import ReferenceTableList from './ReferenceTableList.vue'
import ReferenceTableReimportDialog from './ReferenceTableReimportDialog.vue'
import '../reference-table/business-reference-data.css'
import '../reference-table/business-reference-data-extra.css'

const { businessReferenceData: p } = usePrototypeContext()
</script>

<template>
  <div class="ds-app">
    <p v-if="p.error" class="ds-alert ds-rejected" role="alert">
      {{ p.error }}
    </p>
    <div v-if="p.legacyCount && p.canImport" class="ds-banner" role="status">
      <span>检测到浏览器里还有 {{ p.legacyCount }} 个旧版本基础数据表（{{ p.legacyNames.join('、') }}），可一键迁移到服务端。</span>
      <button class="ay-btn ay-btn-small" :disabled="p.busy" @click="p.migrateLocal()">
        立即迁移
      </button>
    </div>

    <ReferenceTableDetail v-if="p.current" />
    <ReferenceTableList v-else />

    <ReferenceTableColumnsDialog v-if="p.columnsOpen && p.current" />
    <ReferenceTableFormDialog v-if="p.editTarget" :key="p.editId" />
    <ReferenceTableImportDialog v-if="p.importPreview" />
    <ReferenceTableReimportDialog v-if="p.reimportPreview" />
    <ReferenceTableAddRowDialog v-if="p.addRowOpen" />

    <ReferenceTableDialog v-if="p.rowPendingDelete" title="删除数据行" :wide="false" @close="p.cancelDeleteRow()">
      <p>确认删除第 {{ p.rowPendingIndex }} 行？</p>
      <template #footer>
        <button class="ay-btn" @click="p.cancelDeleteRow()">
          取消
        </button>
        <button class="ay-btn ay-btn-primary" @click="p.confirmDeleteRow()">
          确认删除
        </button>
      </template>
    </ReferenceTableDialog>

    <ReferenceTableDialog v-if="p.rowsConfirmOpen" title="删除数据行" :wide="false" @close="p.cancelDeleteRows()">
      <p>确认删除所选 {{ p.selectedRowCount }} 行？</p>
      <template #footer>
        <button class="ay-btn" @click="p.cancelDeleteRows()">
          取消
        </button>
        <button class="ay-btn ay-btn-primary" @click="p.confirmDeleteRows()">
          确认删除
        </button>
      </template>
    </ReferenceTableDialog>

    <ConsoleDialog
      v-if="p.pendingDelete"
      :open="true"
      title="删除基础数据表"
      description="确认后该基础数据表将从列表与对外接口中移除。"
      :width="480"
      ok-text="删除"
      ok-type="danger"
      :confirm-loading="p.busy"
      @ok="p.confirmDelete()"
      @cancel="p.cancelDelete()"
    >
      <p>确认删除「{{ p.pendingDelete.name }}」？</p>
    </ConsoleDialog>
  </div>
</template>
