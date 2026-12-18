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
          aria-labelledby="doc-upload-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-upload-title">上传团队文件</h2>
                  <p class="console-dialog-description">选择目标文件夹与文件，确认后开始上传。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="uploading" @click="handleClose">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>

          <div class="modal-body">
            <form id="doc-upload-form" class="doc-form" @submit.prevent="handleUpload">
              <label
                >目标文件夹（不选择则为团队根目录）
                <TreeSelect
                  v-model:value="targetPath"
                  class="doc-upload-folder-tree"
                  :tree-data="folderTree"
                  :loading="folderTreeLoading"
                  tree-default-expand-all
                  allow-clear
                  placeholder="团队根目录"
                  :disabled="uploading"
                  aria-label="上传目标文件夹"
                />
              </label>

              <div class="doc-upload-choices">
                <div class="doc-upload-picker">
                  <Icon class="icon" icon="ant-design:cloud-upload-outlined" />
                  <strong>选择文件，可一次上传多个</strong>
                  <small>
                    单文件不超过 {{ maxFileSizeText }}，每批最多 {{ maxBatchCount }} 个；暂不支持上传文件夹
                  </small>
                  <input
                    ref="fileInputRef"
                    type="file"
                    multiple
                    :disabled="uploading"
                    aria-label="选择上传文件"
                    @change="onPickFiles"
                  />
                </div>
              </div>

              <div v-if="queue.length" class="doc-upload-queue">
                <div v-for="item in queue" :key="item.id">
                  <span>
                    <strong>{{ item.name }}</strong>
                    <small>
                      {{ formatSizeUnits(item.size) }}
                      <span v-if="item.error" class="warning-text"> · {{ item.error }}</span>
                    </small>
                  </span>
                  <span :class="{ 'danger-text': item.status === 'error' }">{{ statusText(item) }}</span>
                </div>
              </div>


            </form>
          </div>

          <footer class="modal-footer">
            <button class="ay-btn" type="button" :disabled="uploading" @click="handleClose">完成</button>
            <button
              class="ay-btn ay-btn-primary"
              type="submit"
              form="doc-upload-form"
              :disabled="uploading || !hasPending"
            >
              {{ uploading ? '正在上传…' : '开始上传' }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
  import { computed, ref } from 'vue';
  import { TreeSelect, message } from 'ant-design-vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import { formatSizeUnits } from '@/utils';

  defineOptions({
    name: 'FileUploadModal',
  });

  const emit = defineEmits(['changed']);

  type UploadStatus = 'pending' | 'uploading' | 'success' | 'error';

  type QueueItem = {
    id: string;
    file: File;
    name: string;
    size: number;
    status: UploadStatus;
    /** 普通用户上传时进入待审核队列 */
    pending?: boolean;
    error?: string;
    /** 后端业务错误码，用于区分同名文件等可重试场景 */
    code?: number;
  };

  /** 后端「文件或目录已存在」业务码 */
  const FILE_EXIST_CODE = 1401;
  /** 不接收的可执行文件与活动脚本扩展名 */
  const BLOCKED_EXTENSIONS = ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'vbs', 'hta', 'jar'];
  const UPLOAD_CONCURRENCY = 3;

  const visible = ref(false);
  const uploading = ref(false);
  /** 目标目录；undefined 表示团队根目录 */
  const targetPath = ref<string | undefined>(undefined);
  const folderOptions = ref<{ label: string; value: string }[]>([]);
  const folderTree = ref<API.FolderTreeNode[]>([]);
  const folderTreeLoading = ref(false);
  const fileInputRef = ref<HTMLInputElement>();
  const queue = ref<QueueItem[]>([]);
  const maxFileSize = ref(100 * 1024 * 1024);
  const maxBatchCount = ref(20);

  const maxFileSizeText = computed(() => formatSizeUnits(maxFileSize.value));
  const hasPending = computed(() =>
    queue.value.some((item) => item.status === 'pending' || item.status === 'error'),
  );

  const statusText = (item: QueueItem) => {
    if (item.status === 'uploading') return '上传中…';
    if (item.status === 'success') return item.pending ? '待审核' : '已上传';
    if (item.status === 'error') return '失败';
    return '待上传';
  };

  const extensionOf = (name: string) => {
    const index = name.lastIndexOf('.');
    return index > 0 ? name.slice(index + 1).toLowerCase() : '';
  };

  const onPickFiles = (event: Event) => {
    const input = event.target as HTMLInputElement;
    const selected = Array.from(input.files || []);
    input.value = '';
    if (!selected.length) return;

    const remain = maxBatchCount.value - queue.value.length;
    if (remain <= 0) {
      message.warning(`每批最多上传 ${maxBatchCount.value} 个文件`);
      return;
    }

    const accepted: QueueItem[] = [];
    for (const file of selected) {
      if (accepted.length >= remain) {
        message.warning(`每批最多上传 ${maxBatchCount.value} 个文件，超出部分未添加`);
        break;
      }
      if (BLOCKED_EXTENSIONS.includes(extensionOf(file.name))) {
        message.warning(`不支持上传可执行文件：${file.name}`);
        continue;
      }
      if (queue.value.some((item) => item.name === file.name)) {
        message.warning(`队列中已存在同名文件：${file.name}`);
        continue;
      }
      if (file.size > maxFileSize.value) {
        message.warning(
          `${file.name} 超出单文件上限 ${maxFileSizeText.value}，请压缩或拆分后再上传`,
        );
        continue;
      }
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
        size: file.size,
        status: 'pending',
      });
    }

    queue.value = [...queue.value, ...accepted];
  };

  const uploadOne = async (item: QueueItem) => {
    item.status = 'uploading';
    item.error = '';
    try {
      const result = await Api.netDiskManage.netDiskManageUpload(
        { file: item.file },
        { path: targetPath.value || '', size: item.size },
        { timeout: 0, showSuccessMsg: false },
      );
      item.status = 'success';
      // 普通用户上传会先进入待审核，管理员通过后才出现在团队文件
      item.pending = !!result?.pending;
    } catch (err: any) {
      item.status = 'error';
      item.code = err?.code;
      item.error = err?.code === FILE_EXIST_CODE
        ? '同名文件已存在，请重命名或先删除已有文件'
        : err?.message || '上传失败';
    }
  };

  const handleUpload = async () => {
    const pending = queue.value.filter(
      (item) => item.status === 'pending' || item.status === 'error',
    );
    if (!pending.length) {
      message.info('没有待上传的文件');
      return;
    }

    uploading.value = true;
    const tasks = [...pending];
    const workers = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, tasks.length) }, async () => {
      while (tasks.length) {
        const item = tasks.shift();
        if (item) await uploadOne(item);
      }
    });
    await Promise.all(workers);
    uploading.value = false;

    const failed = queue.value.filter((item) => item.status === 'error');
    const submittedCount = queue.value.filter((item) => item.status === 'success' && item.pending).length;
    if (failed.length) {
      const duplicateCount = failed.filter((item) => item.code === FILE_EXIST_CODE).length;
      const detail = duplicateCount ? `（${duplicateCount} 个同名文件已存在）` : '';
      message.warning(`${pending.length - failed.length} 个文件提交成功，${failed.length} 个失败${detail}`, 5);
    } else if (submittedCount > 0) {
      message.success(`已提交 ${submittedCount} 个文件审核，管理员通过后进入团队文件`);
    } else {
      message.success(`已上传 ${pending.length} 个文件`);
    }
    emit('changed');
  };


  const handleClose = () => {
    if (uploading.value) {
      message.warning('正在上传，请等待完成');
      return;
    }
    const pending = queue.value.filter((item) => item.status === 'pending');
    if (pending.length) message.info(`已取消 ${pending.length} 个未上传的文件`);
    close();
  };

  /** 目录树中是否存在该路径（含子级） */
  const hasFolderNode = (nodes: API.FolderTreeNode[], target: string): boolean =>
    nodes.some(
      (node) =>
        node.value === target
        || (!!node.children?.length && hasFolderNode(node.children, target)),
    );

  /** 加载可上传目录树；接口异常时退化为当前路径链路 */
  const loadFolderTree = async (
    fallback: { label: string; value: string }[],
    defaultPath?: string,
  ) => {
    folderTreeLoading.value = true;
    try {
      folderTree.value = await Api.netDiskManage.netDiskManageFolderTree();
    } catch {
      folderTree.value = fallback
        .filter((item) => !!item.value)
        .map((item) => ({ title: item.label, value: item.value, key: item.value }));
    } finally {
      if (defaultPath && !hasFolderNode(folderTree.value, defaultPath)) {
        const label = fallback.find((item) => item.value === defaultPath)?.label || defaultPath;
        folderTree.value = [
          ...folderTree.value,
          { title: label, value: defaultPath, key: defaultPath },
        ];
      }
      folderTreeLoading.value = false;
    }
  };

  const close = () => {
    visible.value = false;
    queue.value = [];
    targetPath.value = undefined;
    emit('changed');
  };

  /**
   * @param folders 目录树接口失败时的兜底选项
   * @param defaultPath 预设目录（如「上传到此文件夹」）；不传则默认团队根目录
   */
  const open = async (folders: { label: string; value: string }[], defaultPath?: string) => {
    targetPath.value = defaultPath || undefined;
    folderOptions.value = folders;
    queue.value = [];
    visible.value = true;
    loadFolderTree(folders, defaultPath);
    try {
      const data = await Api.netDiskManage.netDiskManageLimit();
      if (data?.maxFileSize) maxFileSize.value = data.maxFileSize;
      if (data?.maxBatchCount) maxBatchCount.value = data.maxBatchCount;
    } catch {
      // 读取失败时使用默认限制，最终以服务端校验为准
    }
  };

  defineExpose({ open });
</script>

<style lang="less" scoped>
  .doc-upload-folder-tree {
    width: 100%;
  }

  .doc-upload-picker {
    .icon {
      font-size: 22px;
      color: var(--ay-accent, #3569c5);
    }
  }
</style>
