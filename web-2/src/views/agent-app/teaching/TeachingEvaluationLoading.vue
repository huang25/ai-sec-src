<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { AnimationItem } from 'lottie-web'
import animationData from '@/assets/images/teaching/evaluation-loading.json'
import fallback from '@/assets/images/teaching/figma/course-processing.svg'

withDefaults(defineProps<{ size?: number }>(), { size: 17 })

const container = ref<HTMLElement>()
const failed = ref(false)
let animation: AnimationItem | undefined
let disposed = false
function updateVisibility() {
  if (document.hidden) animation?.pause()
  else animation?.play()
}
onMounted(async () => {
  try {
    const { default: lottie } = await import('lottie-web')
    if (disposed || !container.value) return
    animation = lottie.loadAnimation({
      container: container.value,
      renderer: 'svg',
      loop: true,
      autoplay: true,
      animationData: JSON.parse(JSON.stringify(animationData)),
      rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
    })
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)
  } catch {
    if (!disposed) failed.value = true
  }
})
onBeforeUnmount(() => {
  disposed = true
  document.removeEventListener('visibilitychange', updateVisibility)
  animation?.destroy()
})
</script>

<template>
  <span class="teach-evaluation-loading" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <img v-if="failed" :src="fallback" alt="" width="17" height="17" />
    <span v-else ref="container" class="teach-evaluation-loading-player" />
  </span>
</template>

<style scoped>
.teach-evaluation-loading { display: inline-flex; flex: none; align-items: center; justify-content: center; }
.teach-evaluation-loading-player { display: inline-flex; flex: none; width: 100%; height: 100%; }
</style>
