<template>
  <span class="operator-identity" :title="[name || (system ? '系统' : '—'), idLabel].filter(Boolean).join(' ')">
    <span class="operator-name">{{ name || (system ? '系统' : '—') }}</span>
    <span v-if="idLabel" class="operator-user-id">{{ idLabel }}</span>
  </span>
</template>

<script setup lang="ts">
  import { computed } from 'vue';

  const props = defineProps<{ name?: string | null; userId?: number | null; system?: boolean; showId?: boolean }>();
  const idLabel = computed(() => props.showId && props.userId != null && props.userId > 0 ? `用户ID：#${props.userId}` : '');
</script>

<style scoped>
  .operator-identity { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 4px; max-width: 100%; min-width: 0; vertical-align: middle; }
  .operator-name { max-width: 100%; min-width: 0; overflow: hidden; color: var(--ui-text); font-size: 14px; font-weight: 400; line-height: 22px; text-overflow: ellipsis; white-space: nowrap; }
  .operator-user-id { flex: 0 0 auto; color: var(--ui-placeholder); font-size: 12px; font-weight: 400; line-height: 20px; white-space: nowrap; }
</style>
