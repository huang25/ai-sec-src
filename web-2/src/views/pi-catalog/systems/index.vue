<template>
  <div class="pi-catalog-page">
    <section class="ay-panel resource-panel">
      <div class="ay-panel-inner">
        <div class="table-toolbar">
          <div class="filters">
            <ConsoleSearch class="search-input" v-model="query" placeholder="系统标识 / 名称" aria-label="外部系统筛选" />
          </div>
          <div class="ay-actions">
            <button class="ay-btn ay-btn-small" type="button" @click="load()">刷新</button>
            <button class="ay-btn ay-btn-small ay-btn-primary" type="button" @click="openCreate">
              <Icon class="icon" icon="ant-design:plus-outlined" />登记系统
            </button>
          </div>
        </div>

        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="muted">{{ notice }}</p>

        <div class="table-scroll">
          <table v-table-actions class="ay-table pi-system-table">
            <colgroup>
              <col style="width: 150px" />
              <col style="width: 170px" />
              <col style="width: 110px" />
              <col style="width: 90px" />
              <col />
              <col style="width: 90px" />
              <col style="width: 140px" />
            </colgroup>
            <thead>
              <tr>
                <th>标识</th>
                <th>名称</th>
                <th>调用方式</th>
                <th>动作数</th>
                <th>出网名单</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.code">
                <td><strong>{{ row.code }}</strong></td>
                <td>{{ row.name }}</td>
                <td>
                  <span class="badge">{{ callModeLabel(row) }}</span>
                </td>
                <td>
                  {{
                    row.callMode === 'mcp'
                      ? (actionCount(row) ? `${actionCount(row)}（历史动作）` : '运行时发现')
                      : actionCount(row)
                  }}
                </td>
                <td class="pi-wrap">
                  <code v-if="egressOf(row).length" class="pi-code">
                    {{ egressOf(row).join(', ') }}
                  </code>
                  <span v-else class="muted">不允许出网</span>
                </td>
                <td>
                  <span class="status" :class="{ disabled: row.status !== 'active' }">
                    <i class="dot" />{{ row.status === 'active' ? '启用' : '停用' }}
                  </span>
                </td>
                <td>
                  <div class="review-row-actions">
                    <button class="ay-link" type="button" @click="openEdit(row)">编辑</button>
                    <button class="ay-link danger-text" type="button" @click="confirmRemove(row)">
                      删除
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="!rows.length">
                <td colspan="7" class="empty">
                  {{
                    loading
                      ? '加载中…'
                      : query.trim()
                        ? '没有匹配的外部系统'
                        : '还没有外部系统'
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <FrontPager
          :model-value="page"
          :size="pageSize"
          :total="total"
          label="外部系统"
          @update:model-value="load"
          @update:size="changePageSize"
        />

        <div class="info-strip">
          <Icon class="icon" icon="ant-design:info-circle-outlined" />
          <span>有业务语义的系统。HTTP API 需登记动作；MCP 类型登记地址、传输方式与凭据，工具由工作流整选后在运行时发现。</span>
        </div>
      </div>
    </section>

    <ConsoleDialog wrap-class-name="workflow-dialog external-system-dialog"
      v-model:open="modalOpen"
      :title="editing ? `外部系统 · ${editing.code}` : '登记外部系统'"
      width="920px"
      :confirm-loading="saving"
      :mask-closable="false"
      :ok-button-props="{ disabled: saving }"
      ok-text="保存"
      cancel-text="取消"
      destroy-on-close
      @ok="save"
    >
      <FrontScope class="workflow-surface">
        <a-form layout="vertical" class="pi-modal-form" :disabled="saving">
          <div class="pi-form-stack">
            <section class="pi-form-section">
              <header class="pi-form-section-head">
                <span class="pi-form-section-icon">
                  <Icon class="icon" icon="ant-design:idcard-outlined" />
                </span>
                <div>
                  <strong>基本信息</strong>
                  <p>系统标识用于工作流引用，创建后不可修改。</p>
                </div>
              </header>
              <div class="pi-form-section-body">
                <div class="pi-form-grid">
                  <a-form-item
                    label="标识（code）"
                    required
                    :extra="editing ? '创建后不可修改' : '2–80 位字母、数字、下划线或短横线，且以字母或数字开头'"
                    :validate-status="fieldErrors.code ? 'error' : undefined"
                    :help="fieldErrors.code || undefined"
                  >
                    <ConsoleInput
                      v-model:value="form.code"
                      :disabled="!!editing"
                      :maxlength="80"
                      placeholder="如 crm-prod"
                    />
                  </a-form-item>
                  <a-form-item
                    label="名称"
                    required
                    :validate-status="fieldErrors.name ? 'error' : undefined"
                    :help="fieldErrors.name || undefined"
                  >
                    <ConsoleInput v-model:value="form.name" :maxlength="120" />
                  </a-form-item>
                </div>
                <a-form-item label="说明">
                  <ConsoleInput
                    v-model:value="form.description"
                    :maxlength="500"
                    placeholder="可选，一句话说明这个业务系统提供什么能力"
                  />
                </a-form-item>
              </div>
            </section>

            <section class="pi-form-section">
              <header class="pi-form-section-head">
                <span class="pi-form-section-icon">
                  <Icon class="icon" icon="ant-design:api-outlined" />
                </span>
                <div>
                  <strong>连接配置</strong>
                  <p>决定平台怎么调用这个系统；凭据明文写在 headers 里。</p>
                </div>
              </header>
              <div class="pi-form-section-body">
                <PiConfigEditor
                  v-model="form.configText"
                  v-model:mode="configMode"
                  :fields="extFields"
                  :errors="configErrors"
                  :show-title="false"
                  :columns="2"
                  :json-rows="14"
                  :covered-keys="['actions']"
                />

              </div>
            </section>

            <section v-if="formCallMode !== 'mcp'" class="pi-form-section">
              <header class="pi-form-section-head">
                <span class="pi-form-section-icon">
                  <Icon class="icon" icon="ant-design:thunderbolt-outlined" />
                </span>
                <div>
                  <strong>动作目录</strong>
                  <p>只有登记过的动作才能被工作流引用；参数表决定模型能传什么。</p>
                </div>
              </header>
              <div class="pi-form-section-body">
                <PiExtActionsEditor
                  v-if="configMode === 'form'"
                  :model-value="actionsOf(configDraft)"
                  @update:model-value="updateActions"
                  @update:valid="actionsValid = $event"
                />
                <p v-if="actionsError" class="pi-field-error">{{ actionsError }}</p>
              </div>
            </section>

            <section class="pi-form-section">
              <header class="pi-form-section-head">
                <span class="pi-form-section-icon">
                  <Icon class="icon" icon="ant-design:global-outlined" />
                </span>
                <div>
                  <strong>出网名单</strong>
                  <p>留空表示不允许出网；保存时会自动补上服务地址的 host。</p>
                </div>
              </header>
              <div class="pi-form-section-body">
                <a-form-item label="允许出网的域名">
                  <a-select
                    v-model:value="form.egressAllowlist"
                    mode="tags"
                    placeholder="输入域名后回车，如 crm.example.com"
                    :open="false"
                  />
                </a-form-item>
              </div>
            </section>
          </div>
        </a-form>
      </FrontScope>
    </ConsoleDialog>
  </div>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleDialog from '@/components/basic/console-dialog/ConsoleDialog.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { computed, onMounted, reactive, ref, watch } from 'vue';
  import { Modal } from 'ant-design-vue';
  import type { PiExtAction, PiExtSystem } from '@/api/backend/api/piCatalog';
  import { piCatalogApi } from '@/api/backend/api/piCatalog';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { Icon } from '@/components/basic/icon';
  import FrontScope from '@/components/basic/front-scope/index.vue';
  import PiConfigEditor from '../components/PiConfigEditor.vue';
  import PiExtActionsEditor from '../components/PiExtActionsEditor.vue';
  import { collectPiConfigFieldErrors, type PiConfigField } from '../components/pi-config';

  /**
   * 外部系统目录
   *
   * 配置与动作目录支持表单填写与 JSON 直编（凭据明文），动作的读写语义决定运行时审批；
   * 地址写了会自动补进出网名单，避免「填了地址却忘了名单」。
   */
  defineOptions({
    name: 'PiCatalogSystems',
  });

  /** 表单覆盖的常用字段；actions 由 PiExtActionsEditor 单独编辑 */
  const extFields: PiConfigField[] = [
    {
      key: 'callMode',
      label: '调用方式 callMode',
      type: 'select',
      required: true,
      options: [
        { label: 'HTTP API', value: 'http_api' },
        { label: 'MCP', value: 'mcp' },
      ],
      help: 'http_api 用 method + path 拼地址；mcp 按工具名调用',
    },
    {
      key: 'baseUrl',
      label: '服务地址 baseUrl',
      type: 'text',
      required: true,
      placeholder: 'https://crm.example.com',
      visibleWhen: (config) => config.callMode !== 'mcp',
      help: '保存时会自动把 host 补进出网名单',
    },
    {
      key: 'mcpEndpoint',
      label: 'MCP 地址 mcpEndpoint',
      type: 'text',
      required: true,
      placeholder: 'https://mcp.example.com/mcp',
      visibleWhen: (config) => config.callMode === 'mcp',
    },
    {
      key: 'mcpTransport',
      label: '传输方式 mcpTransport',
      type: 'select',
      options: [
        { label: 'HTTP', value: 'http' },
        { label: 'SSE', value: 'sse' },
      ],
      visibleWhen: (config) => config.callMode === 'mcp',
      help: 'http 对应 Streamable HTTP；只有对方仅支持旧协议时才选 sse。缺省 http',
    },
    {
      key: 'timeoutMs',
      label: '超时 timeoutMs（毫秒）',
      type: 'number',
      min: 1000,
      max: 120000,
      step: 1000,
      placeholder: '20000',
      visibleWhen: (config) => config.callMode === 'mcp',
      help: '握手、tools/list 与 tools/call 的超时，缺省 20000',
    },
    {
      key: 'allowedTools',
      label: '允许工具 allowedTools',
      type: 'lines',
      span: 2,
      rows: 4,
      placeholder: 'query_order\ncreate_order',
      visibleWhen: (config) => config.callMode === 'mcp',
      help: '一行一个工具名；留空表示不限制，生产环境建议填写',
    },
    {
      key: 'headers',
      label: '请求头 headers',
      type: 'keyValue',
      span: 2,
      help: '凭据明文，原样透传给对方系统',
    },
  ];

  const loading = ref(false);
  const saving = ref(false);
  const error = ref('');
  const notice = ref('');
  const query = ref('');
  const items = ref<PiExtSystem[]>([]);
  const page = ref(1);
  const pageSize = ref(10);
  const total = ref(0);
  const modalOpen = ref(false);
  const editing = ref<PiExtSystem>();
  /** 配置编辑方式：JSON 模式下动作目录交给整段 JSON 编辑 */
  const configMode = ref<'form' | 'json'>('form');
  /** 动作目录 JSON 模式是否合法；未就绪时阻止保存，避免提交上一次的旧动作 */
  const actionsValid = ref(true);

  const form = reactive({
    code: '',
    name: '',
    description: '',
    configText: '',
    egressAllowlist: [] as string[],
  });
  /** 字段级校验错误：只显示在对应输入框下方，不再汇总到弹窗顶部 */
  const fieldErrors = reactive({ code: '', name: '' });
  /** 连接配置字段错误：交给 PiConfigEditor 按字段显示 */
  const configErrors = reactive<Record<string, string>>({});
  /** 动作目录状态错误：显示在动作编辑区，不汇总到弹窗顶部 */
  const actionsError = ref('');

  /** 解析当前配置文本，供各部分读取；语法错误时返回 null */
  const configDraft = computed<Record<string, unknown> | null>(() => {
    try {
      const parsed = JSON.parse(form.configText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  });

  /** 当前草稿的调用方式：MCP 只登记连接，不登记动作 */
  const formCallMode = computed(() => {
    const callMode = configDraft.value?.callMode;
    return typeof callMode === 'string' ? callMode : '';
  });

  /** 列表已由后端按关键字分页，这里直接使用当前页数据。 */
  const rows = computed(() => items.value);

  function fail(e: unknown) {
    error.value = e instanceof Error ? e.message : '操作失败';
  }

  /** 每次保存前清空上一轮字段错误 */
  function resetFormErrors() {
    fieldErrors.code = '';
    fieldErrors.name = '';
    for (const key of Object.keys(configErrors)) delete configErrors[key];
  }

  /** 基本信息校验结果：错误显示在对应输入框下方 */
  function metadataErrors(): { code: string, name: string } {
    const errors = { code: '', name: '' };
    const code = form.code.trim();
    if (code === '') errors.code = '请填写标识（code）';
    else if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,79}$/.test(code)) {
      errors.code = '标识（code）需为 2–80 位字母、数字、下划线或短横线，且以字母或数字开头';
    }
    const name = form.name.trim();
    if (name === '') errors.name = '请填写名称';
    else if (name.length > 120) errors.name = '名称不能超过 120 个字符';
    return errors;
  }

  function validateMetadata(): boolean {
    Object.assign(fieldErrors, metadataErrors());
    return fieldErrors.code === '' && fieldErrors.name === '';
  }

  /** 解析连接配置；语法错误由 PiConfigEditor 在 JSON 输入框下方显示 */
  function parseConfig(): Record<string, unknown> | null {
    try {
      const parsed: unknown = JSON.parse(form.configText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  /** 连接配置必填项校验：错误交给编辑器按字段显示 */
  function validateConfig(config: Record<string, unknown>): boolean {
    Object.assign(configErrors, collectPiConfigFieldErrors(config, extFields));
    return Object.keys(configErrors).length === 0;
  }

  // 动作编辑器恢复就绪后清掉提示
  watch(actionsValid, (valid) => {
    if (valid) actionsError.value = '';
  });

  // 字段变化后重新校验，避免用户已经改对了提示还挂着
  watch(() => [form.code, form.name], () => {
    if (fieldErrors.code || fieldErrors.name) Object.assign(fieldErrors, metadataErrors());
  });
  watch(() => form.configText, () => {
    if (Object.keys(configErrors).length === 0) return;
    const config = parseConfig();
    if (!config) return;
    for (const key of Object.keys(configErrors)) delete configErrors[key];
    Object.assign(configErrors, collectPiConfigFieldErrors(config, extFields));
  });

  /** 列表接口字段可能缺省：统一兜底，避免渲染期取 length/join 抛错 */
  const egressOf = (row: PiExtSystem) =>
    Array.isArray(row.egressAllowlist) ? row.egressAllowlist : [];

  function actionCount(record: PiExtSystem) {
    const actions = record.config?.actions;
    return Array.isArray(actions) ? actions.length : 0;
  }

  function mcpTransportOf(record: PiExtSystem) {
    return record.config?.mcpTransport === 'sse' ? 'sse' : 'http';
  }

  function callModeLabel(record: PiExtSystem) {
    return record.callMode === 'mcp'
      ? `MCP · ${mcpTransportOf(record) === 'sse' ? 'SSE' : 'HTTP'}`
      : 'HTTP API';
  }

  function targetHost(config: Record<string, unknown>) {
    const url = config.callMode === 'mcp' ? config.mcpEndpoint : config.baseUrl;
    return typeof url === 'string' ? url : '';
  }

  function actionsOf(config: Record<string, unknown> | null): PiExtAction[] {
    return config && Array.isArray(config.actions) ? (config.actions as PiExtAction[]) : [];
  }

  /** 动作区块独立编辑：把结果写回整段 config JSON，连接配置区会自动重新解析 */
  function updateActions(value: PiExtAction[]) {
    const config = configDraft.value;
    if (!config) return;
    config.actions = value;
    form.configText = JSON.stringify(config, null, 2);
  }

  async function load(target = page.value) {
    loading.value = true;
    error.value = '';
    try {
      const result = await piCatalogApi.extSystemPage(target, pageSize.value, query.value.trim());
      items.value = result.items;
      total.value = result.totalItems;
      page.value = target;
    } catch (e) {
      fail(e);
    } finally {
      loading.value = false;
    }
  }

  function changePageSize(size: number) {
    pageSize.value = size;
    void load(1);
  }

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  watch(query, () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void load(1);
    }, 300);
  });

  function openCreate() {
    editing.value = undefined;
    error.value = '';
    resetFormErrors();
    actionsError.value = '';
    configMode.value = 'form';
    actionsValid.value = true;
    Object.assign(form, {
      code: '',
      name: '',
      description: '',
      configText: JSON.stringify(
        {
          callMode: 'http_api',
          baseUrl: '',
          headers: {},
          actions: [],
        },
        null,
        2,
      ),
      egressAllowlist: [],
    });
    modalOpen.value = true;
  }

  async function openEdit(item: PiExtSystem) {
    error.value = '';
    try {
      const full = await piCatalogApi.extSystemDetail(item.id);
      editing.value = full;
      resetFormErrors();
      actionsError.value = '';
      configMode.value = 'form';
      actionsValid.value = true;
      form.code = full.code;
      form.name = full.name;
      form.description = full.description;
      form.configText = JSON.stringify(full.config, null, 2);
      form.egressAllowlist = [...egressOf(full)];
      modalOpen.value = true;
    } catch (e) {
      fail(e);
    }
  }

  async function save() {
    resetFormErrors();
    actionsError.value = '';
    if (!validateMetadata()) return;
    const config = parseConfig();
    if (!config || !validateConfig(config)) return;

    // 动作编辑器处于编辑中或 JSON 语法错误时，父级拿到的还是上一次的动作，不能静默提交
    if (config.callMode !== 'mcp' && !actionsValid.value) {
      actionsError.value =
        '动作目录尚未就绪：如果正在编辑单个动作，请先点「保存动作」或「取消」；如果使用 JSON 模式，请先修正动作目录的语法错误';
      return;
    }

    saving.value = true;
    error.value = '';
    try {
      // 传输方式不填时显式落 http，避免配置里长期缺键
      if (config.callMode === 'mcp' && (config.mcpTransport === undefined || config.mcpTransport === '')) {
        config.mcpTransport = 'http';
      }

      // 地址写了就把 host 补进出网名单，避免「填了地址却忘了名单」
      const rawHost = targetHost(config);
      if (rawHost !== '') {
        try {
          const host = new URL(rawHost).hostname.toLowerCase();
          if (host !== '' && !form.egressAllowlist.includes(host)) {
            form.egressAllowlist.push(host);
          }
        } catch {
          // 交给后端校验
        }
      }

      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        config,
        egressAllowlist: form.egressAllowlist,
      };
      if (editing.value) {
        await piCatalogApi.updateExtSystem(editing.value.id, {
          ...payload,
          configVersion: editing.value.configVersion,
        });
        notice.value = `${editing.value.code} 已更新`;
      } else {
        const code = form.code.trim();
        await piCatalogApi.createExtSystem({ ...payload, code });
        notice.value = `${code} 已登记`;
      }
      modalOpen.value = false;
      await load();
    } catch {
      // 后端错误由全局 message 弹窗提示，编辑框内不再重复展示
    } finally {
      saving.value = false;
    }
  }

  async function remove(item: PiExtSystem) {
    error.value = '';
    try {
      await piCatalogApi.deleteExtSystem(item.id);
      notice.value = `${item.code} 已删除`;
      if (editing.value?.code === item.code) {
        modalOpen.value = false;
      }
      await load();
    } catch (e) {
      fail(e);
    }
  }

  function confirmRemove(item: PiExtSystem) {
    Modal.confirm({
      maskClosable: false,
      title: `删除外部系统 ${item.code}`,
      content: '删除前需确认没有工作流引用，删除后不可恢复。',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => remove(item),
    });
  }

  onMounted(load);
</script>

<style lang="less">
  .ay-scope {
    .pi-wrap {
      overflow-wrap: anywhere;
      white-space: normal;
    }

    .pi-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-wrap: anywhere;
    }

    .pi-config-tip {
      margin: 10px 0 0;
      font-size: 12px;
    }

    .pi-system-table td {
      vertical-align: top;
    }

    .pi-modal-form .ant-form-item {
      margin-bottom: 12px;
    }

    .pi-form-stack {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .pi-form-section {
      border: 1px solid var(--ay-border, #e4ebf6);
      border-radius: 10px;
      background: #fff;
    }

    .pi-form-section-head {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 14px 16px 0;
    }

    .pi-form-section-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border-radius: 8px;
      background: #e8effe;
      color: var(--ui-accent);
      flex-shrink: 0;
    }

    .pi-form-section-icon .icon {
      width: 14px;
      height: 14px;
    }

    .pi-form-section-head strong {
      display: block;
      font-size: 13px;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-form-section-head p {
      margin: 2px 0 0;
      font-size: 12px;
      line-height: 1.5;
      color: var(--ay-muted, #7b8aa3);
    }

    .pi-form-section-body {
      padding: 12px 16px 16px;
    }

    .pi-form-section-body .ant-form-item {
      margin-bottom: 12px;
    }

    .pi-form-section-body .ant-form-item:last-child {
      margin-bottom: 0;
    }

    .pi-section-empty {
      margin: 0;
      font-size: 12px;
      line-height: 1.6;
    }

    .pi-field-error {
      margin: 4px 0 0;
      color: #ff4d4f;
      font-size: 12px;
      line-height: 1.5;
    }

    .pi-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 16px;
    }

    @media (max-width: 760px) {
      .pi-form-grid {
        grid-template-columns: 1fr;
      }
    }
  }
</style>
