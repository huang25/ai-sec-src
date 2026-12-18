<script setup lang="ts">
import VueOfficeDocx from '@vue-office/docx'
import { ref, watch } from 'vue'
import '@vue-office/docx/lib/index.css'

const props = defineProps<{ src: string, label?: string }>()
const rendering = ref(true)
const failed = ref(false)
watch(() => props.src, () => {
  rendering.value = true
  failed.value = false
}, { immediate: true })
function onError() {
  rendering.value = false
  failed.value = true
}
</script>

<template>
  <section class="ds-preview-body">
    <p v-if="failed" class="ds-alert" role="alert">预览加载失败。请刷新获取最新地址，或下载文档后用 Word 核对。</p>
    <p v-else-if="rendering" class="ds-note ds-preview-loading" role="status">正在加载文档预览…</p>
    <div class="ds-docx-viewer">
      <VueOfficeDocx
        v-if="src"
        :key="src"
        :src="src"
        @rendered="rendering = false"
        @error="onError"
      />
    </div>
  </section>
</template>
