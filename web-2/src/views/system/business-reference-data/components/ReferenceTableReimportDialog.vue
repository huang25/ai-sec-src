<script setup>
import { computed } from 'vue'
import { usePrototypeContext } from '../context.js'
import ReferenceTableDialog from './ReferenceTableDialog.vue'

const { businessReferenceData: p } = usePrototypeContext()
const preview = computed(() => p.reimportPreview)
const summary = computed(() => preview.value?.summary || null)
const isAppend = computed(() => (preview.value?.mode || 'reimport') === 'append')
const title = computed(() => (isAppend.value ? '追加数据' : '重新导入'))
/** 追加预览里的冲突行：与现有数据重复，或与文件内其他行重复 */
const conflicts = computed(() => (isAppend.value ? (preview.value?.conflicts || []) : []))
const blocked = computed(() => preview.value?.valid === false || conflicts.value.length > 0)
</script>

<template>
  <ReferenceTableDialog v-if="preview" :title="title" @close="p.cancelReimport()">
    <div class="ds-form">
      <label v-if="preview.sheetNames?.length > 1">
        工作表
        <select class="ds-field" :value="preview.sheetName" :disabled="p.busy" @change="p.changeReimportSheet($event.target.value)">
          <option v-for="name in preview.sheetNames" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <section v-if="preview.errors?.length" class="ds-alert ds-alert-danger" role="alert">
        <p>发现 {{ preview.errors.length }} 项问题，已阻止导入。行号为原始文件行号。</p>
        <p v-for="(error, i) in preview.errors.slice(0, 10)" :key="i">第 {{ error.row }} 行 {{ error.column }}：{{ error.reason }}</p>
        <button class="ay-btn" @click="p.downloadImportErrors(preview)">下载全部错误明细</button>
      </section>
      <section v-if="preview.columnMismatch" class="ds-alert" role="status">
        <p>文件与当前表的列结构不一致，{{ isAppend ? '无法追加数据' : '无法重新导入' }}。可以直接把这个文件建成一张新的基础数据表。</p>
        <button class="ay-btn ay-btn-primary" :disabled="p.busy" @click="p.newTableFromReimportFile()">
          用该文件新建基础数据表
        </button>
      </section>

      <p class="ds-preview-meta">
        文件 {{ preview.fileName }} · {{ preview.rowCount }} 行<template v-if="isAppend"> · 追加只增不改，直接写入当前表</template>。
      </p>

      <p v-if="isAppend && !blocked" class="ds-alert" role="status">
        追加只增加内容：文件中 {{ summary?.added || 0 }} 行会加到表格末尾，原有内容保持不变。
      </p>
      <p v-if="isAppend && conflicts.length" class="ds-alert ds-alert-danger" role="alert">
        文件中有 {{ summary?.duplicated || conflicts.length }} 行与已有数据或文件内其他行重复，为避免重复录入已阻止追加；请修改后重新上传。
      </p>
      <p v-if="!isAppend" class="ds-alert" role="status">
        重新导入会用上传的文件整体更新表格：<b v-if="summary?.manualOverwritten">{{ summary.manualOverwritten }} 行手工修改过的内容会被覆盖</b><b v-else>手工修改过的内容会被覆盖</b>，改回文件中的内容；已经用到这些数据的业务不受影响。
      </p>

      <section v-if="summary" class="ds-diff-section">
        <h3>数据差异</h3>
        <div class="ds-diff-grid">
          <span>原有</span><b>{{ summary.existing }}</b>
          <span>重复</span><b>{{ summary.duplicated }}</b>
          <span>新增</span><b>{{ summary.added }}</b>
          <span>删除</span><b>{{ summary.removed }}</b>
        </div>
        <p class="muted">
          整行所有列的内容完全相同才算重复，停用的列也参与比较。
          <template v-if="summary.removed">「删除」指原来有、本次文件中没有的行。</template>
        </p>
        <label v-if="!isAppend && summary.incrementalAvailable" class="ds-check">
          <input
            type="checkbox"
            :checked="p.includeIncremental"
            @change="p.setIncludeIncremental($event.target.checked)"
          >
          带入 {{ summary.incrementalAvailable }} 行增量数据（手工新增 / 追加）
        </label>
        <p v-if="!isAppend && !p.includeIncremental && summary.incrementalAvailable" class="muted">
          已取消带入：当前表只保留文件中的行。
        </p>
      </section>

      <section v-if="summary?.duplicateInFile" class="ds-diff-section">
        <h3>文件内存在完全相同的行</h3>
        <p class="muted">
          <span v-for="item in summary.duplicateSamples" :key="item.index">
            第 {{ item.index }} 行与第 {{ item.duplicateOf }} 行（{{ item.sample }}）；
          </span>
          请修改后再上传。
        </p>
      </section>

      <section v-if="conflicts.length" class="ds-diff-section">
        <h3>重复的行（已阻止追加）</h3>
        <ul class="ds-conflict-list">
          <li v-for="item in conflicts" :key="`${item.reason}-${item.index}`">
            第 {{ item.index }} 行 · {{ item.reason === 'file' ? '与文件中其他行内容相同' : '与已有数据内容相同' }}：{{ item.sample }}
          </li>
        </ul>
        <p class="muted">
          共 {{ summary?.duplicated || conflicts.length }} 行重复<template v-if="(summary?.duplicated || 0) > conflicts.length">（此处只列出前 {{ conflicts.length }} 行）</template>，请修改后再上传。
        </p>
      </section>
    </div>
    <template #footer>
      <button class="ay-btn" @click="p.cancelReimport()">
        取消
      </button>
      <button class="ay-btn ay-btn-primary" :disabled="p.busy || blocked" @click="p.confirmReimport()">
        {{ isAppend ? '确认追加' : '确认导入' }}
      </button>
    </template>
  </ReferenceTableDialog>
</template>
