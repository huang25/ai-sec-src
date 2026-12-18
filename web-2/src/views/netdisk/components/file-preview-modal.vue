<template>
  <Teleport to="body">
    <div v-if="visible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02 document-modal-backdrop">
        <section
          class="modal document-modal wide doc-preview-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-file-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-file-title">{{ current.name }}</h2>
              <p class="console-dialog-description doc-preview-metadata">
                <span>{{ sizeText }}</span>
                <span>上传人：{{ uploader || '—' }}</span>
                <span>{{ timeText }}</span>
              </p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" @click="handleClose">
              <CloseOutlined class="icon" />
            </button>
          </header>

          <div class="modal-body">
            <div class="doc-preview-area" :class="`doc-preview-${kind}`" :aria-busy="loading">
              <!-- Office 预览库直接操作 DOM，容器必须在 loading 期间就挂载 -->
              <div v-if="loading && !isOfficeKind(kind)" class="empty">正在加载预览…</div>
              <img v-else-if="kind === 'image' && previewUrl" :src="previewUrl" :alt="current.name" />
              <iframe
                v-else-if="kind === 'pdf' && previewUrl"
                class="doc-pdf-preview"
                :src="previewUrl"
                title="PDF预览"
              ></iframe>
              <audio
                v-else-if="kind === 'audio' && previewUrl"
                :src="previewUrl"
                controls
                controlslist="nodownload"
                preload="metadata"
              ></audio>
              <video
                v-else-if="kind === 'video' && previewUrl"
                :src="previewUrl"
                controls
                controlslist="nodownload"
                preload="metadata"
              ></video>
              <pre v-else-if="kind === 'text'" class="doc-text-preview">{{ textContent }}</pre>
              <div v-else-if="kind === 'docx'" ref="docxContainer" class="doc-office-preview docx-preview"></div>
              <div v-else-if="kind === 'xlsx'" class="doc-office-preview doc-xlsx-preview" v-html="sheetHtml"></div>
              <div v-else-if="kind === 'pptx'" ref="pptxContainer" class="doc-office-preview doc-pptx-preview"></div>
              <div v-else class="empty">
                <Icon class="icon" icon="ant-design:file-outlined" />
                <p>{{ emptyText }}</p>
              </div>
            </div>

            <p v-if="notice" class="doc-form-hint" :class="{ 'warning-text': kind === 'unsupported' }">
              {{ notice }}
            </p>
          </div>

          <footer v-if="(canPermission && !hidePermission) || canDownload" class="modal-footer">
            <button v-if="canPermission && !hidePermission" class="ay-btn" @click="openPermission">
              权限设置
            </button>
            <button v-if="canDownload" class="ay-btn ay-btn-primary" @click="download">
              <Icon class="icon" icon="ant-design:download-outlined" />下载
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
  import { computed, nextTick, ref } from 'vue';
  import { CloseOutlined } from '@ant-design/icons-vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import { hasPermission } from '@/permission';
  import { formatSizeUnits } from '@/utils';
  import { formatToDateTime } from '@/utils/dateUtil';
  import { saveRemoteFile } from '@/utils/downloadFile';

  defineOptions({
    name: 'FilePreviewModal',
  });

  defineProps<{
    /** 审核页等场景不需要「权限设置」入口 */
    hidePermission?: boolean;
  }>();

  const emit = defineEmits(['permission']);

  type FileRow = API.SFileInfo;
  type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'docx' | 'xlsx' | 'pptx' | 'unsupported';

  const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg'];
  const VIDEO_EXT = ['mp4', 'webm', 'ogv', 'mov', 'm4v'];
  const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'];
  /** docx-preview 只能解析 OOXML（.docx），旧版二进制 .doc 不支持 */
  const DOCX_EXT = ['docx'];
  const LEGACY_DOC_EXT = ['doc'];
  const XLSX_EXT = ['xls', 'xlsx'];
  const PPTX_EXT = ['ppt', 'pptx'];
  const TEXT_EXT = [
    'txt',
    'text',
    'md',
    'markdown',
    'json',
    'xml',
    'yml',
    'yaml',
    'csv',
    'log',
    'ini',
    'conf',
    'env',
    'ts',
    'tsx',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'vue',
    'css',
    'scss',
    'less',
    'html',
    'htm',
    'py',
    'java',
    'go',
    'rs',
    'php',
    'rb',
    'c',
    'h',
    'cpp',
    'sql',
    'sh',
    'bat',
    'ps1',
    'toml',
  ];

  const visible = ref(false);
  const loading = ref(false);
  const current = ref<Partial<FileRow>>({});
  const currentPath = ref('');
  const reviewId = ref<number>();
  const kind = ref<PreviewKind>('unsupported');
  const previewUrl = ref('');
  const textContent = ref('');
  const sheetHtml = ref('');
  const unsupportedReason = ref('');
  const docxContainer = ref<HTMLElement>();
  const pptxContainer = ref<HTMLElement>();

  const canPermission = computed(
    () => reviewId.value === undefined && hasPermission('netdisk:permission:list') && hasPermission('netdisk:permission:update'),
  );
  const canDownload = computed(() => reviewId.value !== undefined
    ? hasPermission('netdisk:review:manage')
    : hasPermission('netdisk:manage:download'));
  const canPreview = computed(
    () => reviewId.value !== undefined || hasPermission('netdisk:manage:read') || canDownload.value,
  );

  const sizeText = computed(() =>
    current.value.type === 'dir' ? '—' : formatSizeUnits(current.value.fsize || 0),
  );
  const uploader = computed(() => current.value.uploader || '');
  const timeText = computed(() =>
    current.value.putTime ? formatToDateTime(current.value.putTime) : '—',
  );
  const emptyText = computed(
    () => unsupportedReason.value || (reviewId.value !== undefined ? '该格式暂不支持在线预览' : '该格式暂不支持在线预览，请下载后查看'),
  );
  const notice = computed(() => {
    if (kind.value === 'unsupported' && unsupportedReason.value) return unsupportedReason.value;
    if (kind.value === 'text') return reviewId.value !== undefined ? '文本支持在线预览不超过 1MB 的文件。' : '文本仅支持预览前 1MB，超出部分请下载后查看。';
    return '';
  });

  const extensionOf = (name: string) => {
    const index = name.lastIndexOf('.');
    return index > 0 ? name.slice(index + 1).toLowerCase() : '';
  };

  const detectKind = (name: string, mimeType?: string): PreviewKind => {
    const ext = extensionOf(name);
    if (ext === 'pdf' || mimeType === 'application/pdf') return 'pdf';
    if (DOCX_EXT.includes(ext)) return 'docx';
    if (XLSX_EXT.includes(ext)) return 'xlsx';
    if (PPTX_EXT.includes(ext)) return 'pptx';
    if (IMAGE_EXT.includes(ext) || mimeType?.startsWith('image/')) return 'image';
    if (VIDEO_EXT.includes(ext) || mimeType?.startsWith('video/')) return 'video';
    if (AUDIO_EXT.includes(ext) || mimeType?.startsWith('audio/')) return 'audio';
    if (TEXT_EXT.includes(ext) || mimeType?.startsWith('text/')) return 'text';
    return 'unsupported';
  };

  const isOfficeKind = (value: PreviewKind) =>
    value === 'docx' || value === 'xlsx' || value === 'pptx';

  const renderOffice = async (url: string, target: PreviewKind) => {
    const file = await fetch(url).then((response) => {
      if (!response.ok) throw new Error(`预览文件下载失败（HTTP ${response.status}）`);
      return response.blob();
    });

    if (target === 'docx') {
      const { renderAsync } = await import('docx-preview');
      if (!docxContainer.value) throw new Error('预览容器未就绪');
      docxContainer.value.innerHTML = '';
      await renderAsync(file, docxContainer.value, undefined, {
        className: 'docx',
        inWrapper: true,
      });
      return;
    }

    if (target === 'xlsx') {
      const XLSX = await import('xlsx');
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) throw new Error('工作簿中没有可预览的工作表');
      const worksheet = workbook.Sheets[firstSheet];
      sheetHtml.value = XLSX.utils.sheet_to_html(worksheet, { header: '', footer: '' });
      return;
    }

    const { init } = await import('pptx-preview');
    if (!pptxContainer.value) throw new Error('预览容器未就绪');
    pptxContainer.value.innerHTML = '';
    const previewer = init(pptxContainer.value, { width: 960, height: 540 });
    await previewer.preview(await file.arrayBuffer());
  };

  const open = async (
    row: FileRow,
    path: string,
    reviewRecordId?: number,
    /** 调用方已取到的审核预览结果，避免重复请求 */
    preloaded?: { url: string; size: number },
  ) => {
    reviewId.value = reviewRecordId;
    current.value = { ...row };
    currentPath.value = path;
    visible.value = true;
    loading.value = true;
    previewUrl.value = '';
    textContent.value = '';
    sheetHtml.value = '';
    unsupportedReason.value = '';
    if (docxContainer.value) docxContainer.value.innerHTML = '';
    if (pptxContainer.value) pptxContainer.value.innerHTML = '';
    kind.value = detectKind(row.name, row.mimeType);
    // docx-preview 只能解析 OOXML，旧版二进制 .doc 直接给出说明，避免走到渲染失败
    if (LEGACY_DOC_EXT.includes(extensionOf(row.name))) {
      kind.value = 'unsupported';
      unsupportedReason.value = '旧版 .doc 格式暂不支持在线预览，请另存为 .docx 或下载后查看';
    }

    try {
      if (reviewRecordId !== undefined) {
        const result =
          preloaded ?? (await Api.netDiskReview.netDiskReviewPreview(reviewRecordId));
        current.value.fsize = String(result.size);
        if (kind.value === 'text') {
          if (result.size > 1024 * 1024) {
            kind.value = 'unsupported';
            unsupportedReason.value = '文件超过 1MB，暂不支持在线文本预览';
            return;
          }
          const response = await fetch(result.url);
          if (!response.ok) throw new Error('文件内容读取失败');
          textContent.value = await response.text();
        } else if (kind.value !== 'unsupported') {
          previewUrl.value = result.url;
          if (isOfficeKind(kind.value)) {
            await nextTick();
            await renderOffice(previewUrl.value, kind.value);
          }
        }
        return;
      }
      const params = { name: row.name, path };
      const info = await Api.netDiskManage.netDiskManageInfo(params);
      current.value.fsize = String(info.fsize ?? row.fsize ?? '');
      current.value.uploader = info.uploader || row.uploader;
      current.value.putTime = String(info.putTime || row.putTime || '');

      if (kind.value === 'text') {
        const result = await Api.netDiskManage.netDiskManageContent(params);
        if (result.editable) {
          textContent.value = result.content || '';
        } else {
          kind.value = 'unsupported';
          unsupportedReason.value = '文件超过 1MB 或不是文本文件，请下载后查看';
        }
        return;
      }

      if (kind.value !== 'unsupported' && canPreview.value) {
        previewUrl.value = await Api.netDiskManage.netDiskManagePreview(params);
        if (isOfficeKind(kind.value)) {
          await nextTick();
          await renderOffice(previewUrl.value, kind.value);
        }
      } else if (kind.value !== 'unsupported') {
        unsupportedReason.value = '暂无查看权限，无法在线预览';
        kind.value = 'unsupported';
      }
    } catch (error: any) {
      unsupportedReason.value = reviewRecordId !== undefined
        ? error?.message || '审核文件预览失败，请稍后重试'
        : isOfficeKind(kind.value)
        ? 'Office 文件预览失败，请下载后查看'
        : '文件信息读取失败，请稍后重试';
      kind.value = 'unsupported';
    } finally {
      loading.value = false;
    }
  };

  const download = async () => {
    if (!current.value.name || !canDownload.value) return;
    if (reviewId.value !== undefined) {
      const { url } = await Api.netDiskReview.netDiskReviewPreview(reviewId.value);
      saveRemoteFile(url, current.value.name);
      return;
    }
    const url = await Api.netDiskManage.netDiskManageDownload({
      name: current.value.name,
      path: currentPath.value,
    });
    saveRemoteFile(url, current.value.name);
  };

  const openPermission = () => {
    if (!current.value.name) return;
    emit('permission', {
      name: current.value.name,
      type: current.value.type,
      path: currentPath.value,
    });
  };

  const handleClose = () => {
    visible.value = false;
    current.value = {};
    currentPath.value = '';
    previewUrl.value = '';
    textContent.value = '';
    sheetHtml.value = '';
    if (docxContainer.value) docxContainer.value.innerHTML = '';
    if (pptxContainer.value) pptxContainer.value.innerHTML = '';
  };

  defineExpose({ open });
</script>

<style lang="less" scoped>
  .ay-scope .modal-backdrop.console-v02 > .modal.doc-preview-modal {
    width: min(1120px, calc(100vw - 32px));
    min-width: min(320px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);

    .modal-header > div { min-width: 0; }
    h2 { overflow-wrap: anywhere; }
    .doc-preview-metadata { display: flex; flex-wrap: wrap; gap: 4px 20px; }
    .doc-preview-area {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-width: 0;
      height: clamp(180px, 56dvh, 640px);
      min-height: min(180px, 40dvh);
      max-height: calc(100dvh - 220px);
      margin: 0;
      padding: 0;
      overflow: hidden;
      border: 0;
      background: var(--ui-table-hover, #fbfcff);
      color: var(--ui-text);

      img, video { display: block; width: 100%; height: 100%; max-width: 100%; max-height: 100%; object-fit: contain; margin: 0; }
      audio { width: min(100%, 560px); }
      .doc-pdf-preview { width: 100%; height: 100%; border: 0; }
      .doc-office-preview {
        align-self: stretch;
        width: 100%;
        height: 100%;
        overflow: auto;
        background: #fff;
        color: #1a1a1a;
        text-align: left;
      }
      // 渲染库填充容器前先给出加载提示
      .doc-office-preview:empty::before {
        display: block;
        padding: 12px;
        color: var(--ui-muted);
        content: '正在加载预览…';
      }
      .doc-pptx-preview { padding: 8px; }
      .doc-xlsx-preview { padding: 12px; }
      .doc-xlsx-preview :deep(table) {
        border-collapse: collapse;
        font-size: 12px;
      }
      .doc-xlsx-preview :deep(td),
      .doc-xlsx-preview :deep(th) {
        padding: 4px 8px;
        border: 1px solid #e5e6eb;
        white-space: nowrap;
      }
      .empty { color: var(--ui-muted); }
      // 只有图片、视频需要黑色底衬托画面，其余格式使用浅色底
      &.doc-preview-image,
      &.doc-preview-video {
        background: #000;
        color: #fff;

        .empty { color: #fff; }
      }
      &.doc-preview-text { align-items: stretch; justify-content: stretch; background: #fff; color: var(--ui-text); overflow: auto; }
      .doc-text-preview { width: 100%; margin: 0; text-align: left; }
    }
  }
</style>
