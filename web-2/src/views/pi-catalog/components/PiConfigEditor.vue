<template>
  <div class="pi-config-editor">
    <div class="pi-config-head">
      <div v-if="showTitle" class="pi-config-title">
        {{ title }}
        <ConsoleHelp v-if="hint" :text="hint" />
      </div>
      <div class="pi-config-actions">
        <div class="ay-segmented" role="group" aria-label="配置编辑方式">
          <button
            v-for="option in modeOptions"
            :key="option.value"
            type="button"
            :aria-pressed="mode === option.value"
            @click="changeMode(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <button v-if="mode === 'json'" class="ay-btn ay-btn-small" type="button" @click="formatJson">
          格式化
        </button>
        <slot name="actions" />
      </div>
    </div>

    <template v-if="mode === 'form'">
      <div :class="{ 'pi-config-grid': columns === 2 }">
        <a-form-item
          v-for="field in visibleFields"
          :key="field.key"
          :class="{ 'pi-span-2': columns === 2 && field.span === 2 }"
          :required="field.required"
          :validate-status="errors[field.key] ? 'error' : undefined"
          :help="errors[field.key] || undefined"
        >
        <template #label>{{ field.label }}<ConsoleHelp v-if="field.help" :text="field.help" /></template>
        <ConsoleInput
          v-if="field.type === 'text'"
          :value="stringValue(field.key)"
          :placeholder="field.placeholder"
          allow-clear
          @update:value="(value?: string) => setValue(field.key, value ?? '')"
        />
        <ConsoleInput multiline
          v-else-if="field.type === 'textarea'"
          :value="stringValue(field.key)"
          :rows="field.rows ?? 3"
          :placeholder="field.placeholder"
          class="pi-config-mono"
          @update:value="(value?: string) => setValue(field.key, value ?? '')"
        />
        <a-input-number
          v-else-if="field.type === 'number'"
          :value="numberValue(field.key)"
          :min="field.min"
          :max="field.max"
          :step="field.step"
          :placeholder="field.placeholder"
          style="width: 100%"
          @update:value="(value?: number | string | null) => setValue(field.key, value ?? undefined)"
        />
        <a-select
          v-else-if="field.type === 'select'"
          :value="stringValue(field.key)"
          :options="field.options ?? []"
          :placeholder="field.placeholder"
          style="width: 100%"
          @update:value="(value?: unknown) => setValue(field.key, value === undefined ? '' : value)"
        />
        <a-switch
          v-else-if="field.type === 'switch'"
          :checked="booleanValue(field.key)"
          @update:checked="(value: boolean) => setValue(field.key, value)"
        />
        <PiKeyValueEditor
          v-else-if="field.type === 'keyValue'"
          :model-value="recordValue(field.key)"
          @update:model-value="(value: Record<string, string>) => setValue(field.key, value)"
        />
        <ConsoleInput multiline
          v-else-if="field.type === 'lines'"
          :value="linesValue(field.key)"
          :rows="field.rows ?? 3"
          :placeholder="field.placeholder"
          class="pi-config-mono"
          @update:value="(value?: string) => setLines(field.key, value ?? '')"
        />
        </a-form-item>
      </div>

      <slot name="extra" :config="draft" :commit="commit" />

      <ConsoleHelp v-if="extraKeys.length">
        以下字段表单未覆盖，切到 JSON 模式可改：{{ extraKeys.join('、') }}
      </ConsoleHelp>
    </template>

    <template v-else>
      <ConsoleInput multiline
        v-model:value="text"
        :rows="jsonRows"
        class="pi-config-mono"
        spellcheck="false"
        placeholder="必须是 JSON 对象"
      />
      <p v-if="jsonError" class="error" role="alert">{{ jsonError }}</p>
      <p v-else-if="Object.keys(errors).length" class="error" role="alert">
        连接配置缺少必填项：{{ Object.values(errors).join('；') }}
      </p>
      <ConsoleHelp v-else>
        直接编辑 JSON，保存时按文本解析；切回表单会重新读取当前文本。
      </ConsoleHelp>
    </template>
  </div>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
  import { computed, ref, watch } from 'vue';
  import type { PiConfigField } from './pi-config';
  import PiKeyValueEditor from './PiKeyValueEditor.vue';

  /**
   * config JSON 的双模式编辑器：表单填写 / JSON 直编。
   *
   * JSON 文本是唯一数据源，父级保存逻辑不用改；表单模式在内部把文本解析成草稿对象，
   * 字段改动后重新序列化回文本。未纳入表单的键原样保留，不会因为切模式丢字段。
   */
  defineOptions({
    name: 'PiConfigEditor',
  });

  const props = withDefaults(
    defineProps<{
      fields: PiConfigField[];
      title?: string;
      /** 外部已有区块标题时可关掉内部标题，只保留模式切换 */
      showTitle?: boolean;
      hint?: string;
      jsonRows?: number;
      /** 字段列数：弹窗里用 2 列更紧凑 */
      columns?: number;
      /** 由插槽单独编辑的键（如 actions），不计入「表单未覆盖」提示 */
      coveredKeys?: string[];
      /** 字段级校验错误：key 对应 PiConfigField.key，显示在该字段下方 */
      errors?: Record<string, string>;
    }>(),
    {
      title: '连接配置',
      showTitle: true,
      hint: '',
      jsonRows: 14,
      columns: 1,
      coveredKeys: () => [],
      errors: () => ({}),
    },
  );

  const text = defineModel<string>({ default: '' });

  const modeOptions = [
    { label: '表单', value: 'form' },
    { label: 'JSON', value: 'json' },
  ] as const;

  /** 表单 / JSON 模式对外可见，便于父级在 JSON 模式下调整其它区块 */
  const mode = defineModel<'form' | 'json'>('mode', { default: 'form' });
  const draft = ref<Record<string, unknown>>({});
  const jsonError = ref('');
  /** 自己写回文本时记下指纹，避免 watch 再把文本解析回来覆盖正在编辑的草稿 */
  let lastEmitted = '';

  function parse(value: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        jsonError.value = '连接配置必须是 JSON 对象';
        return null;
      }
      jsonError.value = '';
      return parsed as Record<string, unknown>;
    } catch {
      jsonError.value = '连接配置 JSON 语法错误，请检查引号、括号与逗号';
      return null;
    }
  }

  watch(
    text,
    (value) => {
      if (value === lastEmitted) return;
      const parsed = parse(value);
      // JSON 模式下只校验、不覆盖草稿：用户正在敲的半成品不能被打断
      if (parsed && mode.value === 'form') draft.value = parsed;
    },
    { immediate: true },
  );

  const visibleFields = computed(() =>
    props.fields.filter((field) => !field.visibleWhen || field.visibleWhen(draft.value)),
  );

  const extraKeys = computed(() => {
    const known = new Set([
      ...props.fields.map((field) => field.key),
      ...(props.coveredKeys ?? []),
    ]);
    return Object.keys(draft.value).filter((key) => !known.has(key));
  });

  function commit() {
    const next = JSON.stringify(draft.value, null, 2);
    if (next === text.value) return;
    lastEmitted = next;
    text.value = next;
  }

  function setValue(key: string, value: unknown) {
    draft.value[key] = value;
    commit();
  }

  function stringValue(key: string) {
    const value = draft.value[key];
    if (typeof value === 'string') return value;
    return value === undefined || value === null ? '' : String(value);
  }

  function numberValue(key: string) {
    const value = draft.value[key];
    return typeof value === 'number' ? value : undefined;
  }

  function booleanValue(key: string) {
    return draft.value[key] === true;
  }

  function recordValue(key: string) {
    const value = draft.value[key];
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, string>)
      : {};
  }

  function linesValue(key: string) {
    const value = draft.value[key];
    return Array.isArray(value) ? value.map((item) => String(item)).join('\n') : '';
  }

  function setLines(key: string, value: string) {
    setValue(
      key,
      value
        .split('\n')
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    );
  }

  function changeMode(next: string) {
    if (next === mode.value) return;
    if (next === 'json') {
      parse(text.value);
      mode.value = 'json';
      return;
    }
    const parsed = parse(text.value);
    if (!parsed) return; // 文本不合法时留在 JSON 模式，错误已显示
    draft.value = parsed;
    mode.value = 'form';
  }

  function formatJson() {
    const parsed = parse(text.value);
    if (!parsed) return;
    const next = JSON.stringify(parsed, null, 2);
    lastEmitted = next;
    text.value = next;
    draft.value = parsed;
  }
</script>

<style lang="less">
  .ay-scope {
    .pi-config-head {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      margin: 2px 0 14px;
    }

    .pi-config-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-config-title .muted {
      margin-left: 6px;
      font-size: 12px;
      font-weight: 400;
    }

    .pi-config-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-left: auto;
    }

    .pi-config-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 16px;
    }

    .pi-config-grid .pi-span-2 {
      grid-column: 1 / -1;
    }

    .pi-config-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }

    @media (max-width: 760px) {
      .pi-config-grid {
        grid-template-columns: 1fr;
      }
    }

    .pi-config-help {
      margin: 6px 0 0;
      font-size: 12px;
      line-height: 1.5;
      color: var(--ay-muted, #7b8aa3);
    }
  }
</style>
