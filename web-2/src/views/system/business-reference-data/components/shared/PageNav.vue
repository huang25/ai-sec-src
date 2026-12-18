<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: Number, default: 1 },
  total: { type: Number, default: 0 },
  size: { type: Number, default: 10 },
  label: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'update:size'])

const pages = computed(() => Math.max(1, Math.ceil((props.total || 0) / (props.size || 1))))
const current = computed(() => Math.min(Math.max(1, props.modelValue || 1), pages.value))

// 页码输入框直接复用当前页码数字，聚焦即可改写
const draft = ref(String(current.value))
const editing = ref(false)

watch(current, (value) => {
  if (!editing.value) {
    draft.value = String(value)
  }
})

function clamp(page) {
  const value = Number.parseInt(page, 10)
  if (!Number.isFinite(value)) {
    return null
  }
  return Math.min(Math.max(1, value), pages.value)
}

function jump(page) {
  const target = clamp(page)
  if (target === null) {
    draft.value = String(current.value)
    return
  }
  draft.value = String(target)
  if (target !== current.value) {
    emit('update:modelValue', target)
  }
}

function onFocus(event) {
  editing.value = true
  event.target.select()
}

/**
 * 统一由 blur 提交，避免回车与失焦各提交一次导致重复请求
 */
function commit() {
  editing.value = false
  jump(draft.value)
}

function onEnter(event) {
  event.target.blur()
}

function onEsc(event) {
  editing.value = false
  draft.value = String(current.value)
  event.target.blur()
}

function onSizeChange(event) {
  emit('update:size', Number(event.target.value))
  emit('update:modelValue', 1)
}
</script>

<template>
  <div class="table-footer review-pagination">
    <span>共 {{ total }} 条记录</span><div>
      <select
        :aria-label="`${label}每页条数`"
        :value="size"
        @change="onSizeChange"
      >
        <option :value="5">
          5 条 / 页
        </option><option :value="10">
          10 条 / 页
        </option><option :value="20">
          20 条 / 页
        </option><option :value="50">
          50 条 / 页
        </option><option :value="100">
          100 条 / 页
        </option>
      </select><button
        class="ay-btn ay-btn-small"
        :aria-label="`${label}首页`"
        title="首页"
        :disabled="current <= 1"
        @click="jump(1)"
      >
        首页
      </button><button
        class="ay-btn ay-btn-small"
        :aria-label="`${label}上一页`"
        :disabled="current <= 1"
        @click="jump(current - 1)"
      >
        上一页
      </button><span class="pager-jump">
        <input
          v-model="draft"
          class="pager-jump-input"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          :aria-label="`${label}当前页码，可直接输入跳转`"
          title="输入页码后回车跳转"
          :style="{ width: `calc(${Math.max(2, String(draft || '').length)}ch + 16px)` }"
          @focus="onFocus"
          @blur="commit"
          @keydown.enter.prevent="onEnter"
          @keydown.esc.prevent="onEsc"
        >
        <span class="pager-jump-total">/ {{ pages }}</span>
      </span><button
        class="ay-btn ay-btn-small"
        :aria-label="`${label}下一页`"
        :disabled="current >= pages"
        @click="jump(current + 1)"
      >
        下一页
      </button><button
        class="ay-btn ay-btn-small"
        :aria-label="`${label}尾页`"
        title="尾页"
        :disabled="current >= pages"
        @click="jump(pages)"
      >
        尾页
      </button>
    </div>
  </div>
</template>

<style scoped>
.pager-jump {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pager-jump-input {
  min-width: 40px;
  min-height: 30px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  transition:
    border-color 0.15s,
    background-color 0.15s;
}

.pager-jump-input:hover {
  border-color: #dce5f2;
  background: #fbfdff;
}

.pager-jump-input:focus {
  border-color: var(--ay-action, #1366ec);
  background: #fff;
  outline: none;
}

.pager-jump-total {
  white-space: nowrap;
}
</style>
