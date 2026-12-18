<script setup>
import { computed, ref } from 'vue'
import ConsoleDate from '@/components/basic/console-controls/ConsoleDate.vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import FrontPager from '@/components/basic/front-pager/index.vue'
import Icon from '@/views/agent-app/pharmacy-drug-manager/components/shared/Icon.vue'
import Surface from '@/views/agent-app/pharmacy-drug-manager/components/shared/Surface.vue'
import { usePrototypeContext } from '../context.js'
import { importDuplicateSummary } from './pharmacy-state.mjs'

const { pharmacy: p, roles } = usePrototypeContext()
const fileInput = ref()
const statusOptions = [{ label: '全部状态', value: 'all' }, ...p.statuses.map(status => ({ label: status, value: status }))]
// 节点显示名依赖接口返回的角色名映射（p.nodeLabels 响应式更新），须用 computed 跟随
const nodeOptions = computed(() => [{ label: '全部节点', value: 'all' }, ...p.nodes.map(node => ({ label: p.displayNode(node), value: node }))])
// 筛选下拉的「未筛选」态用空值表示：占位符即「全部状态 / 全部节点」，有值时才出现右侧清空按钮；
// 数据层仍沿用 'all' 哨兵，接口与列表加载逻辑不变
const statusFilterModel = computed({
  get: () => (p.statusFilter === 'all' ? '' : p.statusFilter),
  set: (value) => { p.statusFilter = value || 'all' },
})
const nodeFilterModel = computed({
  get: () => (p.nodeFilter === 'all' ? '' : p.nodeFilter),
  set: (value) => { p.nodeFilter = value || 'all' },
})
const filtering = computed(() => Boolean(p.search) || (p.showStatusFilter && p.statusFilter !== 'all') || (p.canFilterNode && p.nodeFilter !== 'all') || p.dateRange.some(Boolean))
/**
 * 节点列 / 时间列的表头：终审视角（admin / it）为「当前节点 / 最后操作时间」，
 * 其他角色保持「审核节点 / 核对节点」与「核对时间」。
 */
/** 节点列表头与取值：所有口径统一显示药品「当前节点」（已核对不再显示当初核对的节点） */
const nodeColumnLabel = '当前节点'
/** 时间列表头：与「操作记录」同源，展示该药品最近一次任意动作的时间 */
const timeColumnLabel = '最后操作时间'
/** 可见列数：[勾选] / 药品名称 / 导入时间 / 文件页数 / [识别状态] / 节点 / [时间] / 操作 */
const colSpan = computed(() => 5 + (p.showRowSelect ? 1 : 0) + (p.showRecognizeState ? 1 : 0) + (p.showReviewTime ? 1 : 0))
/** TAB 数量角标（与模型服务页一致：文案 + 数量） */
const tabCount = tab => p.tabCounts[tab.id] || 0
/** 识别状态沿用 console 状态点语义：正常 / 进行中 / 失败 / 未开始 */
const statusTone = status => ({ 已识别: '', 识别中: 'running', 识别失败: 'failed' }[status] || 'disabled')
/** 操作记录的动作点色彩：通过=正常、驳回=失败、暂存=中性 */
const actionTone = action => ({ pass: '', reject: 'failed' }[action] || 'disabled')
const canDelete = drug => drug.node !== 'stored' && (roles?.includes('admin') || roles?.includes(drug.node))
/** 待识别 / 识别失败的行，状态后展示「重新识别」图标按钮 */
const canRetry = drug => drug.status === '待识别' || drug.status === '识别失败'
/** 重新识别按钮的提示气泡：按行记录当前 hover 的药品 id，只让该行的 Tooltip 打开 */
const retryTipId = ref(null)
function showRetryTip(id) {
  retryTipId.value = id
}
function hideRetryTip(id) {
  if (!id || retryTipId.value === id) {
    retryTipId.value = null
  }
}
function syncRetryTip(id, open) {
  if (open) {
    showRetryTip(id)
  }
  else {
    hideRetryTip(id)
  }
}
/** 导入前查重弹窗：命中同名时先告知将跳过哪些，确认后才上传 */
const importRestCount = computed(() => (p.pendingImport ? p.pendingImport.files.length - p.importDuplicates.length : 0))
const importDuplicateNames = computed(() => importDuplicateSummary(p.importDuplicates.map(item => item.fileName)))

/** 识别模式弹窗：导入 PDF 与重新识别共用；确认时按 modeAction 走对应流程 */
const modeOpen = ref(false)
const modeAction = ref('') // 'import' | 'recognize'
const recognizeMode = ref('fast') // 'fast' 自适应 | 'precise' 精准
const pendingRecognizeId = ref(null)

function openImportMode() {
  if (p.busy) {
    return
  }
  recognizeMode.value = 'fast'
  modeAction.value = 'import'
  modeOpen.value = true
}
function openRecognizeMode(id) {
  if (p.busy) {
    return
  }
  hideRetryTip(id)
  recognizeMode.value = 'fast'
  pendingRecognizeId.value = id
  modeAction.value = 'recognize'
  modeOpen.value = true
}
function cancelMode() {
  modeOpen.value = false
  modeAction.value = ''
  pendingRecognizeId.value = null
}
async function confirmMode() {
  const action = modeAction.value
  const mode = recognizeMode.value
  const id = pendingRecognizeId.value
  cancelMode()
  if (action === 'import') {
    // 模板 ref 拿到的是 Ref，取 .value 才是 input 元素
    fileInput.value?.click()
  }
  else if (action === 'recognize' && id) {
    await p.recognize([id], mode)
  }
}
function retryRecognize(id) {
  openRecognizeMode(id)
}
async function pick(event) {
  const input = event.target
  const files = Array.from(input.files || [])
  input.value = ''
  await p.importFiles(files, recognizeMode.value)
}
</script>

<template>
  <Surface class="resource-panel">
    <input
      ref="fileInput"
      class="med-file-input"
      type="file"
      multiple
      accept="application/pdf,.pdf"
      aria-label="选择 PDF 文件"
      @change="pick"
    >
    <!-- 与「模型服务」页同一套 tab 交互：终审视角「待入库 / 已入库」，其他角色「待核对 / 已核对」 -->
    <div class="tabs ay-tabs med-list-tabs" role="tablist" aria-label="药品队列">
      <button
        v-for="tab in p.tabs"
        :key="tab.id"
        role="tab"
        type="button"
        :aria-selected="p.tab === tab.id"
        :tabindex="p.tab === tab.id ? 0 : -1"
        :class="{ active: p.tab === tab.id }"
        @click="p.switchTab(tab.id)"
      >
        {{ tab.label }}<span>{{ tabCount(tab) }}</span>
      </button>
    </div>
    <div class="table-toolbar">
      <div class="filters">
        <ConsoleSearch v-model="p.search" class="search-input" placeholder="药品名称 / 文件名" aria-label="搜索药品" />
        <!-- 状态筛选：商品部录入的「待核对」TAB、管理员的「待入库」TAB（识别失败需批量重试） -->
        <ConsoleSelect v-if="p.showStatusFilter" v-model="statusFilterModel" :options="statusOptions" placeholder="全部状态" aria-label="按识别状态筛选" clearable empty-value="" style="width: 128px" />
        <!-- 「全部节点」仅管理员可见：部门角色只看自己节点的数据，无需该筛选 -->
        <ConsoleSelect v-if="p.canFilterNode" v-model="nodeFilterModel" :options="nodeOptions" placeholder="全部节点" :aria-label="`按${nodeColumnLabel}筛选`" clearable empty-value="" style="width: 128px" />
        <!-- 导入时间区间（查询条件最后一项）：含首尾两天，按北京时间切日；与列表「导入时间」列同一字段 -->
        <ConsoleDate
          v-model="p.dateRange"
          class="date-range-control"
          type="dateRange"
          :placeholder="['导入起始日', '导入结束日']"
          aria-label="按导入时间筛选"
        />
      </div>
      <div class="ay-actions">
        <button class="ay-btn" type="button" :disabled="p.listLoading" aria-label="刷新药品列表" @click="p.refreshDrugs()">
          <Icon name="refresh" :class="{ spinning: p.listLoading }" />刷新
        </button>
        <!-- 批量重试：只要有状态筛选（商品部待核对 / 管理员待入库）就出现，无勾选项不可用；
             提交时只处理「待识别 / 识别失败」，其余勾选项自动跳过并提示 -->
        <button
          v-if="p.showRowSelect"
          class="ay-btn"
          type="button"
          :disabled="!p.retrySelectedCount || p.busy"
          :aria-label="`批量重试已选的 ${p.retrySelectedCount} 个药品`"
          @click="p.askRetrySelected()"
        >
          <Icon name="refresh" :class="{ spinning: p.busy }" />{{ p.busy ? '正在提交…' : `批量重试${p.retrySelectedCount ? `（${p.retrySelectedCount}）` : ''}` }}
        </button>
        <!-- 药品导出：仅 admin / it 角色可见；导出的是固定口径全量数据（与当前列表筛选无关），
             hover 用 tooltip 说口径，点击弹确认框说明范围与条数 -->
        <a-tooltip v-if="p.canExport" title="导出全部等待「IT部确认」的药品（已完成识别、未入库），与当前筛选无关">
          <button
            class="ay-btn"
            type="button"
            :disabled="p.exporting || p.exportPreparing"
            aria-label="导出药品数据"
            @click="p.askExport()"
          >
            <Icon name="download" />{{ p.exporting ? '正在导出…' : (p.exportPreparing ? '正在准备…' : '导出') }}
          </button>
        </a-tooltip>
        <!-- 导入 PDF：仅 admin / goods（商品部）角色可见（与后端导入权限校验同口径） -->
        <button v-if="p.canImport" class="ay-btn ay-btn-primary" type="button" :disabled="p.busy" @click="openImportMode">
          <Icon name="upload" />{{ p.busy ? '正在导入…' : '导入 PDF' }}
        </button>
      </div>
    </div>
    <div class="table-scroll">
      <table v-table-actions class="ay-table pharmacy-drug-table">
        <colgroup>
          <col v-if="p.showRowSelect" style="width: 44px">
          <col>
          <col style="width: 144px">
          <col style="width: 96px">
          <col v-if="p.showRecognizeState" style="width: 128px">
          <col style="width: 104px">
          <col v-if="p.showReviewTime" style="width: 132px">
          <col style="width: 260px">
        </colgroup>
        <thead>
          <tr>
            <th v-if="p.showRowSelect" class="med-check">
              <input
                type="checkbox"
                aria-label="选择本页药品"
                :checked="p.retryAllSelected"
                :indeterminate="p.retryPartiallySelected"
                :disabled="p.listLoading || !p.list.rows.length"
                @change="p.toggleAllRetry()"
              >
            </th>
            <th>药品名称</th>
            <th>导入时间</th>
            <th>文件页数</th>
            <th v-if="p.showRecognizeState">
              识别状态
            </th>
            <th>
              {{ nodeColumnLabel }}
            </th>
            <th v-if="p.showReviewTime">
              {{ timeColumnLabel }}
            </th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="drug in p.list.rows" :key="drug.id">
            <td v-if="p.showRowSelect" class="med-check">
              <input
                type="checkbox"
                :aria-label="`选择 ${drug.name}`"
                :checked="p.retrySelection.includes(drug.id)"
                @change="p.toggleRetry(drug.id)"
              >
            </td>
            <td>
              <strong>{{ drug.name }}</strong>
              <small class="med-file-name" :title="drug.fileName">{{ drug.fileName }}</small>
            </td>
            <td>
              {{ drug.createdAt || '—' }}
            </td>
            <td>{{ drug.pages }} 页</td>
            <!-- 识别状态只服务于首个审批节点「商品部录入」，其他角色（含管理员）不展示 -->
            <td v-if="p.showRecognizeState">
              <span class="med-status-cell">
                <span class="status" :class="statusTone(drug.status)"><i class="dot" />{{ drug.status }}</span>
                <!-- 待识别 / 识别失败的药品，在状态后直接给「重新识别」图标按钮 -->
                <a-tooltip
                  v-if="canRetry(drug)"
                  :open="retryTipId === drug.id"
                  title="重新识别"
                  placement="top"
                  :mouse-enter-delay="0"
                  :mouse-leave-delay="0"
                  @update:open="syncRetryTip(drug.id, $event)"
                >
                  <button
                    class="med-icon-btn"
                    type="button"
                    :disabled="p.busy"
                    :aria-label="`重新识别 ${drug.name}`"
                    @mouseenter="showRetryTip(drug.id)"
                    @mouseleave="hideRetryTip(drug.id)"
                    @click="retryRecognize(drug.id)"
                  >
                    <Icon name="refresh" :class="{ spinning: p.busy }" />
                  </button>
                </a-tooltip>
              </span>
            </td>
            <td>
              <span class="badge">{{ p.displayNode(drug.node) }}</span>
            </td>
            <td v-if="p.showReviewTime">
              <div class="review-time-cell">
                <!-- 无操作日志的历史药品回落到创建时间（导入记账上线前建档的数据） -->
                <span>{{ drug.lastActiveAt || '—' }}</span>
                <!-- 入口只看日志是否存在（reviewedAt）：历史回落时间没有记录，不展示入口以免点开空弹窗 -->
                <button v-if="drug.reviewedAt" class="ay-link" type="button" :aria-label="`操作记录 ${drug.name}`" @click="p.openReviewLogs(drug)">
                  操作记录
                </button>
              </div>
            </td>
            <td>
              <div class="review-row-actions">
                <button class="ay-link" type="button" :disabled="drug.status !== '已识别'" :aria-label="`字段核对 ${drug.name}`" @click="p.openReview(drug.id)">
                  字段核对
                </button>
                <button class="ay-link" type="button" :aria-label="`资料管理 ${drug.name}`" @click="p.openMaterials(drug.id)">
                  资料管理
                </button>
                <button v-if="canDelete(drug)" class="ay-link danger-text" type="button" :aria-label="`删除 ${drug.name}`" @click="p.askDeleteDrug(drug.id)">
                  删除
                </button>
              </div>
            </td>
          </tr>
          <!-- 空态与行同源：只看 rows，不看 total。两者若被不同响应写成不同值，
               会出现「有 4 行数据 + 底部提示没有符合条件的药品」的自相矛盾 -->
          <tr v-if="!p.list.rows.length">
            <td :colspan="colSpan" class="empty">
              {{
                p.listLoading
                  ? '加载中…'
                  : filtering
                    ? '没有符合条件的药品，调整或清空筛选条件后重试'
                    : p.storeMode
                      ? (p.tab === 'inStore' ? '当前还没有已入库的药品' : '没有待入库的药品')
                      : p.reviewedMode
                        ? '当前还没有核对通过的药品'
                        : p.canImport
                          ? '还没有药品，点击右上角「导入 PDF」上传首营资料'
                          : '还没有药品'
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <FrontPager
      :model-value="p.currentPage"
      :total="p.list.total"
      :size="p.size"
      label="药品"
      @update:model-value="p.goToPage($event)"
      @update:size="p.changePageSize($event)"
    />
    <!-- 导出确认：说明导出的是固定口径全量数据（与当前筛选/TAB/分页无关）+ 实时条数 -->
    <ConsoleDialog
      :open="p.exportConfirmOpen"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="确认导出"
      description="导出的是固定口径全量数据，与当前列表的筛选、TAB、分页无关。"
      :width="520"
      ok-text="开始导出"
      cancel-text="取消"
      :ok-button-props="{ disabled: !p.exportCount }"
      :confirm-loading="p.exporting"
      @ok="p.confirmExport()"
      @cancel="p.closeExportConfirm()"
    >
      <dl class="med-confirm-list">
        <div class="is-highlight">
          <dt>将导出</dt>
          <dd><strong>{{ p.exportCount }}</strong> 条 · 已完成识别、等待「IT部确认」、尚未入库</dd>
        </div>
        <div>
          <dt>不含</dt>
          <dd>已入库的药品；还没识别完成的（待识别 / 识别中 / 识别失败）；仍停在「商品部录入」「质检部复核」环节的药品</dd>
        </div>
        <div>
          <dt>导出列</dt>
          <dd>按管理员配置的「药品导出字段」生成，顺序与配置一致</dd>
        </div>
        <div>
          <dt>文件</dt>
          <dd>文件名自动带导出时间，如 药品导出_20261126153000.xlsx</dd>
        </div>
      </dl>
      <p class="med-confirm-ok">
        确认无误后点击「开始导出」，浏览器将直接保存文件。
      </p>
    </ConsoleDialog>
    <!-- 批量重试确认：先说明「将重试 N 个 / 将跳过 M 个」，确认后才提交；无可重试项时确认按钮禁用 -->
    <ConsoleDialog
      :open="p.retryConfirmOpen"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="确认批量重试"
      description="确认后将对可重试的药品重新提交识别任务，识别约需 10–20 分钟。"
      :width="480"
      ok-text="开始重试"
      cancel-text="取消"
      :ok-button-props="{ disabled: !p.retryPending.length }"
      @ok="p.confirmRetrySelected()"
      @cancel="p.closeRetryConfirm()"
    >
      <dl class="med-confirm-list">
        <div>
          <dt>将重试</dt>
          <dd>{{ p.retryPending.length }} 个（识别状态为「待识别 / 识别失败」）</dd>
        </div>
        <div>
          <dt>将跳过</dt>
          <dd>{{ p.retryPendingSkipped }} 个（识别中 / 已识别，不支持重复提交识别任务）</dd>
        </div>
      </dl>
      <p v-if="!p.retryPending.length" class="med-confirm-warn">
        所选药品均无需重试，不会提交任何请求。
      </p>
      <p v-else-if="p.retryPendingSkipped" class="med-confirm-warn">
        仅重试下述 {{ p.retryPending.length }} 个药品，被跳过的药品保持原状态不变。
      </p>
      <p v-else class="med-confirm-ok">
        所选药品均可重试，确认后将全部提交。
      </p>
      <!-- 将重试的药品名：条数多时限高滚动，避免弹窗被撑高 -->
      <ul v-if="p.retryPending.length" class="med-retry-list">
        <li v-for="item in p.retryPending" :key="item.id">
          {{ item.name }}
        </li>
      </ul>
    </ConsoleDialog>
    <ConsoleDialog
      :open="!!p.drugPendingDelete"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="删除药品"
      description="删除后该药品及其名下资料不再显示，且不可恢复。"
      :width="480"
      ok-text="确认删除"
      cancel-text="取消"
      :ok-button-props="{ danger: true }"
      @ok="p.confirmDeleteDrug()"
      @cancel="p.cancelDeleteDrug()"
    >
      <p class="pharmacy-dialog-text">
        确认删除「{{ p.drugPendingDelete?.name }}」？该药品及其名下资料将不再显示。
      </p>
    </ConsoleDialog>
    <ConsoleDialog
      :open="p.logsOpen"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      :title="p.logsDrug ? `操作记录 · ${p.logsDrug.name}` : '操作记录'"
      description="按操作时间倒序，可翻页查看全部历史。"
      :width="720"
      @cancel="p.closeReviewLogs()"
      @update:open="p.logsOpen = $event"
    >
      <div v-if="p.logsLoading && !p.logsRows.length" class="pharmacy-dialog-text">
        加载中…
      </div>
      <div v-else-if="!p.logsRows.length" class="pharmacy-dialog-text">
        暂无操作记录
      </div>
      <div v-else class="pharmacy-log-scroll">
        <table class="ay-table pharmacy-log-table">
          <colgroup>
            <col style="width: 22%">
            <col style="width: 20%">
            <col style="width: 22%">
            <col style="width: 36%">
          </colgroup>
          <thead>
            <tr>
              <th>操作人</th>
              <th>操作节点</th>
              <th>动作</th>
              <th>操作时间</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="log in p.logsRows" :key="log.id">
              <td>{{ log.operatorName }}</td>
              <td>
                <span class="badge">{{ p.displayNode(log.node) }}</span>
              </td>
              <td>
                <span class="status" :class="actionTone(log.action)"><i class="dot" />{{ log.actionLabel }}</span>
                <small v-if="log.comment" class="pharmacy-log-comment">{{ log.comment }}</small>
              </td>
              <td class="pharmacy-log-time">
                {{ log.time }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <FrontPager
        v-if="p.logsTotal"
        :model-value="p.logsPage"
        :total="p.logsTotal"
        :size="p.logsSize"
        label="记录"
        @update:model-value="p.goLogsPage($event)"
        @update:size="p.changeLogsPageSize($event)"
      />
      <template #footer>
        <button class="ay-btn ay-btn-primary" type="button" @click="p.closeReviewLogs()">
          关闭
        </button>
      </template>
    </ConsoleDialog>

    <!-- 识别模式选择：导入与重新识别共用，风格与删除确认弹窗一致 -->
    <ConsoleDialog
      :open="modeOpen"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="选择识别模式"
      description="快速模式使用自适应识别，精准模式使用精准识别；模式会写入本次识别提示词。"
      :width="480"
      :ok-text="modeAction === 'import' ? '选择文件' : '开始识别'"
      cancel-text="取消"
      @ok="confirmMode"
      @cancel="cancelMode"
    >
      <div class="med-radio-group" role="radiogroup" aria-label="识别模式">
        <label class="med-radio">
          <input type="radio" name="pharmacy-recognize-mode" value="fast" :checked="recognizeMode === 'fast'" @change="recognizeMode = 'fast'">快速（自适应）
        </label>
        <label class="med-radio">
          <input type="radio" name="pharmacy-recognize-mode" value="precise" :checked="recognizeMode === 'precise'" @change="recognizeMode = 'precise'">精准（精准识别）
        </label>
      </div>
    </ConsoleDialog>

    <!-- 导入前查重：命中同名时先告知将跳过哪些文件（服务端导入时仍会再查一次） -->
    <ConsoleDialog
      :open="p.importDuplicateOpen"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="有同名文件将被跳过"
      description="以下文件在药品台账里已有同名记录，导入时会跳过；需要重新导入请先删除原来那条（已入库的不可删）。"
      :width="480"
      ok-text="继续导入"
      cancel-text="取消"
      :ok-button-props="{ disabled: !importRestCount }"
      @ok="p.confirmImportWithDuplicates()"
      @cancel="p.cancelImportWithDuplicates()"
    >
      <dl class="med-confirm-list">
        <div class="is-highlight">
          <dt>将跳过</dt>
          <dd><strong>{{ p.importDuplicates.length }}</strong> 个文件</dd>
        </div>
        <div>
          <dt>继续导入</dt>
          <dd><strong>{{ importRestCount }}</strong> 个文件</dd>
        </div>
        <div>
          <dt>文件</dt>
          <dd>{{ importDuplicateNames }}</dd>
        </div>
      </dl>
      <p class="med-confirm-ok">
        {{ importRestCount ? '点击「继续导入」只处理其余文件。' : '没有可导入的文件，点击「取消」返回列表。' }}
      </p>
    </ConsoleDialog>
  </Surface>
</template>
