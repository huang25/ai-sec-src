<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import FrontScope from '@/components/basic/front-scope/index.vue'
import Icon from '@/views/agent-app/pharmacy-drug-manager/components/shared/Icon.vue'
import Surface from '@/views/agent-app/pharmacy-drug-manager/components/shared/Surface.vue'
import { usePrototypeContext } from '../context.js'
import { drugSwitchOptions } from './pharmacy-state.mjs'

const { pharmacy: p } = usePrototypeContext()
const fileInput = ref()
/** 工具栏筛选用：含「全部分类」；分类来自接口，用 computed 跟随刷新 */
const categoryOptions = computed(() => [
  { label: '全部分类', value: 'all' },
  { label: p.uncategorized, value: 'uncategorized' },
  ...p.materialCategories.map(category => ({ label: category, value: category })),
])
/** 表格行内：只列真实分类，未分类由 placeholder + 清空体现 */
const rowCategoryOptions = computed(() => p.materialCategories.map(category => ({ label: category, value: category })))
/** 切换药品：全部药品 + 当前这条兜底，避免下拉只显示药品 UUID */
const drugOptions = computed(() => drugSwitchOptions(p.materialsQueue, p.materialsDrug))
async function pick(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  await p.addMaterialFiles(files)
}
function previewTitle(material) {
  return p.canPreview(material.name) ? `预览 ${material.name}` : '该格式暂不支持在线预览，请下载后查看'
}
onBeforeUnmount(() => p.closeMaterialPreview())
</script>

<template>
  <template v-if="p.materialsDrug">
    <!-- 页头在面板外：返回链接 + 药品名（切换药品在名称同一行右侧） -->
    <div class="med-detail-head">
      <button class="ay-link med-back" type="button" @click="p.closeMaterials()">
        ← 返回药品列表
      </button>
      <div class="med-detail-head-row">
        <h2>{{ p.materialsDrug.name }}</h2>
        <div class="med-detail-head-switch">
          <span class="med-field-label">切换药品</span>
          <ConsoleSelect
            :model-value="p.materialsDrug.id"
            :options="drugOptions"
            placeholder="选择药品"
            aria-label="切换药品"
            searchable
            dropdown-class-name="med-drug-dropdown"
            style="width: 220px"
            @update:model-value="p.openMaterials($event)"
          />
        </div>
      </div>
    </div>
    <Surface class="resource-panel">
      <div class="table-toolbar">
        <div class="filters">
          <ConsoleSearch v-model="p.materialSearch" class="search-input" placeholder="搜索资料名称" aria-label="搜索资料" />
          <ConsoleSelect v-model="p.materialCategory" :options="categoryOptions" placeholder="全部分类" aria-label="按资料分类筛选" clearable empty-value="all" style="width: 148px" />
          <!-- 上传时间区间：含首尾两天，按北京时间切日；只收敛列表与「共 N 份」，不影响页头未筛选总数 -->
          <ConsoleDate
            v-model="p.materialDateRange"
            class="date-range-control"
            type="dateRange"
            :placeholder="['上传起始日', '上传结束日']"
            aria-label="按上传时间筛选"
          />
          <span class="muted">共 {{ p.materialTotal }} 份{{ p.materialsSelectedCount ? ` · 已选 ${p.materialsSelectedCount} 份` : '' }}</span>
          <button v-if="p.materialsSelectedCount" class="ay-link" type="button" @click="p.materialsSelection = []">
            取消选择
          </button>
        </div>
        <div class="ay-actions">
          <input ref="fileInput" class="med-file-input" type="file" multiple :accept="p.materialAccept" aria-label="选择资料文件" @change="pick">
          <button class="ay-btn ay-btn-small" type="button" :disabled="p.materialsLoading" aria-label="刷新资料列表" @click="p.refreshMaterials()">
            <Icon name="refresh" :class="{ spinning: p.materialsLoading }" />刷新
          </button>
          <button class="ay-btn ay-btn-small" type="button" :disabled="!p.materialsSelectedCount || p.materialsZipping" @click="p.downloadMaterials(p.materialsSelection, true)">
            <Icon name="download" />{{ p.materialsZipping ? '正在打包…' : `批量下载${p.materialsSelectedCount ? `（${p.materialsSelectedCount}）` : ''}` }}
          </button>
          <button class="ay-btn ay-btn-small" type="button" :disabled="!p.materialsSelectedCount" @click="p.askDeleteMaterials(p.materialsSelection)">
            <Icon name="trash" />批量删除{{ p.materialsSelectedCount ? `（${p.materialsSelectedCount}）` : '' }}
          </button>
          <button class="ay-btn ay-btn-small ay-btn-primary" type="button" :disabled="p.materialsBusy" @click="fileInput?.click()">
            <Icon name="upload" />{{ p.materialsBusy ? '正在上传…' : '上传资料' }}
          </button>
        </div>
      </div>
      <div class="table-scroll med-materials-scroll">
        <table class="ay-table pharmacy-material-table">
          <colgroup>
            <col style="width: 44px">
            <col>
            <col style="width: 88px">
            <col style="width: 176px">
            <col style="width: 96px">
            <col style="width: 160px">
            <col style="width: 220px">
          </colgroup>
          <thead>
            <tr>
              <th class="med-check">
                <input type="checkbox" :checked="p.materialsAllSelected" :indeterminate="p.materialsPartiallySelected" :disabled="!p.visibleMaterials.length" aria-label="全选资料" @change="p.toggleAllMaterials()">
              </th>
              <th>资料名称</th>
              <th>类型</th>
              <th>分类</th>
              <th>大小</th>
              <th>上传时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="material in p.visibleMaterials" :key="material.id">
              <td class="med-check">
                <input type="checkbox" :checked="p.materialsSelection.includes(material.id)" :aria-label="`选择 ${material.name}`" @change="p.toggleMaterial(material.id)">
              </td>
              <td><strong>{{ material.name }}</strong></td>
              <td>{{ p.materialType(material.name) }}</td>
              <td>
                <ConsoleSelect
                  :model-value="material.category || ''"
                  :options="rowCategoryOptions"
                  placeholder="请选择分类"
                  :aria-label="`${material.name} 的分类`"
                  clearable
                  empty-value=""
                  style="width: 100%"
                  @update:model-value="p.setMaterialCategory(material.id, $event)"
                />
              </td>
              <td>{{ p.materialSize(material.size) }}</td>
              <td>{{ material.uploadedAt }}</td>
              <td>
                <div class="review-row-actions">
                  <button class="ay-link" type="button" :disabled="!p.canPreview(material.name)" :title="previewTitle(material)" :aria-label="previewTitle(material)" @click="p.previewMaterial(material.id)">
                    预览
                  </button>
                  <button class="ay-link" type="button" @click="p.downloadMaterials([material.id])">
                    下载
                  </button>
                  <button class="ay-link danger-text" type="button" @click="p.askDeleteMaterials([material.id])">
                    删除
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!p.visibleMaterials.length">
              <td colspan="7" class="empty">
                {{
                  p.materialsLoading
                    ? '正在加载…'
                    : p.materialsFiltered
                      ? '没有符合条件的资料，调整关键词或分类后重试'
                      : '该药品还没有资料，可点击工具栏「上传资料」一次选择多个文件。'
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <FrontPager :model-value="p.materialPage" :total="p.materialTotal" :size="p.materialPageSize" label="资料" @update:model-value="p.goMaterialPage($event)" @update:size="p.changeMaterialPageSize($event)" />
      <ConsoleDialog
        :open="!!p.materialPreview.url"
        wrap-class-name="workflow-dialog pharmacy-dialog"
        :title="p.materialPreview.name"
        description="预览资料原文件，确认内容后关闭。"
        :width="920"
        :footer="null"
        @cancel="p.closeMaterialPreview()"
      >
        <FrontScope class="workflow-surface">
          <div class="med-preview-body">
            <img v-if="p.materialPreview.kind === 'image'" :src="p.materialPreview.url" :alt="p.materialPreview.name">
            <iframe v-else :src="p.materialPreview.url" :title="p.materialPreview.name" />
          </div>
        </FrontScope>
      </ConsoleDialog>
      <ConsoleDialog
        :open="p.materialPendingDelete.length > 0"
        wrap-class-name="workflow-dialog pharmacy-dialog"
        title="删除资料"
        description="所选资料将从该药品下移除，需要重新上传。"
        :width="480"
        ok-text="确认删除"
        cancel-text="取消"
        :ok-button-props="{ danger: true }"
        @ok="p.confirmDeleteMaterials()"
        @cancel="p.cancelDeleteMaterials()"
      >
        <FrontScope class="workflow-surface">
          <p class="pharmacy-dialog-text">
            确认删除所选 {{ p.materialPendingDelete.length }} 份资料？删除后不可恢复，需要重新上传。
          </p>
        </FrontScope>
      </ConsoleDialog>
    </Surface>
  </template>
</template>
