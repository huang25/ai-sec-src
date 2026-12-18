<template>
  <div class="pi-action-editor">
    <div class="pi-action-toolbar">
      <template v-if="view === 'list'">
        <span class="muted">共 {{ rows.length }} 个动作 · 读 {{ readCount }} / 写 {{ writeCount }}</span>
        <div class="pi-action-tools">
          <div class="ay-segmented" role="group" aria-label="动作编辑方式">
            <button type="button" :aria-pressed="mode === 'form'" @click="changeMode('form')">表单</button>
            <button type="button" :aria-pressed="mode === 'json'" @click="changeMode('json')">JSON</button>
          </div>
          <button v-if="mode === 'json'" class="ay-btn ay-btn-small" type="button" @click="formatJson">
            格式化
          </button>
          <button v-else class="ay-btn ay-btn-small" type="button" @click="startCreate">
            + 新增动作
          </button>
        </div>
      </template>

      <template v-else>
        <div class="pi-action-edit-title">
          <button class="ay-link" type="button" @click="cancelEdit">← 返回列表</button>
          <strong>{{ editingIndex >= 0 ? '编辑动作' : '新增动作' }}</strong>
        </div>
        <div class="pi-action-tools">
          <button class="ay-btn ay-btn-small ay-btn-primary" type="button" @click="saveDraft">
            保存动作
          </button>
          <button class="ay-btn ay-btn-small" type="button" @click="cancelEdit">取消</button>
        </div>
      </template>
    </div>

    <template v-if="mode === 'json' && view === 'list'">
      <ConsoleInput multiline
        :value="jsonText"
        :rows="14"
        class="pi-action-mono"
        spellcheck="false"
        placeholder="必须是动作数组"
        @update:value="onJsonInput"
      />
      <p v-if="jsonError" class="error" role="alert">{{ jsonError }}</p>
      <ConsoleHelp v-else >
        直接编辑 actions 数组；语法错误时不能保存，切回表单会重新解析。
      </ConsoleHelp>
    </template>

    <template v-else-if="view === 'list'">
      <div class="table-scroll">
      <table v-table-actions class="ay-table pi-action-table">
        <colgroup>
          <col style="width: 28%" />
          <col style="width: 12%" />
          <col style="width: 30%" />
          <col style="width: 8%" />
          <col style="width: 8%" />
          <col style="width: 14%" />
        </colgroup>
        <thead>
          <tr>
            <th>动作</th>
            <th>方法</th>
            <th>路径</th>
            <th>参数</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(action, index) in rows" :key="index">
            <td>
              <strong>{{ action.code || '(未命名)' }}</strong>
              <small v-if="action.name">{{ action.name }}</small>
            </td>
            <td><span class="badge">{{ (action.method ?? 'GET').toUpperCase() }}</span></td>
            <td>
              <code class="pi-action-path">{{ action.path || '—' }}</code>
            </td>
            <td>{{ paramsOf(action).length }}</td>
            <td>
              <span class="pi-action-state" :class="{ off: action.enabled === false }">
                {{ action.enabled === false ? '停用' : '启用' }}
              </span>
            </td>
            <td>
              <div class="pi-action-row-tools">
                <button class="ay-link" type="button" @click="startEdit(index)">编辑</button>
                <button class="ay-link danger-text" type="button" @click="remove(index)">删除</button>
              </div>
            </td>
          </tr>
          <tr v-if="!rows.length">
            <td colspan="6" class="empty">还没有动作，点「+ 新增动作」开始登记</td>
          </tr>
        </tbody>
      </table>
      </div>
    </template>

    <template v-else>
      <div class="pi-action-form">
        <div class="pi-action-grid">
          <label class="pi-action-field">
            <span>动作标识 code <i class="pi-required">*</i></span>
            <ConsoleInput
              :value="draft.code"
              placeholder="如 create_order"
              @update:value="(value?: string) => (draft.code = value ?? '')"
            />
            <p v-if="draftErrors.code" class="pi-field-error">{{ draftErrors.code }}</p>
          </label>

          <label class="pi-action-field">
            <span>显示名称</span>
            <ConsoleInput
              :value="draft.name ?? ''"
              placeholder="可选，默认用 code"
              @update:value="(value?: string) => (draft.name = value ?? '')"
            />
          </label>

          <label class="pi-action-field">
            <span>请求方法</span>
            <a-select
              :value="(draft.method ?? 'GET').toUpperCase()"
              :options="methodOptions"
              style="width: 100%"
              @update:value="(value?: unknown) => (draft.method = String(value ?? 'GET'))"
            />
          </label>

          <label class="pi-action-field">
            <span>读写语义</span>
            <a-select
              :value="draft.kind ?? 'read'"
              :options="kindOptions"
              style="width: 100%"
              @update:value="(value?: unknown) => (draft.kind = value === 'write' ? 'write' : 'read')"
            />
          </label>
        </div>

        <label class="pi-action-field pi-action-block">
          <span>请求路径 path <i class="pi-required">*</i></span>
          <ConsoleInput
            :value="draft.path ?? ''"
            placeholder="/api/orders/{orderId}"
            @update:value="(value?: string) => (draft.path = value ?? '')"
          />
          <p v-if="draftErrors.path" class="pi-field-error">{{ draftErrors.path }}</p>
        </label>

        <label class="pi-action-field pi-action-block">
          <span>接口说明（作为工具描述下发给模型）</span>
          <ConsoleInput multiline
            :value="draft.description ?? ''"
            :rows="2"
            placeholder="例如：按客户 ID 查询订单，返回订单号、金额与状态"
            @update:value="(value?: string) => (draft.description = value ?? '')"
          />
        </label>

        <div class="pi-action-section">
          <div class="pi-action-section-head">
            <span class="pi-action-section-title">
              参数
              <i class="pi-count">{{ paramsOf(draft).length }}</i>
            </span>
            <button class="ay-link" type="button" @click="addParam">+ 添加参数</button>
          </div>
          <ConsoleHelp >
            path 用 <code>{name}</code> 占位；GET / DELETE 只能声明 path 与 query
          </ConsoleHelp>
          <p v-if="draftErrors.params" class="pi-field-error">{{ draftErrors.params }}</p>

          <div v-if="paramsOf(draft).length" class="pi-param-list">
            <div v-for="(param, paramIndex) in paramsOf(draft)" :key="paramIndex" class="pi-param-row">
              <div class="pi-param-line">
                <ConsoleInput
                  :value="param.name"
                  placeholder="参数名，如 orderId"
                  @update:value="(value?: string) => updateParam(paramIndex, { name: value ?? '' })"
                />
                <a-select
                  :value="param.in"
                  :options="locationOptions"
                  @update:value="(value?: unknown) => updateParam(paramIndex, { in: toLocation(value) })"
                />
                <a-select
                  :value="param.type"
                  :options="typeOptions"
                  @update:value="(value?: unknown) => updateParam(paramIndex, { type: toParamType(value) })"
                />
                <a-checkbox
                  :checked="param.in === 'path' || param.required === true"
                  :disabled="param.in === 'path'"
                  @update:checked="(value: boolean) => updateParam(paramIndex, { required: value })"
                >
                  必填
                </a-checkbox>
                <button class="ay-link danger-text" type="button" @click="removeParam(paramIndex)">
                  删除
                </button>
              </div>
              <ConsoleInput
                :value="param.description ?? ''"
                placeholder="参数说明（模型可见，可选）"
                @update:value="(value?: string) => updateParam(paramIndex, { description: value ?? '' })"
              />
            </div>
          </div>
          <ConsoleHelp v-else >
            未声明参数：模型可传任意参数，GET / DELETE 拼成 query，其它方法整体作为 JSON body
          </ConsoleHelp>
        </div>

        <div class="pi-action-section">
          <div class="pi-action-section-head">
            <span class="pi-action-section-title">请求设置</span>
          </div>
          <div class="pi-action-grid">
            <label class="pi-action-field">
              <span>请求体格式（POST / PUT / PATCH 生效）</span>
              <a-select
                :value="draft.contentType ?? 'json'"
                :options="contentTypeOptions"
                style="width: 100%"
                @update:value="(value?: unknown) => (draft.contentType = value === 'form' ? 'form' : 'json')"
              />
            </label>
            <label class="pi-action-field">
              <span>超时（毫秒，1000–55000）</span>
              <a-input-number
                :value="draft.timeoutMs ?? 30000"
                :min="1000"
                :max="55000"
                :step="1000"
                style="width: 100%"
                @update:value="(value?: number | string | null) => (draft.timeoutMs = typeof value === 'number' ? value : 30000)"
              />
            </label>
          </div>
          <label class="pi-action-field pi-action-block">
            <span>动作级请求头（可选，覆盖系统级同名头）</span>
            <PiKeyValueEditor
              :model-value="draft.headers ?? {}"
              @update:model-value="(value: Record<string, string>) => (draft.headers = value)"
            />
          </label>
        </div>

        <div class="pi-action-flags">
          <a-checkbox
            :checked="draft.enabled !== false"
            @update:checked="(value: boolean) => (draft.enabled = value)"
          >
            启用
          </a-checkbox>
        </div>
      </div>
    </template>
  </div>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
  import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
  import type {
    PiExtAction,
    PiExtActionParam,
    PiExtParamLocation,
    PiExtParamType,
  } from '@/api/backend/api/piCatalog';
  import PiKeyValueEditor from './PiKeyValueEditor.vue';

  /**
   * 外部系统动作目录编辑器（仅 http_api）。
   *
   * 列表用表格承载，新增/编辑进入独立表单，避免把长表单直接铺在弹窗里；
   * 也可以切到 JSON 直接编辑 actions 数组。参数表决定模型能看到的 schema，
   * `description` 会作为工具描述下发给模型。
   */
  defineOptions({
    name: 'PiExtActionsEditor',
  });

  const props = defineProps<{
    modelValue: PiExtAction[];
  }>();

  const emit = defineEmits<{
    'update:modelValue': [value: PiExtAction[]];
    /** JSON 模式语法错误时通知父级阻止保存 */
    'update:valid': [value: boolean];
  }>();

  const kindOptions: { label: string; value: 'read' | 'write' }[] = [
    { label: '读', value: 'read' },
    { label: '写', value: 'write' },
  ];

  const methodOptions = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({
    label: value,
    value,
  }));

  const locationOptions: { label: string; value: PiExtParamLocation }[] = [
    { label: 'path', value: 'path' },
    { label: 'query', value: 'query' },
    { label: 'body', value: 'body' },
  ];

  const typeOptions = ['string', 'number', 'integer', 'boolean', 'object', 'array'].map((value) => ({
    label: value,
    value,
  }));

  const contentTypeOptions = [
    { label: 'JSON', value: 'json' },
    { label: '表单 urlencoded', value: 'form' },
  ];

  const mode = ref<'form' | 'json'>('form');
  const view = ref<'list' | 'edit'>('list');
  const rows = ref<PiExtAction[]>([]);
  const draft = ref<PiExtAction>(blankAction());
  const editingIndex = ref(-1);
  /** 字段级校验错误：分别显示在动作标识、请求路径和参数区下方 */
  const draftErrors = reactive({ code: '', path: '', params: '' });
  const jsonText = ref('');
  const jsonError = ref('');
  /** 自己刚发出的数组指纹，避免父级回写时重建列表 */
  let lastEmitted = '';

  const readCount = computed(() => rows.value.filter((item) => item.kind !== 'write').length);
  const writeCount = computed(() => rows.value.filter((item) => item.kind === 'write').length);

  const paramsOf = (action: PiExtAction) => (Array.isArray(action.params) ? action.params : []);

  function blankAction(): PiExtAction {
    return {
      code: '',
      name: '',
      description: '',
      kind: 'read',
      method: 'GET',
      path: '',
      params: [],
      headers: {},
      contentType: 'json',
      timeoutMs: 30000,
      enabled: true,
    };
  }

  /** 只做浅层补全的克隆：JSON 模式写什么就发什么，不擅自增删键 */
  function cloneAction(action: PiExtAction): PiExtAction {
    const clone: PiExtAction = { ...action };
    if (Array.isArray(action.params)) clone.params = action.params.map((param) => ({ ...param }));
    if (action.headers) clone.headers = { ...action.headers };
    return clone;
  }

  watch(
    () => props.modelValue,
    (value) => {
      const fingerprint = JSON.stringify(value ?? []);
      if (fingerprint === lastEmitted) return;
      rows.value = (value ?? []).map(cloneAction);
      view.value = 'list';
      if (mode.value === 'json') jsonText.value = JSON.stringify(rows.value, null, 2);
    },
    { immediate: true },
  );

  /** 同步一次初始有效性，之后由模式与语法错误驱动 */
  onMounted(() => emit('update:valid', true));

  // 切到整体 JSON 模式时本组件会卸载，此时以整段配置为准，不能再拦截保存
  onBeforeUnmount(() => emit('update:valid', true));

  // 正在编辑单条动作时也视为未就绪：阻止外层保存把未保存的草稿静默丢掉
  watch(
    [view, mode, jsonError],
    () => emit(
      'update:valid',
      view.value === 'list' && (mode.value === 'form' || jsonError.value === ''),
    ),
  );

  function commit() {
    const next = rows.value.map(cloneAction);
    lastEmitted = JSON.stringify(next);
    emit('update:modelValue', next);
  }

  function resetDraftErrors() {
    draftErrors.code = '';
    draftErrors.path = '';
    draftErrors.params = '';
  }

  // 用户改字段时清掉对应错误，避免已经改对了提示还挂着
  watch(() => [draft.value.code, draft.value.path], () => {
    draftErrors.code = '';
    draftErrors.path = '';
  });

  function startCreate() {
    draft.value = blankAction();
    editingIndex.value = -1;
    resetDraftErrors();
    view.value = 'edit';
  }

  function startEdit(index: number) {
    draft.value = cloneAction(rows.value[index]);
    editingIndex.value = index;
    resetDraftErrors();
    view.value = 'edit';
  }

  function cancelEdit() {
    view.value = 'list';
    resetDraftErrors();
  }

  function saveDraft() {
    resetDraftErrors();
    const code = draft.value.code.trim();
    if (code === '') {
      draftErrors.code = '请填写动作标识 code';
      return;
    }
    if (rows.value.some((item, index) => index !== editingIndex.value && item.code === code)) {
      draftErrors.code = `动作标识已存在：${code}`;
      return;
    }

    const path = (draft.value.path ?? '').trim();
    if (path === '') {
      draftErrors.path = '请填写请求路径 path';
      return;
    }

    const method = (draft.value.method ?? 'GET').toUpperCase();
    const readOnly = ['GET', 'DELETE', 'HEAD', 'OPTIONS'].includes(method);
    const names = new Set<string>();
    for (const [paramIndex, param] of paramsOf(draft.value).entries()) {
      const name = param.name.trim();
      if (name === '') continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) {
        draftErrors.params = `第 ${paramIndex + 1} 个参数名不合法：${name}`;
        return;
      }
      if (names.has(name)) {
        draftErrors.params = `第 ${paramIndex + 1} 个参数名重复：${name}`;
        return;
      }
      names.add(name);
      if (readOnly && param.in === 'body') {
        draftErrors.params = `第 ${paramIndex + 1} 个参数声明为 body，但 ${method} 不允许 body 参数`;
        return;
      }
    }

    // path 里的 {name} 必须有同名 path 参数，否则请求地址替换不完整
    for (const matched of path.matchAll(/\{([^}]+)\}/g)) {
      const placeholder = matched[1];
      const covered = paramsOf(draft.value).some(
        (param) => param.name.trim() === placeholder && param.in === 'path',
      );
      if (!covered) {
        draftErrors.path = `路径占位符 {${placeholder}} 缺少同名 path 参数`;
        return;
      }
    }

    const next = cloneAction({ ...draft.value, code, method, path });
    if (editingIndex.value >= 0) rows.value[editingIndex.value] = next;
    else rows.value.push(next);
    view.value = 'list';
    resetDraftErrors();
    commit();
  }

  function remove(index: number) {
    rows.value.splice(index, 1);
    commit();
  }

  function addParam() {
    draftErrors.params = '';
    draft.value = {
      ...draft.value,
      params: [
        ...paramsOf(draft.value),
        { name: '', in: 'query', type: 'string', required: false, description: '' },
      ],
    };
  }

  function updateParam(paramIndex: number, patch: Partial<PiExtActionParam>) {
    draftErrors.params = '';
    const params = paramsOf(draft.value).map((item, current) =>
      current === paramIndex ? { ...item, ...patch } : item,
    );
    // path 参数必须存在，否则请求路径替换不完整
    if (patch.in === 'path' && params[paramIndex]) {
      params[paramIndex] = { ...params[paramIndex], required: true };
    }
    draft.value = { ...draft.value, params };
  }

  function removeParam(paramIndex: number) {
    draftErrors.params = '';
    draft.value = {
      ...draft.value,
      params: paramsOf(draft.value).filter((_, current) => current !== paramIndex),
    };
  }

  function toLocation(value: unknown): PiExtParamLocation {
    return value === 'path' || value === 'body' ? value : 'query';
  }

  function toParamType(value: unknown): PiExtParamType {
    return value === 'number' || value === 'integer' || value === 'boolean'
      || value === 'object' || value === 'array'
      ? value
      : 'string';
  }

  function parseActions(text: string): PiExtAction[] | null {
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        jsonError.value = '动作必须是 JSON 数组';
        return null;
      }
      if (parsed.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
        jsonError.value = '每个动作必须是一个 JSON 对象';
        return null;
      }
      const codes = new Set<string>();
      for (const item of parsed as PiExtAction[]) {
        const code = typeof item.code === 'string' ? item.code.trim() : '';
        if (code === '') continue;
        if (codes.has(code)) {
          jsonError.value = `动作标识重复：${code}`;
          return null;
        }
        codes.add(code);
      }
      jsonError.value = '';
      return parsed as PiExtAction[];
    } catch {
      jsonError.value = 'JSON 语法错误，请检查引号、括号与逗号';
      return null;
    }
  }

  function onJsonInput(value?: string) {
    jsonText.value = value ?? '';
    const parsed = parseActions(jsonText.value);
    if (!parsed) return;
    rows.value = parsed.map(cloneAction);
    commit();
  }

  function formatJson() {
    const parsed = parseActions(jsonText.value);
    if (!parsed) return;
    jsonText.value = JSON.stringify(parsed, null, 2);
  }

  function changeMode(next: string) {
    if (next === mode.value) return;
    if (next === 'json') {
      jsonText.value = JSON.stringify(rows.value.map(cloneAction), null, 2);
      jsonError.value = '';
      mode.value = 'json';
      return;
    }
    const parsed = parseActions(jsonText.value);
    if (!parsed) return;
    rows.value = parsed.map(cloneAction);
    jsonError.value = '';
    mode.value = 'form';
  }
</script>

<style lang="less">
  .ay-scope {
    .pi-required {
      margin-left: 2px;
      color: #ff4d4f;
      font-style: normal;
    }

    .pi-field-error {
      margin: 4px 0 0;
      color: #ff4d4f;
      font-size: 12px;
      line-height: 1.5;
    }

    .pi-action-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }

    .pi-action-tools {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    /* 动作区是嵌套表单，按钮比页面级 ay-btn 收一档，避免整块显得臃肿 */
    .pi-action-tools .ay-btn {
      min-height: 30px;
      padding: 4px 12px;
      border-radius: 6px;
      font-size: 12px;
    }

    .pi-action-edit-title {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
    }

    .pi-action-edit-title strong {
      font-size: 13px;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-action-table {
      min-width: 0;
      table-layout: fixed;
    }

    .pi-action-table th,
    .pi-action-table td {
      padding: 9px 8px;
      font-size: 12px;
      white-space: nowrap;
    }

    .pi-action-table th {
      font-size: 12px;
      padding: 8px;
    }

    /* 覆盖页面级表格给第 4 列加的最小宽度，否则「参数」列会被撑开 */
    .pi-action-table td:nth-child(4) {
      min-width: 0;
      max-width: none;
      white-space: nowrap;
    }

    .pi-action-table td strong {
      display: block;
      overflow: hidden;
      font-size: 12px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .pi-action-table td small {
      display: block;
      overflow: hidden;
      margin-top: 2px;
      font-size: 12px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .pi-action-path {
      display: block;
      overflow: hidden;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--ay-muted, #7b8aa3);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .pi-action-state {
      font-size: 12px;
      color: var(--ui-success);
    }

    .pi-action-state.off {
      color: var(--ay-muted, #7b8aa3);
    }

    .pi-action-row-tools {
      display: flex;
      gap: 10px;
      align-items: center;
    }

    .pi-action-row-tools .ay-link {
      font-size: 12px;
    }

    .pi-action-form {
      padding-top: 2px;
    }

    .pi-action-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px 12px;
    }

    .pi-action-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      font-size: 12px;
      color: var(--ay-muted, #7b8aa3);
    }

    .pi-action-block {
      margin-top: 10px;
    }

    .pi-action-section {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px dashed var(--ay-border, #e4ebf6);
    }

    .pi-action-section-head {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
    }

    .pi-action-section-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-count {
      padding: 0 6px;
      border-radius: 9px;
      background: #e8effe;
      color: var(--ui-accent);
      font-size: 12px;
      font-style: normal;
      line-height: 18px;
    }

    .pi-action-hint {
      margin: 6px 0 8px;
      font-size: 12px;
      line-height: 1.5;
      color: var(--ay-muted, #7b8aa3);
    }

    .pi-action-hint code {
      padding: 0 3px;
      border-radius: 3px;
      background: #eef3fb;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }

    .pi-param-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .pi-param-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      border: 1px solid var(--ay-border, #e4ebf6);
      border-radius: 8px;
      background: #fbfdff;
    }

    .pi-param-line {
      display: grid;
      grid-template-columns: minmax(110px, 1fr) 82px 92px auto auto;
      gap: 6px;
      align-items: center;
    }

    .pi-action-flags {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      align-items: center;
      margin-top: 14px;
      font-size: 13px;
    }

    .pi-action-mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
    }
  }
</style>
