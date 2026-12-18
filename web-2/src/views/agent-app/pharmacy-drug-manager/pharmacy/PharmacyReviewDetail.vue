<script setup>
import { message } from 'ant-design-vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue'
import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue'
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue'
import FrontScope from '@/components/basic/front-scope/index.vue'
import Icon from '@/views/agent-app/pharmacy-drug-manager/components/shared/Icon.vue'
import Surface from '@/views/agent-app/pharmacy-drug-manager/components/shared/Surface.vue'
import { usePrototypeContext } from '../context.js'

const { pharmacy: p, storageKey } = usePrototypeContext()
const blank = value => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)

// ── 分组折叠状态 ──
const expandedGroups = ref(new Set())
const fieldSearch = ref('')
/**
 * all / missing / derived
 */
const filterMode = ref('all')
/** 字段筛选下拉（ConsoleSelect）选项 */
const filterOptions = [
  { label: '全部字段', value: 'all' },
  { label: '仅已识别', value: 'ok' },
  { label: '仅未识别', value: 'missing' },
  { label: '仅推导值', value: 'derived' },
]

// ── 布局：分栏宽度（可拖拽 + 按用户记忆）与专注模式 ──
/**
 * split 双栏 / pdf 只看原文 / fields 只看字段
 */
const viewMode = ref('split')
/** 右栏可拖拽区间：太窄字段挤成上下两行，太宽原文看不清，取 400–900 */
const SPLIT_MIN = 400
const SPLIT_MAX = 900
/** 左栏（原文）保底宽度，拖拽时不能把原文压没 */
const PDF_MIN = 340
/** null 表示用 CSS 的 clamp 默认值 */
const splitWidth = ref(readSplitWidth())
const splitStyle = computed(() => (splitWidth.value ? { '--med-form-width': `${splitWidth.value}px` } : {}))
const reviewClass = computed(() => ({
  'is-pdf-only': viewMode.value === 'pdf',
  'is-fields-only': viewMode.value === 'fields',
}))
/** 拖动过程中的容器矩形，避免每帧读取布局 */
let splitRect = null

function splitStorageKey() {
  return storageKey ? `${storageKey}-review-split` : ''
}
function readSplitWidth() {
  try {
    const key = splitStorageKey()
    const raw = key ? window.localStorage.getItem(key) : ''
    const value = raw ? Number(raw) : Number.NaN
    return Number.isFinite(value) && value >= SPLIT_MIN ? value : null
  }
  catch {
    return null
  }
}
function persistSplitWidth() {
  try {
    const key = splitStorageKey()
    if (!key) {
      return
    }
    if (splitWidth.value) {
      window.localStorage.setItem(key, String(splitWidth.value))
    }
    else {
      window.localStorage.removeItem(key)
    }
  }
  catch {
    /* 隐私模式下 localStorage 可能不可用，忽略即可 */
  }
}
/** 双击分隔条恢复自适应默认宽度 */
function resetSplitWidth() {
  splitWidth.value = null
  persistSplitWidth()
}

const toggleGroup = (id) => {
  if (expandedGroups.value.has(id)) {
    expandedGroups.value.delete(id)
  }
  else {
    expandedGroups.value.add(id)
  }
  expandedGroups.value = new Set(expandedGroups.value)
}

/**
 * ── 字段 OCR 状态 ──
 */
const fieldOcrStatus = (code) => {
  const ocr = p.current?.ocrFields?.[code]
  if (!ocr) {
    return 'missing'
  }
  return ocr.status
}

const statusLabel = { ok: '已识别', derived: '推导值', missing: '未识别' }

// ── 动态表单快照（字段表驱动：可见性/禁用/必填/选项由 resolveForm 联动求值） ──
const resolvedFields = computed(() => p.formResolved?.fields || [])

// ── 通过前确认弹窗（汇总节点与必填项） ──
const confirmOpen = ref(false)
const requiredFields = computed(() => resolvedFields.value.filter(field => field.visible && field.required && field.type !== 'switch'))
const requiredTotal = computed(() => requiredFields.value.length)
const requiredFilled = computed(() => requiredTotal.value - p.missing.length)
/** 有必填项未填时禁用确认按钮，避免提交后才提示 */
const okButtonProps = computed(() => ({ disabled: p.missing.length > 0 }))
async function submitApprove() {
  if (await p.approve()) {
    confirmOpen.value = false
  }
}

const groupLabelOf = (code) => {
  return p.formGroups.find(group => group.code === code)?.label || code
}

const dynamicGroups = computed(() => {
  const byGroup = new Map()
  for (const state of resolvedFields.value) {
    if (!state.visible) {
      continue
    }
    if (!byGroup.has(state.group)) {
      byGroup.set(state.group, { id: state.group, label: groupLabelOf(state.group), fields: [] })
    }
    byGroup.get(state.group).fields.push(state)
  }
  return [...byGroup.values()]
})

/** 字段的候选集原始配置（emptyText 等 resolveForm 快照不携带，从字段定义查） */
const fieldOptionsOf = code => p.fields.find(field => field.code === code)?.options || null

/** checkbox 多选切换：值为数组，按勾选状态增减 */
const toggleCheckbox = (field, value) => {
  const current = Array.isArray(p.valueOf(field.code)) ? [...p.valueOf(field.code)] : []
  const next = current.includes(value) ? current.filter(item => item !== value) : [...current, value]
  p.setValue(field.code, next)
}

// ── 筛选后的分组 ──
const filteredGroups = computed(() => {
  const kw = fieldSearch.value.trim().toLowerCase()
  return dynamicGroups.value.map((group) => {
    const fields = group.fields.filter((field) => {
      if (kw && !field.label.toLowerCase().includes(kw)) {
        return false
      }
      if (filterMode.value !== 'all' && fieldOcrStatus(field.code) !== filterMode.value) {
        return false
      }
      return true
    })
    return { ...group, fields }
  }).filter(group => group.fields.length > 0)
})

// ── PDF 页面图片（从后端获取每页 PNG URL） ──
const pageImages = computed(() => p.current?.pageImages || [])

// ── PDF 预览工具：缩放 / 旋转（默认 100% / 0°，不跨药品记忆） ──
const PDF_ZOOM_MIN = 0.5
const PDF_ZOOM_MAX = 2.5
const PDF_ZOOM_STEP = 0.1
const pdfZoom = ref(1)
const pdfRotation = ref(0)
/** 每页图片的原始宽高比（W/H），图片 @load 后记录，用于旋转后推算 frame 比例 */
const pageRatios = ref({})
const zoomPercent = computed(() => `${Math.round(pdfZoom.value * 100)}%`)

/** 记录图片真实宽高比 */
const onPageLoaded = (page, event) => {
  const { naturalWidth, naturalHeight } = event.target
  if (naturalWidth && naturalHeight) {
    pageRatios.value = { ...pageRatios.value, [page]: naturalWidth / naturalHeight }
  }
}
/** frame 尺寸：宽度随缩放、比例按旋转取原图或转置；用改宽度而非 transform，offset 值仍是真实布局值 */
const pageFrameStyle = (page) => {
  const ratio = pageRatios.value[page]
  const turned = pdfRotation.value % 180 !== 0
  return {
    width: `${pdfZoom.value * 100}%`,
    maxWidth: `${Math.round(820 * pdfZoom.value)}px`,
    aspectRatio: String(ratio ? (turned ? (1 / ratio) : ratio) : (turned ? 4 / 3 : 3 / 4)),
  }
}
/** 图片在 frame 内居中：0/180 铺满；90/270 互换宽高后旋转，恰好铺满旋转后的包围盒 */
const pageImageStyle = (page) => {
  const ratio = pageRatios.value[page]
  const rotation = pdfRotation.value
  if (rotation % 180 === 0 || !ratio) {
    return { width: '100%', height: '100%', transform: rotation ? `rotate(${rotation}deg)` : 'none' }
  }
  return { width: `${ratio * 100}%`, height: `${100 / ratio}%`, transform: `rotate(${rotation}deg)` }
}
/** bbox 是 PDF 原始页面坐标（0~1），页面旋转后按顺时针换算到显示坐标 */
const rotateBbox = ([x1, y1, x2, y2], rotation) => {
  switch (rotation) {
    case 90:
      return [1 - y2, x1, 1 - y1, x2]
    case 180:
      return [1 - x2, 1 - y2, 1 - x1, 1 - y1]
    case 270:
      return [y1, 1 - x2, y2, 1 - x1]
    default:
      return [x1, y1, x2, y2]
  }
}

// ── PDF 滚动容器 & 高亮定位 ──
/**
 * 滚动容器
 */
const pdfScroll = ref(null)
/** 内容是否溢出滚动区：决定光标形态与能否按住拖动（只在溢出时可拖） */
const pdfOverflow = ref(false)
/** 正在拖动平移中：切 grabbing 光标 */
const pdfPanning = ref(false)
/** 读实际尺寸刷新溢出标记（缩放 / 旋转 / 页图加载 / 窗口缩放后调用） */
const refreshPdfOverflow = () => {
  const el = pdfScroll.value
  if (!el) {
    pdfOverflow.value = false
    return
  }
  pdfOverflow.value = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
}
/**
 * 每页 frame 的 ref（页图外层定位盒）
 */
const pageRefs = ref([])
/**
 * 高亮框
 */
const highlightBox = ref(null)
const currentHighlight = ref(null)
/**
 * 程序滚动的时间戳
 */
let lastProgrammaticScroll = 0

/**
 * 计算元素相对于滚动容器内容区的绝对 offsetTop
 */
const getOffsetTopInContainer = (el, container) => {
  let top = 0
  let node = el
  while (node && node !== container) {
    top += node.offsetTop
    node = node.offsetParent
  }
  return top
}

/**
 * 计算元素相对于滚动容器内容区的绝对 offsetLeft（页面居中有左右留白，或放大后横向滚动时都需要）
 */
const getOffsetLeftInContainer = (el, container) => {
  let left = 0
  let node = el
  while (node && node !== container) {
    left += node.offsetLeft
    node = node.offsetParent
  }
  return left
}

const showHighlight = (bbox, page) => {
  if (!highlightBox.value || !pdfScroll.value) {
    return
  }
  const pageEl = pageRefs.value[page - 1]
  if (!pageEl) {
    return
  }

  const [x1, y1, x2, y2] = rotateBbox(bbox, pdfRotation.value)
  const pageTop = getOffsetTopInContainer(pageEl, pdfScroll.value)
  const pageLeft = getOffsetLeftInContainer(pageEl, pdfScroll.value)
  const pageWidth = pageEl.offsetWidth
  const pageHeight = pageEl.offsetHeight

  // AI 识别的 bbox 紧贴文字，四周各外扩 2px，视觉上留一点间隔
  const EXPAND = 2
  const left = pageLeft + x1 * pageWidth - EXPAND
  const top = pageTop + y1 * pageHeight - EXPAND
  const width = (x2 - x1) * pageWidth + EXPAND * 2
  const height = (y2 - y1) * pageHeight + EXPAND * 2

  const containerHeight = pdfScroll.value.clientHeight
  const containerWidth = pdfScroll.value.clientWidth
  const targetTop = Math.max(0, top - containerHeight / 2 + height / 2)
  // 放大后页面可能比容器宽，横向也居中滚过去，否则字段在可视区外
  const targetLeft = Math.max(0, left - containerWidth / 2 + width / 2)

  highlightBox.value.style.left = `${left}px`
  highlightBox.value.style.top = `${top}px`
  highlightBox.value.style.width = `${width}px`
  highlightBox.value.style.height = `${height}px`

  lastProgrammaticScroll = Date.now()
  pdfScroll.value.scrollTo({ top: targetTop, left: targetLeft, behavior: 'auto' })

  highlightBox.value.style.opacity = '1'
  currentHighlight.value = { bbox, page }
}

const hideHighlight = () => {
  if (!currentHighlight.value && (!highlightBox.value || highlightBox.value.style.opacity === '0')) {
    return
  }
  if (highlightBox.value) {
    highlightBox.value.style.opacity = '0'
  }
  currentHighlight.value = null
}

/** 缩放 / 旋转（联动隐藏高亮，放在 hideHighlight 之后避免前向引用） */
const setZoom = (next) => {
  const clamped = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(next * 10) / 10))
  if (clamped === pdfZoom.value) {
    return
  }
  pdfZoom.value = clamped
  hideHighlight()
  nextTick(refreshPdfOverflow)
}
const zoomIn = () => setZoom(pdfZoom.value + PDF_ZOOM_STEP)
const zoomOut = () => setZoom(pdfZoom.value - PDF_ZOOM_STEP)
const resetZoom = () => setZoom(1)
/** 旋转 90° 循环；旋转改的是版式尺寸，高亮需按新角度重算，先收起 */
const rotatePdf = () => {
  pdfRotation.value = (pdfRotation.value + 90) % 360
  hideHighlight()
  nextTick(refreshPdfOverflow)
}

/**
 * ── Ctrl/⌘ + 滚轮缩放：以光标所在点为锚点 ──
 * 裸滚轮保持原生翻页（不拦默认行为），只有按住 Ctrl/⌘ 才缩放。
 * 缩放改的是 frame 宽度（真实布局），所以缩放前后的 scrollWidth/scrollHeight 变化比例稳定，
 * 用同一相对位置反算 scrollLeft/Top，光标下的内容就不会跑。
 */
const onPdfWheel = (event) => {
  const el = pdfScroll.value
  if (!el || !event.deltaY || (!event.ctrlKey && !event.metaKey)) {
    return
  }
  // 必须无条件拦下：否则达到 50%/250% 边界后会退化成浏览器整页缩放
  // （macOS 触控板双指捏合也走 ctrlKey 的 wheel，这里一并接管）
  event.preventDefault()
  const before = pdfZoom.value
  const target = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round((before + (event.deltaY < 0 ? PDF_ZOOM_STEP : -PDF_ZOOM_STEP)) * 10) / 10))
  if (target === before) {
    return
  }
  const rect = el.getBoundingClientRect()
  const offsetX = event.clientX - rect.left
  const offsetY = event.clientY - rect.top
  // 光标点在内容中的相对位置（0~1），缩放前后保持不变
  const ratioX = (el.scrollLeft + offsetX) / (el.scrollWidth || 1)
  const ratioY = (el.scrollTop + offsetY) / (el.scrollHeight || 1)
  setZoom(target)
  nextTick(() => {
    const scroller = pdfScroll.value
    if (!scroller) {
      return
    }
    scroller.scrollLeft = ratioX * scroller.scrollWidth - offsetX
    scroller.scrollTop = ratioY * scroller.scrollHeight - offsetY
  })
}

/** 拖动平移：位移小于 3px 视为点击，超过才接管滚动，避免误伤右栏点击与折叠按钮 */
const PDF_PAN_THRESHOLD = 3
let panOrigin = null
const onPdfPointerDown = (event) => {
  const el = pdfScroll.value
  if (!el || !pdfOverflow.value || event.pointerType !== 'mouse' || event.button !== 0) {
    return
  }
  panOrigin = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }
  el.setPointerCapture(event.pointerId)
}
const onPdfPointerMove = (event) => {
  const el = pdfScroll.value
  if (!panOrigin || !el || event.pointerId !== panOrigin.id) {
    return
  }
  const dx = event.clientX - panOrigin.x
  const dy = event.clientY - panOrigin.y
  if (!panOrigin.moved) {
    if (Math.hypot(dx, dy) < PDF_PAN_THRESHOLD) {
      return
    }
    panOrigin.moved = true
    pdfPanning.value = true
  }
  el.scrollLeft = panOrigin.left - dx
  el.scrollTop = panOrigin.top - dy
}
const endPdfPan = (event) => {
  const el = pdfScroll.value
  const id = panOrigin?.id
  if (el && id !== undefined && event.pointerId === id && el.hasPointerCapture(id)) {
    el.releasePointerCapture(id)
  }
  panOrigin = null
  pdfPanning.value = false
}

/**
 * 页图加载完才有真实宽高比，frame 高度随之变化，重新判断是否需要拖动
 * （watch 放在 refreshPdfOverflow 之后，避免前向引用）
 */
watch(() => pageImages.value.map(img => pageRatios.value[img.page] ?? 0).join(','), () => {
  nextTick(refreshPdfOverflow)
})

/**
 * 字段聚焦时定位（放在高亮方法之后，避免前向引用）
 */
const focusField = (code) => {
  const ocr = p.current?.ocrFields?.[code]
  if (!ocr || !ocr.page || !ocr.bbox) {
    hideHighlight()
    return
  }
  nextTick(() => showHighlight(ocr.bbox, ocr.page))
}

/**
 * 已入库（只读）时控件被 disabled 无法聚焦，用整行点击补充定位；
 * 其他节点保持原有 focus 定位行为不变。
 */
const onFieldRowClick = (code) => {
  if (!p.canOperate) {
    focusField(code)
  }
}

const onPdfScroll = () => {
  if (Date.now() - lastProgrammaticScroll < 200) {
    return
  }
  hideHighlight()
}

/**
 * ── 分栏拖拽与专注模式（放在 highlight 方法之后，避免前向引用） ──
 */
function applySplitWidth(next) {
  splitWidth.value = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, Math.round(next)))
  // 高亮框是 px 绝对定位，分栏宽度变化后会错位，先隐藏，点字段时重新定位
  hideHighlight()
}
function onSplitterDown(event) {
  const container = event.currentTarget.parentElement
  if (viewMode.value !== 'split' || !container) {
    return
  }
  event.preventDefault()
  splitRect = container.getBoundingClientRect()
  const move = (moveEvent) => {
    if (!splitRect) {
      return
    }
    // 至少给左栏留 PDF_MIN，右栏上限 SPLIT_MAX
    const max = Math.max(SPLIT_MIN, splitRect.width - PDF_MIN)
    applySplitWidth(Math.min(max, splitRect.right - moveEvent.clientX))
  }
  const up = () => {
    splitRect = null
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    persistSplitWidth()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
function onSplitterKey(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
    return
  }
  event.preventDefault()
  const current = splitWidth.value ?? event.currentTarget.parentElement?.querySelector('.med-form')?.offsetWidth ?? 400
  applySplitWidth(event.key === 'ArrowLeft' ? current + 16 : current - 16)
  persistSplitWidth()
}
function onReviewKeydown(event) {
  if (event.key === 'Escape' && viewMode.value !== 'split') {
    viewMode.value = 'split'
  }
}
// ── 面板折叠：按钮在各自面板标题行内，双栏时收起自己，单栏时恢复双栏（不会回不去） ──
/** 原文面板：双栏 → 只看字段；只看原文 → 恢复双栏 */
const togglePdfPanel = () => {
  viewMode.value = viewMode.value === 'split' ? 'fields' : 'split'
}
/** 字段面板：双栏 → 只看原文；只看字段 → 恢复双栏 */
const toggleFieldsPanel = () => {
  viewMode.value = viewMode.value === 'split' ? 'pdf' : 'split'
}

// ── 全屏（只铺满「原文 + 字段」两栏区域，页头与菜单不在全屏内） ──
const reviewRoot = ref(null)
const isFullscreen = ref(false)
function syncFullscreen() {
  isFullscreen.value = document.fullscreenElement === reviewRoot.value
    || document.webkitFullscreenElement === reviewRoot.value
}
async function toggleFullscreen() {
  const el = reviewRoot.value
  if (!el) {
    return
  }
  const active = document.fullscreenElement || document.webkitFullscreenElement
  try {
    if (active === el) {
      if (document.exitFullscreen) {
        await document.exitFullscreen()
      }
      else {
        document.webkitExitFullscreen()
      }
      return
    }
    const request = el.requestFullscreen || el.webkitRequestFullscreen
    if (!request) {
      message.info('当前浏览器不支持全屏')
      return
    }
    await request.call(el)
  }
  catch {
    message.info('全屏未生效，请检查浏览器权限')
  }
}
/** 全屏时把下拉弹层与确认弹窗挂进全屏元素：它们默认挂在 body，全屏下会被挡在外面 */
const overlayContainer = () => (isFullscreen.value && reviewRoot.value ? reviewRoot.value : document.body)
/** 窗口尺寸变化后高亮框会错位，直接隐藏；滚动区尺寸也变了，重算能否拖动 */
const onWindowResize = () => {
  hideHighlight()
  refreshPdfOverflow()
}
onMounted(() => {
  window.addEventListener('keydown', onReviewKeydown)
  window.addEventListener('resize', onWindowResize)
  document.addEventListener('fullscreenchange', syncFullscreen)
  document.addEventListener('webkitfullscreenchange', syncFullscreen)
  nextTick(refreshPdfOverflow)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onReviewKeydown)
  window.removeEventListener('resize', onWindowResize)
  document.removeEventListener('fullscreenchange', syncFullscreen)
  document.removeEventListener('webkitfullscreenchange', syncFullscreen)
  // 离开页面时不要留下全屏状态
  if (isFullscreen.value) {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {})
    }
    else {
      document.webkitExitFullscreen()
    }
  }
})

// 切换药品时重置（默认展开第一个分组）
watch(() => p.currentId, () => {
  expandedGroups.value = new Set()
  fieldSearch.value = ''
  filterMode.value = 'all'
  currentHighlight.value = null
  if (highlightBox.value) {
    highlightBox.value.style.opacity = '0'
  }
  if (pdfScroll.value) {
    pdfScroll.value.scrollTop = 0
    pdfScroll.value.scrollLeft = 0
  }
  pageRefs.value = []
  // 预览工具不跨药品记忆：换药品回到默认 100% / 0°
  pdfZoom.value = 1
  pdfRotation.value = 0
  pageRatios.value = {}
  pdfPanning.value = false
  nextTick(refreshPdfOverflow)
})

// 首个分组默认展开
watch(dynamicGroups, (groups) => {
  if (groups.length && expandedGroups.value.size === 0) {
    expandedGroups.value = new Set([groups[0].id])
  }
}, { immediate: true })
</script>

<template>
  <template v-if="p.current">
    <!-- 页头在面板外：返回链接 + 标题行（名称 / 节点 / 审核进度 + 上一个、下一个） -->
    <div class="med-detail-head">
      <button class="ay-link med-back" type="button" @click="p.backToList()">
        ← 返回药品列表
      </button>
      <div class="med-detail-head-row">
        <div class="med-detail-head-main">
          <h2>{{ p.current.name }}</h2>
          <!-- 节点不能只留节点名：带 label 说明，避免与「进度」混淆 -->
          <span class="med-node-tag">
            <span class="med-node-tag-label">当前节点</span>
            <span class="badge">{{ p.displayNode(p.current.node) }}</span>
          </span>
          <span class="muted">流程进度 {{ p.nodeIndex + 1 }} / {{ p.nodes.length }}</span>
        </div>
        <div class="ay-actions">
          <!-- 全屏：只铺满两栏核对区域，页头隐藏；Esc 或钮内浮钮退出 -->
          <button
            class="ay-btn ay-btn-small med-head-icon-btn"
            type="button"
            :title="isFullscreen ? '退出全屏（Esc）' : '全屏核对'"
            :aria-label="isFullscreen ? '退出全屏' : '全屏核对'"
            :aria-pressed="isFullscreen"
            @click="toggleFullscreen"
          >
            <Icon :name="isFullscreen ? 'shrink' : 'expand'" /><span>{{ isFullscreen ? '退出全屏' : '全屏' }}</span>
          </button>
          <button class="ay-btn ay-btn-small" type="button" :disabled="!p.canPrev" @click="p.prev()">
            上一个
          </button>
          <button class="ay-btn ay-btn-small" type="button" :disabled="!p.canNext" @click="p.next()">
            下一个
          </button>
        </div>
      </div>
    </div>
    <div ref="reviewRoot" class="med-review" :class="reviewClass" :style="splitStyle">
      <!-- 全屏时的退出入口（页头在全屏外，会随全屏一起隐藏） -->
      <button v-if="isFullscreen" class="med-fullscreen-exit" type="button" title="退出全屏（Esc）" @click="toggleFullscreen">
        <Icon name="shrink" />退出全屏
      </button>
      <!-- 左栏：PDF 原文预览 -->
      <Surface class="med-pdf-viewer">
        <div class="med-pdf-head" :class="{ 'is-solo': viewMode === 'pdf' }">
          <!-- 面板左上角：相对标题行绝对定位，垂直居中且不参与行内排版 -->
          <button
            class="med-panel-toggle"
            type="button"
            :title="viewMode === 'split' ? '收起原文，只看字段' : '恢复双栏（原文 + 字段）'"
            :aria-label="viewMode === 'split' ? '收起原文，只看字段' : '恢复双栏'"
            @click="togglePdfPanel"
          >
            <Icon name="chevronLeft" />
          </button>
          <h3>原文预览</h3>
          <div class="med-pdf-meta">
            <span class="med-pdf-file" :title="p.current.fileName">{{ p.current.fileName }}</span>
            <span v-if="p.current.pages" class="muted">共 {{ p.current.pages }} 页</span>
          </div>
          <!-- 原文预览工具：缩放、适应宽度（100%）、旋转 -->
          <div class="med-pdf-tools" role="group" aria-label="原文预览工具">
            <button class="med-pdf-tool" type="button" title="缩小" aria-label="缩小" :disabled="pdfZoom <= PDF_ZOOM_MIN" @click="zoomOut">
              <Icon name="minus" />
            </button>
            <button class="med-pdf-tool med-pdf-zoom" type="button" title="适应宽度（恢复 100%）" aria-label="适应宽度，恢复 100%" @click="resetZoom">
              {{ zoomPercent }}
            </button>
            <button class="med-pdf-tool" type="button" title="放大" aria-label="放大" :disabled="pdfZoom >= PDF_ZOOM_MAX" @click="zoomIn">
              <Icon name="plus" />
            </button>
            <button class="med-pdf-tool" type="button" title="顺时针旋转 90°" aria-label="顺时针旋转 90 度" @click="rotatePdf">
              <Icon name="rotate" />
            </button>
          </div>
        </div>
        <div
          ref="pdfScroll"
          class="med-pdf-body"
          :class="{ 'is-pannable': pdfOverflow, 'is-panning': pdfPanning }"
          @scroll="onPdfScroll"
          @wheel="onPdfWheel"
          @pointerdown="onPdfPointerDown"
          @pointermove="onPdfPointerMove"
          @pointerup="endPdfPan"
          @pointercancel="endPdfPan"
        >
          <div v-if="pageImages.length" class="med-pdf-pages" :class="{ 'is-zoomed': pdfZoom > 1 }">
            <div
              v-for="img in pageImages"
              :key="img.page"
              :ref="el => { if (el) pageRefs[img.page - 1] = el }"
              class="med-pdf-page-frame"
              :style="pageFrameStyle(img.page)"
            >
              <img
                :src="img.url"
                class="med-pdf-page"
                :style="pageImageStyle(img.page)"
                :alt="`第 ${img.page} 页`"
                draggable="false"
                @load="onPageLoaded(img.page, $event)"
              >
            </div>
          </div>
          <div v-else class="med-pdf-placeholder">
            <p class="muted">
              该药品未关联 PDF 原文
            </p>
          </div>
          <!-- 高亮覆盖层 -->
          <div ref="highlightBox" class="med-pdf-highlight" />
        </div>
      </Surface>

      <!-- 分栏：拖动改宽度，双击复位，键盘左右微调 -->
      <div
        class="med-splitter"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整原文与字段两栏宽度"
        title="拖动调整两栏宽度，双击恢复默认"
        tabindex="0"
        @pointerdown="onSplitterDown"
        @keydown="onSplitterKey"
        @dblclick="resetSplitWidth"
      />

      <!-- 右栏：字段核对（分组折叠，动态表单） -->
      <Surface class="med-form">
        <!-- 面板首行：搜索 + 字段筛选；折叠按钮相对该行绝对定位，与控件垂直居中对齐 -->
        <div class="med-form-tools" :class="{ 'is-solo': viewMode === 'fields' }">
          <ConsoleSearch v-model="fieldSearch" class="search-input" placeholder="搜索字段名称" aria-label="搜索字段" />
          <ConsoleSelect v-model="filterMode" :options="filterOptions" aria-label="字段筛选" :get-popup-container="overlayContainer" style="width: 124px" />
          <button
            class="med-panel-toggle"
            type="button"
            :title="viewMode === 'split' ? '收起字段，只看原文' : '恢复双栏（原文 + 字段）'"
            :aria-label="viewMode === 'split' ? '收起字段，只看原文' : '恢复双栏'"
            @click="toggleFieldsPanel"
          >
            <Icon name="chevron" />
          </button>
        </div>
        <div class="med-form-body">
          <div v-for="group in filteredGroups" :key="group.id" class="med-field-group">
            <button class="med-group-header" @click="toggleGroup(group.id)">
              <span class="med-group-arrow" :class="{ expanded: expandedGroups.has(group.id) }">▶</span>
              <span class="med-group-label">{{ group.label }}</span>
              <span class="badge">{{ group.fields.filter(f => !blank(p.valueOf(f.code))).length }} / {{ group.fields.length }}</span>
            </button>
            <div v-if="expandedGroups.has(group.id)" class="med-group-body">
              <div v-for="field in group.fields" :key="field.code" class="med-form-row" :class="{ error: field.required && blank(p.valueOf(field.code)) }" @click="onFieldRowClick(field.code)">
                <label :for="`med-field-${field.code}`" @click="focusField(field.code)">
                  <i class="med-ocr-dot" :class="fieldOcrStatus(field.code)" :title="statusLabel[fieldOcrStatus(field.code)]" />
                  {{ field.label }}<b v-if="field.required" aria-hidden="true">*</b>
                </label>
                <!-- input：普通输入框（props.textarea 时为文本域） -->
                <textarea
                  v-if="field.type === 'input' && field.props.textarea"
                  :id="`med-field-${field.code}`"
                  :value="p.valueOf(field.code) ?? ''"
                  :disabled="!p.canOperate || field.disabled"
                  :rows="field.props.rows || 3"
                  :maxlength="field.props.maxlength"
                  :placeholder="field.placeholder || '请输入'"
                  @input="p.setValue(field.code, $event.target.value)"
                  @focus="focusField(field.code)"
                />
                <input
                  v-else-if="field.type === 'input'"
                  :id="`med-field-${field.code}`"
                  :value="p.valueOf(field.code) ?? ''"
                  :disabled="!p.canOperate || field.disabled"
                  :maxlength="field.props.maxlength"
                  :placeholder="field.placeholder || '请输入'"
                  @input="p.setValue(field.code, $event.target.value)"
                  @focus="focusField(field.code)"
                >
                <!-- inputNumber：数字输入（前后缀展示） -->
                <span v-else-if="field.type === 'inputNumber'" class="med-number-wrap">
                  <input
                    :id="`med-field-${field.code}`"
                    type="number"
                    :value="p.valueOf(field.code) ?? ''"
                    :disabled="!p.canOperate || field.disabled"
                    :min="field.props.min"
                    :max="field.props.max"
                    :step="field.props.precision === 0 ? 1 : undefined"
                    :placeholder="field.placeholder || '请输入数字'"
                    @input="p.setValue(field.code, $event.target.value === '' ? null : Number($event.target.value))"
                    @focus="focusField(field.code)"
                  >
                  <small v-if="field.props.addonAfter" class="muted">{{ field.props.addonAfter }}</small>
                </span>
                <!-- select：静态/远程候选集（远程懒加载，pending 显示加载中）；
                     用 ConsoleSelect 对齐业务基础数据页的标签筛选器：可搜索、单选、可清空 -->
                <span v-else-if="field.type === 'select'" class="med-select-wrap" @click="focusField(field.code)">
                  <ConsoleSelect
                    :id="`med-field-${field.code}`"
                    class="med-field-select"
                    :model-value="p.valueOf(field.code) ?? ''"
                    :options="field.options || []"
                    :disabled="!p.canOperate || field.disabled"
                    :placeholder="field.pending ? '加载中…' : (field.options?.length ? (field.placeholder || '请选择') : (fieldOptionsOf(field.code)?.emptyText || '暂无可选项'))"
                    :aria-label="field.label"
                    :clearable="field.props.allowClear !== false"
                    dropdown-class-name="console-select-dropdown"
                    :get-popup-container="overlayContainer"
                    empty-value=""
                    searchable
                    @update:model-value="value => p.setValue(field.code, value ?? '')"
                  />
                </span>
                <!-- radio：单选组 -->
                <div v-else-if="field.type === 'radio'" class="med-radio-group" role="radiogroup" :aria-label="field.label">
                  <label v-for="option in field.options || []" :key="String(option.value)" class="med-radio" :class="{ button: field.props.optionType === 'button' }">
                    <input type="radio" :name="`med-field-${field.code}`" :value="option.value" :checked="p.valueOf(field.code) === option.value" :disabled="!p.canOperate || field.disabled" @change="p.setValue(field.code, option.value)">{{ option.label }}
                  </label>
                </div>
                <!-- checkbox：多选组（值为数组） -->
                <div v-else-if="field.type === 'checkbox'" class="med-radio-group" role="group" :aria-label="field.label">
                  <label v-for="option in field.options || []" :key="String(option.value)" class="med-radio">
                    <input type="checkbox" :value="option.value" :checked="(p.valueOf(field.code) || []).includes(option.value)" :disabled="!p.canOperate || field.disabled" @change="toggleCheckbox(field, option.value)">{{ option.label }}
                  </label>
                </div>
                <!-- switch：开关（旧字段口径兼容布尔/文本） -->
                <button v-else-if="field.type === 'switch'" class="med-switch" role="switch" :aria-checked="p.valueOf(field.code) === true" :disabled="!p.canOperate || field.disabled" :aria-label="field.label" @click="p.setValue(field.code, !(p.valueOf(field.code) === true))">
                  <i /><span>{{ field.props.checkedChildren && field.props.unCheckedChildren ? (p.valueOf(field.code) === true ? field.props.checkedChildren : field.props.unCheckedChildren) : (p.valueOf(field.code) === true ? '是' : '否') }}</span>
                </button>
                <!-- 未知类型退化方输入框 -->
                <input v-else :id="`med-field-${field.code}`" :value="p.valueOf(field.code) ?? ''" :disabled="!p.canOperate || field.disabled" :placeholder="field.placeholder || '请输入'" @input="p.setValue(field.code, $event.target.value)" @focus="focusField(field.code)">
              </div>
            </div>
          </div>
          <p v-if="!filteredGroups.length" class="muted med-form-hint">
            {{ p.fields.length ? '没有符合条件的字段' : '该药品暂无字段（识别后自动生成表单）' }}
          </p>
          <p v-if="p.missing.length" class="med-form-hint" role="status">
            还有 {{ p.missing.length }} 个必填字段未填写：{{ p.missing.join('、') }}
          </p>
        </div>
        <div class="med-form-footer">
          <span class="muted">{{ p.lastSaved || (p.canOperate ? (p.current?.node === 'it' ? `${p.displayNode('it')}可做字段核对，无需再审批` : `通过后流转至${p.displayNode(p.nextNode)}`) : (p.current?.node === 'stored' ? '已入库，审核流程结束' : `当前节点为「${p.current ? p.displayNode(p.current.node) : ''}」，需该节点角色操作`)) }}</span>
          <div>
            <button class="ay-btn" type="button" :disabled="!p.canOperate" @click="p.saveDraft()">
              暂存
            </button>
            <!-- 通过前确认：汇总当前节点与必填项，确认后才提交审批 -->
            <button v-if="p.canPass" class="ay-btn ay-btn-primary" type="button" :disabled="!p.canOperate" @click="confirmOpen = true">
              通过
            </button>
          </div>
        </div>
      </Surface>
    </div>
    <ConsoleDialog
      :open="confirmOpen"
      :get-container="overlayContainer"
      wrap-class-name="workflow-dialog pharmacy-dialog"
      title="确认通过"
      description="确认后字段内容将提交，并按审核节点流转到下一环节。"
      :width="480"
      ok-text="确认通过"
      cancel-text="取消"
      :ok-button-props="okButtonProps"
      :confirm-loading="p.approving"
      @ok="submitApprove()"
      @cancel="confirmOpen = false"
    >
      <FrontScope class="workflow-surface">
        <dl class="med-confirm-list">
          <div>
            <dt>药品</dt>
            <dd>{{ p.current.name }}</dd>
          </div>
          <div>
            <dt>当前节点</dt>
            <dd>{{ p.displayNode(p.current.node) }}</dd>
          </div>
          <div>
            <dt>流转去向</dt>
            <dd>{{ p.nextNode ? p.displayNode(p.nextNode) : '流程结束' }}</dd>
          </div>
          <div>
            <dt>必填项</dt>
            <dd>{{ requiredFilled }} / {{ requiredTotal }} 已填写</dd>
          </div>
        </dl>
        <p v-if="p.missing.length" class="med-confirm-warn">
          还有 {{ p.missing.length }} 个必填字段未填写：{{ p.missing.join('、') }}
        </p>
        <p v-else class="med-confirm-ok">
          必填项已全部填写，可以提交。
        </p>
      </FrontScope>
    </ConsoleDialog>
  </template>
</template>

<style scoped>
/* 已入库（只读）时禁用控件不吞事件：点击穿透到字段行，触发原文定位高亮 */
.med-form-row :disabled {
  pointer-events: none;
}
</style>
