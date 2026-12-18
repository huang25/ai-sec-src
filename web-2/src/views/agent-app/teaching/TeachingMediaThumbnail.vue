<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { VideoCameraOutlined, AudioOutlined } from '@ant-design/icons-vue'

const props = defineProps<{ task: { mediaType?: string; fileName?: string; mediaUrl?: string | null } }>()

const cover = ref('')
const isVideo = computed(() =>
  props.task.mediaType === 'video' || /\.(mp4|mov|webm|m4v)$/i.test(props.task.fileName || ''),
)

watch(
  () => [props.task.mediaUrl, isVideo.value] as const,
  async ([url, videoFile], _old, onCleanup) => {
    cover.value = ''
    let cancelled = false
    let video: HTMLVideoElement | undefined
    let objectUrl: string | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      clearTimeout(timer)
      if (video) {
        video.onloadeddata = null
        video.onerror = null
        video.removeAttribute('src')
        video.load()
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
    onCleanup(() => { cancelled = true; release() })
    if (!videoFile || !url) return
    try {
      const res = await fetch(url)
      const blob = await res.blob()
      if (cancelled || !blob.size) return
      objectUrl = URL.createObjectURL(blob)
      video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.onloadeddata = () => {
        try {
          if (!cancelled && video!.videoWidth && video!.videoHeight) {
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 160
            const side = Math.min(video!.videoWidth, video!.videoHeight)
            canvas.getContext('2d')!.drawImage(
              video!, (video!.videoWidth - side) / 2, (video!.videoHeight - side) / 2, side, side, 0, 0, 160, 160,
            )
            cover.value = canvas.toDataURL('image/jpeg', 0.85)
          }
        } finally { release() }
      }
      video.onerror = release
      timer = setTimeout(release, 15000)
      video.src = objectUrl
    } catch { release() }
  },
  { immediate: true },
)
</script>

<template>
  <span class="teach-media-thumbnail">
    <img v-if="cover" :src="cover" alt="视频第一帧" />
    <VideoCameraOutlined v-else-if="isVideo" />
    <AudioOutlined v-else />
  </span>
</template>

<style scoped>
.teach-media-thumbnail {
  width: 40px; height: 40px; flex: 0 0 40px;
  display: grid; place-items: center; overflow: hidden;
  border-radius: 7px; background: #f0f3f8; color: var(--ui-muted);
}
.teach-media-thumbnail img { width: 100%; height: 100%; object-fit: cover; }
.teach-media-thumbnail :deep(svg) { width: 19px; height: 19px; }
</style>
