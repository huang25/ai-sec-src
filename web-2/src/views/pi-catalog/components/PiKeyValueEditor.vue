<template>
  <div class="pi-kv-editor">
    <div v-for="(row, index) in rows" :key="index" class="pi-kv-row">
      <ConsoleInput
        :value="row.key"
        :placeholder="keyPlaceholder"
        @update:value="(value?: string) => updateRow(index, { key: value ?? '' })"
      />
      <ConsoleInput
        :value="row.value"
        :placeholder="valuePlaceholder"
        @update:value="(value?: string) => updateRow(index, { value: value ?? '' })"
      />
      <button class="ay-link danger-text" type="button" @click="removeRow(index)">删除</button>
    </div>
    <div v-if="!rows.length" class="pi-kv-empty">还没有条目</div>
    <button class="ay-link" type="button" @click="addRow">+ 添加一行</button>
  </div>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import { ref, watch } from 'vue';

  /**
   * 键值对编辑器（headers / env）。
   *
   * 对象在 JSON 里没有稳定的行标识，内部用行数组承载编辑态；
   * 每次改动整体回写对象，父级（PiConfigEditor）负责序列化回 JSON 文本。
   */
  defineOptions({
    name: 'PiKeyValueEditor',
  });

  const props = withDefaults(
    defineProps<{
      modelValue?: Record<string, string>;
      keyPlaceholder?: string;
      valuePlaceholder?: string;
    }>(),
    {
      modelValue: () => ({}),
      keyPlaceholder: '名称，如 Authorization',
      valuePlaceholder: '值，如 Bearer sk-xxx',
    },
  );

  const emit = defineEmits<{ 'update:modelValue': [value: Record<string, string>] }>();

  interface KvRow {
    key: string;
    value: string;
  }

  const rows = ref<KvRow[]>([]);
  /** 自己刚发出的对象指纹，用于区分外部赋值，避免打断正在输入的行 */
  let lastEmitted = '';

  function toRows(value?: Record<string, string>): KvRow[] {
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).map(([key, item]) => ({ key, value: String(item) }));
  }

  watch(
    () => props.modelValue,
    (value) => {
      const fingerprint = JSON.stringify(value ?? {});
      if (fingerprint === lastEmitted) return;
      rows.value = toRows(value);
    },
    { immediate: true },
  );

  function commit() {
    const record: Record<string, string> = {};
    for (const row of rows.value) {
      const key = row.key.trim();
      if (key !== '') record[key] = row.value;
    }
    lastEmitted = JSON.stringify(record);
    emit('update:modelValue', record);
  }

  function updateRow(index: number, patch: Partial<KvRow>) {
    rows.value[index] = { ...rows.value[index], ...patch };
    commit();
  }

  function addRow() {
    rows.value.push({ key: '', value: '' });
  }

  function removeRow(index: number) {
    rows.value.splice(index, 1);
    commit();
  }
</script>

<style lang="less">
  .ay-scope {
    .pi-kv-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto;
      gap: 8px;
      align-items: center;
      margin-bottom: 8px;
    }

    .pi-kv-empty {
      margin-bottom: 8px;
      font-size: 12px;
      color: var(--ay-muted, #7b8aa3);
    }
  }
</style>
