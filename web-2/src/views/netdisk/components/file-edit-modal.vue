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
          aria-labelledby="doc-edit-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-edit-title">{{ title }}</h2>
                  <p class="console-dialog-description">修改文件信息，确认后保存。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="saving" @click="handleClose">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>

          <div class="modal-body">
            <form id="doc-edit-form" class="doc-form" @submit.prevent="handleSave">
              <label>
                {{ isDir ? '文件夹名称' : '文件名称' }}
                <span class="doc-file-name-control">
                  <ConsoleInput v-model="form.name" required :maxlength="Math.max(1, 150 - extension.length)" aria-label="编辑名称" />
                  <span v-if="extension" class="doc-file-extension" title="文件后缀不可修改" aria-label="文件后缀（不可修改）">{{ extension }}</span>
                </span>
              </label>

              <div v-if="!isDir" class="doc-edit-body">
                <div v-if="contentLoading" class="empty">正在读取文本内容…</div>
                <label v-else-if="contentEditable">
                  文本内容
                  <ConsoleInput multiline v-model="form.content" rows="12" aria-label="编辑文本内容"></ConsoleInput>
                </label>

              </div>


            </form>
          </div>

          <footer class="modal-footer">
            <button class="ay-btn" type="button" :disabled="saving" @click="handleClose">取消</button>
            <button class="ay-btn ay-btn-primary" type="submit" form="doc-edit-form" :disabled="saving">
              {{ saving ? '保存中…' : '保存修改' }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import { computed, reactive, ref } from 'vue';
  import { message } from 'ant-design-vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import { fileExtension } from '../file-name';

  defineOptions({
    name: 'FileEditModal',
  });

  const emit = defineEmits(['changed']);

  type FileRow = API.SFileInfo;

  const visible = ref(false);
  const saving = ref(false);
  const contentLoading = ref(false);
  const contentEditable = ref(false);
  const originalContent = ref('');
  const current = ref<Partial<FileRow>>({});
  const currentPath = ref('');

  const form = reactive({
    name: '',
    content: '',
  });

  const isDir = computed(() => current.value.type === 'dir');
  const extension = computed(() => isDir.value ? '' : fileExtension(current.value.name || ''));
  const title = computed(() => `编辑${isDir.value ? '文件夹' : '文件'}`);


  const open = async (row: FileRow, path: string) => {
    current.value = { ...row };
    currentPath.value = path;
    form.name = extension.value ? row.name.slice(0, -extension.value.length) : row.name;
    form.content = '';
    originalContent.value = '';
    contentEditable.value = false;
    visible.value = true;

    if (row.type !== 'file') return;

    contentLoading.value = true;
    try {
      const result = await Api.netDiskManage.netDiskManageContent({
        name: row.name,
        path,
      });
      contentEditable.value = !!result.editable;
      originalContent.value = result.content || '';
      form.content = result.content || '';
    } catch {
      // 读取失败时降级为仅重命名
      contentEditable.value = false;
    } finally {
      contentLoading.value = false;
    }
  };

  const handleSave = async () => {
    const baseName = form.name.trim();
    if (!baseName) {
      message.warning('名称不能为空');
      return;
    }
    if (baseName.includes('/')) {
      message.warning('名称不能包含 /');
      return;
    }
    const name = `${baseName}${extension.value}`;
    if (!isDir.value && fileExtension(name) !== extension.value) {
      message.warning('文件后缀不能修改，请仅修改文件名称');
      return;
    }

    const renamed = name !== current.value.name;
    const contentChanged =
      !isDir.value && contentEditable.value && form.content !== originalContent.value;
    if (!renamed && !contentChanged) {
      message.info('没有任何修改');
      return;
    }

    saving.value = true;
    try {
      if (renamed && current.value.name) {
        await Api.netDiskManage.netDiskManageRename({
          type: current.value.type as 'file' | 'dir',
          name: current.value.name,
          toName: name,
          path: currentPath.value,
        });
      }
      if (contentChanged) {
        await Api.netDiskManage.netDiskManageSaveContent({
          name,
          path: currentPath.value,
          content: form.content,
        });
      }
      message.success('已保存修改');
      visible.value = false;
      emit('changed');
    } catch {
      // 请求层已提示错误，保留弹窗便于修改后重试
    } finally {
      saving.value = false;
    }
  };

  const handleClose = () => {
    visible.value = false;
    current.value = {};
    currentPath.value = '';
    form.name = '';
    form.content = '';
    originalContent.value = '';
    contentEditable.value = false;
    contentLoading.value = false;
  };

  defineExpose({ open });
</script>

<style lang="less" scoped>
  .doc-file-name-control {
    display: flex;
    align-items: center;
    height: var(--ui-control-height);
    min-width: 0;
    margin-top: 8px;
    overflow: hidden;
    border: 1px solid transparent;
    border-radius: var(--ui-control-radius);
    background: var(--ui-control-fill);
    font-size: 13px;
    font-weight: 400;
    line-height: 22px;

    &:focus-within { border-color: var(--ui-accent); }
    :deep(.console-input) {
      flex: 1;
      min-width: 0;
      height: 100% !important;
      min-height: 0 !important;
      border: 0 !important;
      border-radius: 0 !important;
      background: transparent !important;
      box-shadow: none;
    }
  }
  .doc-file-extension {
    flex-shrink: 0;
    max-width: 45%;
    padding: 0 12px;
    overflow: hidden;
    border-left: 1px solid var(--ui-line);
    color: var(--ui-muted);
    font-size: 13px;
    font-weight: 400;
    line-height: 22px;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: none;
  }
  .doc-edit-body {
    display: grid;
    gap: 10px;

    textarea {
      font-family: Consolas, Menlo, monospace;
    }
  }
</style>
