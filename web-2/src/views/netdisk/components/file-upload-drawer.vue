<template>
  <div class="file-upload-drawer-container">
    <ConsoleDialog drawer
      :title="title"
      :width="400"
      :visible="visible"
      :mask-closable="false"
      @close="handleClose"
    >
      <Spin :spinning="loading" class="upload-inner-box">
        <Upload.Dragger
          ref="uploadRef"
          v-model:file-list="fileList"
          class="upload"
          drag
          action="noaction"
          :multiple="true"
          :custom-request="uploadFile"
        >
          <i class="el-icon-upload" />
          <div class="el-upload__text">将文件拖到此处，或<em>点击上传</em></div>
        </Upload.Dragger>
      </Spin>
    </ConsoleDialog>
  </div>
</template>

<script lang="ts" setup>
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
  import { ref, computed, createVNode } from 'vue';
  import { isEmpty } from 'lodash-es';
  import { ExclamationCircleOutlined } from '@ant-design/icons-vue';
  import { Modal, Spin, Upload, notification } from 'ant-design-vue';
  import type { UploadProps, UploadFile } from 'ant-design-vue';
  import { Api } from '@/api/';

  /** 后端「文件或目录已存在」业务码 */
  const FILE_EXIST_CODE = 1401;

  defineOptions({
    name: 'FileUploadDrawer',
  });

  const emit = defineEmits(['changed']);

  const uploadRef = ref<InstanceType<typeof Upload.Dragger>>();
  const loading = ref(false);
  const visible = ref(false);
  const path = ref('');
  /** 正在上传的文件数量，用于关闭前提醒 */
  const pendingCount = ref(0);
  const fileList = ref<UploadFile<any>[]>([]);

  const title = computed(() => {
    return `上传文件到${
      isEmpty(path.value) ? '根' : path.value.substring(0, path.value.length - 1)
    }目录`;
  });

  const open = (filePath: string) => {
    path.value = filePath;
    visible.value = true;
  };

  const handleClose = () => {
    if (pendingCount.value > 0) {
      Modal.confirm({
        maskClosable: false,
        title: '关闭会取消未上传的文件，确认关闭吗？',
        icon: createVNode(ExclamationCircleOutlined),
        onOk: close,
      });
    } else {
      close();
    }
  };

  const close = () => {
    visible.value = false;
    loading.value = false;
    path.value = '';
    pendingCount.value = 0;
    fileList.value = [];
    emit('changed');
  };

  /**
   * 由后端中转写入对象存储（MinIO），前端只负责提交表单与展示进度
   */
  const uploadFile: UploadProps['customRequest'] = (param) => {
    const { file, onProgress, onError, onSuccess } = param;
    pendingCount.value += 1;
    Api.netDiskManage
      .netDiskManageUpload(
        { file: file as File },
        { path: path.value, size: (file as File).size },
        {
          // 大文件上传耗时较长，关闭 axios 默认 10s 超时
          timeout: 0,
          onUploadProgress: (event) => {
            const percent = event.total
              ? Math.round((event.loaded / event.total) * 100)
              : 0;
            onProgress?.({ percent });
          },
        },
      )
      .then((res) => {
        onSuccess?.(res);
        handleUploadSuccess(file as File);
      })
      .catch((err) => {
        onError?.(err);
        handleUploadError(err, file as File);
      })
      .finally(() => {
        pendingCount.value = Math.max(pendingCount.value - 1, 0);
      });
  };

  const handleUploadError = (err: any, file: File) => {
    const failFile = fileList.value.find((n) => n.originFileObj === file);
    if (failFile) {
      failFile.status = 'error';
    }
    // 其余错误信息由请求拦截器统一提示，这里只补充「同名文件已存在」的说明
    if (err?.code === FILE_EXIST_CODE) {
      notification.warning({
        message: `上传${file?.name}失败`,
        description: '同名文件已存在，请重命名后再上传',
      });
    }
  };

  const handleUploadSuccess = (file: File) => {
    const successFile = fileList.value.find((n) => n.originFileObj === file);
    if (successFile) {
      successFile.status = 'success';
    }
    notification.success({
      message: `上传${file?.name}成功`,
    });
  };

  defineExpose({
    open,
  });
</script>

<style lang="less"></style>
