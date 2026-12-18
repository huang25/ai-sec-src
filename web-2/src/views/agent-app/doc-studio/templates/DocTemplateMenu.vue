<script setup lang="ts">
import type { MenuProps } from 'ant-design-vue'
import { CheckCircleOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined, MoreOutlined, PlayCircleOutlined, StopOutlined } from '@ant-design/icons-vue'
import { Button, Dropdown, Menu } from 'ant-design-vue'
import { computed, h } from 'vue'
// [隐藏编制模板功能] SettingOutlined 随编制入口一起暂时注释
// import { CheckCircleOutlined, DownloadOutlined, EditOutlined, MoreOutlined, PlayCircleOutlined, SettingOutlined, StopOutlined } from '@ant-design/icons-vue'

const props = defineProps<{
  /** A template is usable only when enabled and compiled to a passing immutable version. */
  usable: boolean
  enabled: boolean
  compiling: boolean
  editable: boolean
}>()
const emit = defineEmits<{ (e: 'action', key: string): void }>()

const menuItems = computed<MenuProps['items']>(() => {
  const items: NonNullable<MenuProps['items']> = [
    { key: 'use', label: '使用模板', icon: () => h(PlayCircleOutlined), disabled: !props.usable },
    // Original-template download remains available even when the template is disabled/uncompiled.
    { key: 'preview', label: '预览', icon: () => h(EyeOutlined) },
    // { key: 'download', label: '下载', icon: () => h(DownloadOutlined) },
    // [隐藏编制模板功能] 编制入口暂时注释（7a5eb63 提交状态，需要时取消注释恢复）
    // { key: 'compile', label: '字段策略 / 编制', icon: () => h(SettingOutlined), disabled: !props.editable || props.compiling },
    { key: 'edit', label: '编辑模板信息', icon: () => h(EditOutlined), disabled: !props.editable || props.compiling },
    { key: 'toggle', label: props.enabled ? '停用' : '启用', icon: () => h(props.enabled ? StopOutlined : CheckCircleOutlined), disabled: !props.editable || props.compiling },
  ]
  // 已停用的模板才提供删除入口；删除时若仍有文档/版本引用，后端会降级为停用并保留追溯记录
  if (!props.enabled) {
    items.push({ key: 'delete', label: '删除', icon: () => h(DeleteOutlined), danger: true, disabled: !props.editable || props.compiling })
  }
  return items
})
</script>

<template>
  <Dropdown :trigger="['click']" placement="bottomRight">
    <Button type="text" size="small" aria-label="模板更多操作">
      <MoreOutlined />
    </Button>
    <template #overlay>
      <Menu :items="menuItems" @click="info => emit('action', String(info.key))" />
    </template>
  </Dropdown>
</template>
