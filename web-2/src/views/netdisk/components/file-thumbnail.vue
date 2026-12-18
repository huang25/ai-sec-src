<script setup lang="ts">
  import { computed, ref, useId, watch } from 'vue';
  import { useIntersectionObserver } from '@vueuse/core';
  import { Api } from '@/api/';
  import { hasPermission } from '@/permission';
  import { getFileExtension, parseMimeTypeToIconName } from '@/utils';
  import archiveIcon from '@/assets/file-icons/archive.svg';
  import folderIcon from '@/assets/file-icons/folder.svg';
  import textIcon from '@/assets/file-icons/text.svg';
  import unknownIcon from '@/assets/file-icons/unknown.svg';
  import wordIcon from '@/assets/file-icons/word.svg';

  const props = withDefaults(defineProps<{
    name: string;
    mimeType?: string;
    folder?: boolean;
    previewPath?: string;
    size?: number;
  }>(), { size: 32 });

  const assets: Record<string, string> = {
    archive: archiveIcon,
    folder: folderIcon,
    text: textIcon,
    word: wordIcon,
  };
  const artwork: Record<string, { color: string; tint: string; label?: string }> = {
    pdf: { color: '#eb586b', tint: '#ffe8eb', label: 'PDF' },
    sheet: { color: '#20a775', tint: '#d9f4e7', label: 'X' },
    slides: { color: '#ed7748', tint: '#ffe9dc', label: 'P' },
    audio: { color: '#7168e4', tint: '#ebe8ff' },
    code: { color: '#188bb6', tint: '#def2fb' },
    design: { color: '#405cdf', tint: '#e1e8ff', label: 'Ps' },
  };
  const knownKinds: Record<string, string> = {
    'file-type-img': 'image',
    'file-type-video': 'video',
    'file-type-music': 'audio',
    'file-type-txt': 'text',
    'file-type-docx': 'word',
    'file-type-excel': 'sheet',
    'file-type-ppt': 'slides',
    'file-type-pdf': 'pdf',
    'file-type-zip': 'archive',
    'file-type-code': 'code',
  };
  const kind = computed(() => {
    if (props.folder) return 'folder';
    const ext = getFileExtension(props.name)?.toLowerCase() ?? '';
    const mime = props.mimeType?.toLowerCase() ?? '';
    if (/^(psd|psb|ai|sketch|fig|xd)$/.test(ext)) return 'design';
    if (mime.startsWith('image/') || /^(svg|avif|heic|heif|tiff?|apng)$/.test(ext)) return 'image';
    if (mime.startsWith('video/') || /^(webm|ogv|mpeg|mpg|mts|m2ts|3g2)$/.test(ext)) return 'video';
    const named = knownKinds[parseMimeTypeToIconName(props.name)];
    if (named) return named;
    if (mime.startsWith('audio/') || /^(flac|aac|m4a|ogg|opus|wma)$/.test(ext)) return 'audio';
    if (mime === 'application/pdf') return 'pdf';
    if (/^(ods|xlt|tsv|numbers)$/.test(ext)) return 'sheet';
    if (/^(odp|pps|ppsx|key)$/.test(ext)) return 'slides';
    if (/^(rtf|odt|pages|wps)$/.test(ext)) return 'word';
    if (/^(bz2|xz|zst|tbz2|txz|gzip)$/.test(ext)) return 'archive';
    if (/^(json|xml|ya?ml|toml|sql|py|rs|rb|sh|bat|ps1|jsx|tsx|mjs|cjs|scss|less|htm)$/.test(ext)) return 'code';
    if (mime.startsWith('text/') || /^(text|log|ini|conf)$/.test(ext)) return 'text';
    return 'unknown';
  });
  const asset = computed(() => assets[kind.value] ?? unknownIcon);
  const drawing = computed(() => artwork[kind.value]);
  const gradientId = useId();

  const slot = ref<HTMLElement>();
  const enteredViewport = ref(false);
  const mediaUrl = ref('');
  const mediaReady = ref(false);
  const mediaKind = computed(() => kind.value === 'image' || kind.value === 'video');
  const canLoad = computed(() => mediaKind.value
    && props.previewPath !== undefined
    && (hasPermission('netdisk:manage:read') || hasPermission('netdisk:manage:download')));
  const mediaSlot = computed(() => canLoad.value ? slot.value : undefined);
  const { isSupported, stop } = useIntersectionObserver(mediaSlot, ([entry]) => {
    if (!entry?.isIntersecting) return;
    enteredViewport.value = true;
    stop();
  }, { rootMargin: '48px' });

  watch(
    () => [canLoad.value, enteredViewport.value || !isSupported.value, props.name, props.previewPath] as const,
    async ([allowed, visible, name, path], _old, onCleanup) => {
      mediaUrl.value = '';
      mediaReady.value = false;
      if (!allowed || !visible || path === undefined) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      try {
        const url = await Api.netDiskManage.netDiskManagePreview(
          { name, path },
          { signal: controller.signal, showErrorMsg: false },
        );
        if (!controller.signal.aborted) mediaUrl.value = url;
      } catch {
        // The generic file icon stays visible if the signed URL is unavailable.
      }
    },
    { immediate: true },
  );
</script>

<template>
  <span ref="slot" class="file-thumbnail" :style="{ '--file-thumbnail-size': `${size}px` }" aria-hidden="true">
    <svg v-if="drawing" width="24" height="24" viewBox="0 0 24 24">
      <defs>
        <linearGradient :id="gradientId" x2="0" y2="1">
          <stop :stop-color="drawing.color" />
          <stop offset="1" :stop-color="drawing.tint" />
        </linearGradient>
      </defs>
      <path :fill="`url(#${gradientId})`" d="M6 2h7.5L20 8.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" />
      <path fill="#fff" fill-opacity=".52" d="M13.5 2v4.5a2 2 0 0 0 2 2H20Z" />
      <text
        v-if="drawing.label"
        x="12" y="16.5"
        fill="#fff"
        font-family="Arial, sans-serif"
        :font-size="drawing.label.length > 1 ? 6.5 : 8"
        font-weight="700"
        text-anchor="middle"
      >{{ drawing.label }}</text>
      <path v-else-if="kind === 'audio'" fill="#fff" d="M11.5 11l4-1v1.7l-2.8.7v4.1c0 1-.9 1.7-1.9 1.7s-1.8-.6-1.8-1.4.8-1.5 1.8-1.5c.3 0 .5 0 .7.1Z" />
      <path v-else fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" d="m9.5 12-2 2 2 2m5-4 2 2-2 2m-1.5-5-2 6" />
    </svg>
    <img v-else-if="!mediaReady" :src="asset" alt="" width="24" height="24" />
    <img
      v-if="kind === 'image' && mediaUrl"
      :src="mediaUrl"
      alt=""
      decoding="async"
      class="file-thumbnail-media"
      :class="{ 'is-ready': mediaReady }"
      @load="mediaReady = true"
      @error="mediaUrl = ''; mediaReady = false"
    />
    <video
      v-else-if="kind === 'video' && mediaUrl"
      :src="mediaUrl"
      preload="metadata"
      muted
      playsinline
      class="file-thumbnail-media"
      :class="{ 'is-ready': mediaReady }"
      @loadeddata="mediaReady = true"
      @error="mediaUrl = ''; mediaReady = false"
    ></video>
  </span>
</template>

<style scoped>
  .file-thumbnail {
    position: relative;
    display: inline-grid;
    flex: 0 0 var(--file-thumbnail-size);
    width: var(--file-thumbnail-size);
    height: var(--file-thumbnail-size);
    place-items: center;
  }

  .file-thumbnail > :is(img, svg, video) {
    width: var(--file-thumbnail-size);
    height: var(--file-thumbnail-size);
  }

  .file-thumbnail-media {
    position: absolute;
    inset: 0;
    border-radius: 4px;
    object-fit: cover;
    opacity: 0;
  }

  .file-thumbnail-media.is-ready {
    opacity: 1;
  }
</style>
