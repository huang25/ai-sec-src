<template>
  <Teleport to="body">
    <div v-if="visible" class="ay-scope">
      <div
        class="modal-backdrop ay-page console-v02 document-modal-backdrop"
      >
        <section
          class="modal document-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-upload-policy-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-upload-policy-title">上传与预览范围</h2>
                  <p class="console-dialog-description">了解可上传的文件类型和在线预览范围。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" @click="close">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">
            <h3>支持常见企业文件</h3>
            <p>
              PDF、Office、文本与代码、图片、音视频和压缩包。单文件上限
              {{ maxFileSizeText }}，每批最多 {{ maxBatchCount }} 个；暂不支持上传文件夹。
            </p>
            <p>
              文本仅预览前 1 MB 且支持在线编辑；图片、PDF、音视频直接在浏览器中预览；
              Word / PPT / Excel 等暂不提供正文预览，请下载后查看。
            </p>

          </div>
          <footer class="modal-footer">
            <button class="ay-btn" @click="close">关闭</button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
  import { computed, ref } from 'vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import { formatSizeUnits } from '@/utils';

  defineOptions({
    name: 'UploadPolicyModal',
  });

  const visible = ref(false);
  const maxFileSize = ref(100 * 1024 * 1024);
  const maxBatchCount = ref(20);

  const maxFileSizeText = computed(() => formatSizeUnits(maxFileSize.value));

  const close = () => {
    visible.value = false;
  };

  const open = async () => {
    visible.value = true;
    try {
      const data = await Api.netDiskManage.netDiskManageLimit();
      if (data?.maxFileSize) maxFileSize.value = data.maxFileSize;
      if (data?.maxBatchCount) maxBatchCount.value = data.maxBatchCount;
    } catch {
      // 读取失败时展示默认上限，不影响阅读说明
    }
  };

  defineExpose({ open });
</script>

<style lang="less" scoped>
  .modal-body {
    h3 {
      margin: 0 0 10px;
      font-size: 16px;
    }

    p {
      margin: 0 0 12px;
      line-height: 1.8;
      color: var(--ay-muted);
    }

    .callout {
      display: flex;
      gap: 8px;
      align-items: flex-start;
    }
  }
</style>
