<script setup>
import { onMounted, ref } from 'vue'

defineProps({ title: String, wide: { type: Boolean, default: true } })
const emit = defineEmits(['close'])
const el = ref()
onMounted(() => el.value.showModal())
</script>

<template>
  <Teleport to="body">
    <dialog ref="el" class="modal ds-dialog ay-page console-v02" :class="{ wide }" :aria-label="title" @cancel.prevent="emit('close')" @click="e => e.target === el && emit('close')">
      <header class="ds-dialog-heading">
        <h2>{{ title }}</h2>
        <button type="button" class="ds-dialog-close" aria-label="关闭弹窗" @click="emit('close')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div class="ds-dialog-body"><slot /></div>
      <footer v-if="$slots.footer" class="ds-dialog-footer"><slot name="footer" /></footer>
    </dialog>
  </Teleport>
</template>
