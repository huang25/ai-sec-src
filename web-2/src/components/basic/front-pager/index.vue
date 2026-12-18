<template>
  <div class="table-footer review-pagination" role="group" :aria-label="`${label}分页`">
    <span v-if="showTotal">共 {{ total }} 条记录</span>
    <div>
      <ConsoleSelect
        v-if="sizeOptions.length"
        :model-value="size"
        :options="sizeChoices"
        :disabled="disabled"
        :aria-label="`${label}每页条数`"
        @update:model-value="onSizeChange"
      />
      <SemiPagination
        class-name="console-pagination"
        :current-page="current"
        :total="Math.max(1, total)"
        :page-size="size"
        :disabled="disabled"
        :show-quick-jumper="false"
        @page-change="go"
      />
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed } from 'vue';
  import SemiPagination from '@kousum/semi-ui-vue/dist/pagination';
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';

  defineOptions({
    name: 'FrontPager',
  });

  const props = withDefaults(
    defineProps<{
      modelValue?: number;
      total?: number;
      size?: number;
      label?: string;
      sizeOptions?: number[];
      showTotal?: boolean;
      disabled?: boolean;
    }>(),
    {
      modelValue: 1,
      total: 0,
      size: 10,
      label: '',
      sizeOptions: () => [5, 10, 20],
      showTotal: true,
    },
  );

  const emit = defineEmits<{
    (e: 'update:modelValue', value: number): void;
    (e: 'update:size', value: number): void;
    (e: 'change', current: number, size: number): void;
  }>();

  const pages = computed(() => Math.max(1, Math.ceil(props.total / props.size)));
  const current = computed(() => Math.max(1, Math.min(props.modelValue, pages.value)));
  const sizeChoices = computed(() => props.sizeOptions.map(size => ({ label: `${size} 条 / 页`, value: size })));

  function go(value: number) {
    if (value < 1 || value > pages.value) return;
    // 父级页码越界（如末页数据被删空）时 current 会被 clamp 到末页，
    // 父级 modelValue 仍是失效值；此时点这一页也要回传，否则父级状态永远纠正不过来。
    if (value === props.modelValue) return;
    emit('update:modelValue', value);
    emit('change', value, props.size);
  }

  function onSizeChange(value: number | undefined) {
    if (!value || value === props.size) return;
    emit('update:size', value);
    // 换条数后页码要归位到第 1 页：只在确实不在第 1 页时才回发。
    // 父级的「换条数」处理里通常已经把页码重置为 1，无条件回发会让父级再取一次同样的数据
    // （页码事件走另一条 handler，换一次条数发出两个一模一样的请求）。
    if (props.modelValue !== 1) emit('update:modelValue', 1);
    emit('change', 1, value);
  }
</script>

<style scoped>
  .table-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }
  .table-footer > div {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
  }
</style>
