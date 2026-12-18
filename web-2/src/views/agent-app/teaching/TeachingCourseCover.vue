<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { teachingAgentApi, type TeachingTaskRecord } from '@/api/backend/api/teachingAgent'
import placeholder from '@/assets/images/teaching/course-cover-placeholder.png'

const props = defineProps<{ task: TeachingTaskRecord; sourceUrl?: string }>()
const root = ref<HTMLElement>()
const mediaUrl = ref('')
const ready = ref(false)
const failed = ref(false)
let disposed = false
let requested = false
let observer: IntersectionObserver | undefined
let timer: ReturnType<typeof setTimeout> | undefined

function fail() {
  failed.value = true
  mediaUrl.value = ''
  if (timer) clearTimeout(timer)
}
async function loadCover() {
  if (requested || props.task.mediaType !== 'video') return
  requested = true
  timer = setTimeout(fail, 15000)
  try {
    // 使用现有鉴权详情接口获取短期媒体地址，不暴露对象存储路径。
    const detail = props.sourceUrl !== undefined ? { mediaUrl: props.sourceUrl } : await teachingAgentApi.detail(props.task.id)
    if (disposed || failed.value) return
    if (detail.mediaUrl) mediaUrl.value = detail.mediaUrl
    else fail()
  } catch {
    if (!disposed) fail()
  }
}
function seekFirstFrame(event: Event) {
  // 微小 seek 触发浏览器解码首帧，不自动播放或加载整段课程。
  const video = event.target as HTMLVideoElement
  video.currentTime = 0.001
}
function showFirstFrame() {
  ready.value = true
  if (timer) clearTimeout(timer)
}
onMounted(() => {
  if (props.task.mediaType !== 'video') return
  if (!('IntersectionObserver' in window)) { void loadCover(); return }
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer?.disconnect()
      void loadCover()
    }
  }, { rootMargin: '120px' })
  if (root.value) observer.observe(root.value)
})
onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  if (timer) clearTimeout(timer)
})
</script>

<template>
  <div ref="root" class="teach-course-cover">
    <img :src="placeholder" alt="课程默认封面" loading="lazy" />
    <span class="teach-cover-shade" aria-hidden="true" />
    <span v-if="task.duration && task.duration !== '待解析'" class="teach-cover-duration">{{ task.duration }}</span>
    <video
      v-if="mediaUrl && !failed"
      :src="mediaUrl"
      :class="{ ready }"
      preload="metadata"
      muted
      playsinline
      disable-picture-in-picture
      aria-hidden="true"
      @loadedmetadata="seekFirstFrame"
      @loadeddata="showFirstFrame"
      @seeked="showFirstFrame"
      @error="fail"
    />
  </div>
</template>

<style scoped>
.teach-course-cover { position: relative; width: 100%; height: 100%; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 12px 12px 0 0; background: #f1f3fc; }
.teach-course-cover img, .teach-course-cover video { display: block; width: 100%; height: 100%; object-fit: cover; transition: transform 220ms ease; }
.teach-course-cover video { position: absolute; inset: 0; opacity: 0; z-index: 0; pointer-events: none; }
.teach-course-cover video.ready { opacity: 1; }
.teach-cover-shade { position: absolute; z-index: 1; bottom: 0; left: 0; right: 0; height: 64px; background: linear-gradient(to top, rgb(0 0 0 / 40%), transparent); pointer-events: none; }
.teach-cover-duration { position: absolute; z-index: 2; bottom: 8px; right: 12px; color: #fff; font-size: 12px; font-weight: 500; line-height: 18px; pointer-events: none; }
.teach-course-cover:hover img, .teach-course-cover:hover video { transform: scale(1.1); }
@media (prefers-reduced-motion: reduce) { .teach-course-cover img, .teach-course-cover video { transition: none; } }
</style>
