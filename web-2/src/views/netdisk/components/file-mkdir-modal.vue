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
          aria-labelledby="doc-folder-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-folder-title">新建文件夹</h2>
                  <p class="console-dialog-description">填写文件夹名称并选择保存位置。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="saving" @click="close">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>

          <div class="modal-body">
            <form id="doc-folder-form" class="doc-form" @submit.prevent="submit">
              <label
                >文件夹名称
                <ConsoleInput
                  v-model="name"
                  required
                  maxlength="100"
                  aria-label="文件夹名称"
                  placeholder="输入文件夹名称"
                />
              </label>
              <label
                >上级文件夹
                 <ConsoleHelp>新建的子文件夹默认继承上级授权，创建后可以单独设置。</ConsoleHelp> <ConsoleSelect
                  v-model="parentPath"
                  aria-label="上级文件夹"
                  :options="folderOptions.map(option => ({ label: option.label, value: option.value }))"
                />
              </label>

            </form>
          </div>

          <footer class="modal-footer">
            <button class="ay-btn" type="button" :disabled="saving" @click="close">取消</button>
            <button
              class="ay-btn ay-btn-primary"
              type="submit"
              form="doc-folder-form"
              :disabled="saving"
            >
              {{ saving ? '创建中…' : '创建文件夹' }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import { ref } from 'vue';
  import { message } from 'ant-design-vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';

  defineOptions({
    name: 'FileMkdirModal',
  });

  const emit = defineEmits(['changed']);

  const visible = ref(false);
  const saving = ref(false);
  const name = ref('');
  const parentPath = ref('');
  const folderOptions = ref<{ label: string; value: string }[]>([]);


  const close = () => {
    visible.value = false;
    name.value = '';
    saving.value = false;
  };

  const submit = async () => {
    const dirName = name.value.trim();
    if (!dirName) {
      message.warning('请输入文件夹名称');
      return;
    }
    if (dirName.includes('/')) {
      message.warning('文件夹名称不能包含 /');
      return;
    }

    saving.value = true;
    try {
      await Api.netDiskManage.netDiskManageMkdir({
        path: parentPath.value,
        dirName,
      }, { showSuccessMsg: false });
      message.success('文件夹已创建');
      visible.value = false;
      emit('changed');
    } catch {
      // 请求层已提示错误（含同名目录）
    } finally {
      saving.value = false;
    }
  };

  const open = (path: string, folders: { label: string; value: string }[]) => {
    parentPath.value = path;
    folderOptions.value = folders;
    name.value = '';
    saving.value = false;
    visible.value = true;
  };

  defineExpose({ open });
</script>
