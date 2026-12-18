<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ model: API.GwModel }>()
const channels = computed(() => {
  if (props.model.channels?.length) {
    return props.model.channels
  }
  return (props.model.channelIds ?? []).map((id, index) => ({
    id,
    name: props.model.channel_names?.[index] || (index === 0 ? props.model.channel_name : '') || `#${id}`,
    status: null,
  }))
})
const enabledCount = computed(() => channels.value.filter(channel => channel.status === 1).length)
const hasUnknownStatus = computed(() => channels.value.some(channel => ![1, 2, 3].includes(channel.status ?? 0)))
function statusText(status: number | null) {
  return ({ 1: '启用', 2: '手动禁用', 3: '自动禁用' } as Record<number, string>)[status ?? 0] || '状态未知'
}
</script>

<template>
  <div class="model-channels">
    <div v-for="channel in channels" :key="channel.id" :class="{ 'danger-text': channel.status === 2 || channel.status === 3 }">
      {{ channel.name }}（{{ statusText(channel.status) }}）
    </div>
    <small v-if="channels.length" :class="{ 'danger-text': enabledCount === 0 && !hasUnknownStatus }">
      启用渠道 {{ enabledCount }} / {{ channels.length }}<span v-if="hasUnknownStatus">（部分状态未知）</span>
    </small>
    <span v-else>未配置</span>
  </div>
</template>
