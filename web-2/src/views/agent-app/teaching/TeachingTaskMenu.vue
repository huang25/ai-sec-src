<script setup lang="ts">
import { computed, h } from 'vue'
import { Dropdown, Menu, Button } from 'ant-design-vue'
import type { MenuProps } from 'ant-design-vue'
import moreIcon from '@/assets/images/teaching/figma/course-more.svg'
import {
  EditOutlined,
  DownloadOutlined,
  DeleteOutlined,
  FileTextOutlined,
  FilePdfOutlined,
} from '@ant-design/icons-vue'

const props = defineProps<{
  editable: boolean
  exportable: boolean
  deletable: boolean
  exportReason?: string
}>()
const emit = defineEmits(['action'])

const menuItems = computed<MenuProps['items']>(() => [
  ...(props.editable ? [{
    key: 'edit',
    label: '编辑信息',
    icon: () => h(EditOutlined),
  }] : []),
  ...(props.exportable ? [{
    key: 'export',
    label: '导出报告',
    icon: () => h(DownloadOutlined),
    children: [
      { key: 'export:html', label: 'HTML 网页', icon: () => h(FileTextOutlined) },
      { key: 'export:pdf', label: 'PDF 文档', icon: () => h(FilePdfOutlined) },
    ],
  }] : []),
  ...(props.deletable ? [{
    key: 'delete',
    label: '删除',
    icon: () => h(DeleteOutlined),
    danger: true,
  }] : []),
])

function onMenuClick(info: { key: string | number }) {
  emit('action', String(info.key))
}
</script>

<template>
  <Dropdown v-if="menuItems?.length" :trigger="['click']" placement="bottomRight">
    <Button type="text" size="small" aria-label="任务更多操作">
      <img :src="moreIcon" alt="" width="16" height="16" />
    </Button>
    <template #overlay>
      <Menu :items="menuItems" @click="onMenuClick" />
    </template>
  </Dropdown>
</template>
