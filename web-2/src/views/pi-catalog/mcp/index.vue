<template>
  <div class="pi-catalog-page">
    <section class="ay-panel resource-panel">
      <div class="ay-panel-inner">
        <div class="table-toolbar">
          <div class="filters">
            <ConsoleSearch class="search-input" v-model="query" placeholder="MCP 标识 / 名称" aria-label="MCP 服务筛选" />
          </div>
          <div class="ay-actions">
            <button class="ay-btn ay-btn-small" type="button" @click="load()">刷新</button>
            <button class="ay-btn ay-btn-small ay-btn-primary" type="button" @click="openCreate">
              <Icon class="icon" icon="ant-design:plus-outlined" />登记服务
            </button>
          </div>
        </div>

        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="muted">{{ notice }}</p>

        <div class="table-scroll">
          <table v-table-actions class="ay-table pi-mcp-table">
            <colgroup>
              <col style="width: 150px" />
              <col style="width: 170px" />
              <col style="width: 90px" />
              <col style="width: 230px" />
              <col />
              <col style="width: 90px" />
              <col style="width: 140px" />
            </colgroup>
            <thead>
              <tr>
                <th>标识</th>
                <th>名称</th>
                <th>类型</th>
                <th>允许工具</th>
                <th>出网名单</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.code">
                <td><strong>{{ row.code }}</strong></td>
                <td>{{ row.name }}</td>
                <td><span class="badge">{{ row.type }}</span></td>
                <td>
                  <div v-if="toolsOf(row).length" class="pi-tag-row">
                    <span v-for="tool in toolsOf(row).slice(0, 3)" :key="tool" class="badge">
                      {{ tool }}
                    </span>
                    <span v-if="toolsOf(row).length > 3" class="muted">
                      +{{ toolsOf(row).length - 3 }}
                    </span>
                  </div>
                  <span v-else class="muted">不限制</span>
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
                    loading ? '加载中…' : query.trim() ? '没有匹配的 MCP 服务' : '还没有 MCP 服务'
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
          label="MCP 服务"
          @update:model-value="load"
          @update:size="changePageSize"
        />

        <div class="info-strip">
          <Icon class="icon" icon="ant-design:info-circle-outlined" />
          <span>连接配置可表单填写也可直接编辑 JSON，凭据明文写入；工具清单由协议在运行时发现，不落库。</span>
        </div>
      </div>
    </section>

    <ConsoleDialog wrap-class-name="workflow-dialog"
      v-model:open="modalOpen"
      :title="editing ? `MCP 服务 · ${editing.code}` : '登记 MCP 服务'"
      width="880px"
      :confirm-loading="saving"
      :mask-closable="false"
      :ok-button-props="{ disabled: saving }"
      ok-text="保存"
      cancel-text="取消"
      destroy-on-close
      :body-style="modalBodyStyle"
      @ok="save"
    >
      <FrontScope class="workflow-surface">
        <a-form layout="vertical" class="pi-modal-form" :disabled="saving">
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
                placeholder="如 github、tavily"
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
              placeholder="可选，一句话说明这个 MCP 服务提供什么"
            />
          </a-form-item>

          <div class="pi-modal-section">
            <PiConfigEditor
              v-model="form.configText"
              :fields="mcpFields"
              :errors="configErrors"
              title="连接配置"
              hint="凭据明文写入 headers"
              :columns="2"
              :json-rows="12"
            >
              <template #actions>
                <button
                  class="ay-btn ay-btn-small"
                  type="button"
                  :disabled="probing || configType === 'stdio'"
                  @click="probe"
                >
                  探测工具
                </button>
              </template>
            </PiConfigEditor>

          </div>

          <div class="pi-form-grid">
            <a-form-item label="允许的工具（留空表示不限制）">
              <a-select
                v-model:value="form.allowedTools"
                mode="tags"
                placeholder="输入工具名后回车"
                :open="false"
              />
            </a-form-item>
            <a-form-item label="出网名单（留空表示不允许出网）">
              <a-select
                v-model:value="form.egressAllowlist"
                mode="tags"
                placeholder="输入域名后回车，如 api.github.com"
                :open="false"
              />
            </a-form-item>
          </div>

          <div v-if="probeTools.length" class="pi-probe">
            <div class="muted">探测到的工具，点一下加入白名单：</div>
            <div class="pi-tag-row">
              <button
                v-for="tool in probeTools"
                :key="tool.name"
                class="badge pi-probe-tag"
                type="button"
                @click="addTool(tool.name)"
              >
                {{ tool.name }}
              </button>
            </div>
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
  import type { PiMcpServer, PiMcpToolInfo } from '@/api/backend/api/piCatalog';
  import { piCatalogApi } from '@/api/backend/api/piCatalog';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { Icon } from '@/components/basic/icon';
  import FrontScope from '@/components/basic/front-scope/index.vue';
  import PiConfigEditor from '../components/PiConfigEditor.vue';
  import { collectPiConfigFieldErrors, type PiConfigField } from '../components/pi-config';

  /**
   * MCP 服务目录
   *
   * 连接配置支持表单与 JSON 两种编辑方式（凭据明文），工具清单只在探测时读取、不落库；
   * 允许工具与出网名单决定运行时的最小权限。UI 按 web-2 的 front 风格落地。
   */
  defineOptions({
    name: 'PiCatalogMcp',
  });

  /** 表单覆盖的常用字段；其余键保留在 JSON 里，切到 JSON 模式仍可改 */
  const mcpFields: PiConfigField[] = [
    {
      key: 'type',
      label: '连接类型 type',
      type: 'select',
      required: true,
      options: [
        { label: 'HTTP', value: 'http' },
        { label: 'SSE', value: 'sse' },
        { label: 'stdio（沙箱内起进程）', value: 'stdio' },
      ],
      help: 'http/sse 由控制面代理探测，stdio 只能在运行沙箱内执行',
    },
    {
      key: 'url',
      label: '服务地址 url',
      type: 'text',
      required: true,
      placeholder: 'https://mcp.example.com/mcp',
      visibleWhen: (config) => config.type !== 'stdio',
      help: '保存时会自动把 host 补进出网名单',
    },
    {
      key: 'command',
      label: '启动命令 command',
      type: 'text',
      required: true,
      placeholder: 'npx',
      visibleWhen: (config) => config.type === 'stdio',
    },
    {
      key: 'args',
      label: '命令参数 args',
      type: 'lines',
      rows: 3,
      placeholder: '每行一个参数，如 -y',
      visibleWhen: (config) => config.type === 'stdio',
      help: '一行一个，顺序即执行顺序',
    },
    {
      key: 'env',
      label: '进程环境变量 env',
      type: 'keyValue',
      span: 2,
      visibleWhen: (config) => config.type === 'stdio',
      help: '凭据明文，只注入 MCP 进程',
    },
    {
      key: 'headers',
      label: '请求头 headers',
      type: 'keyValue',
      span: 2,
      visibleWhen: (config) => config.type !== 'stdio',
    },
    {
      key: 'timeoutMs',
      label: '超时 timeoutMs',
      type: 'number',
      min: 1000,
      max: 120000,
      step: 1000,
      help: '默认 20000，上限 120000 毫秒',
    },
  ];

  /** 弹窗内容滚动：两侧预留滚动条槽，避免滚动条贴住输入框右边框 */
  const modalBodyStyle = {
    maxHeight: '68vh',
    overflowY: 'auto' as const,
    padding: '20px 32px 20px 24px',
    scrollbarGutter: 'stable' as const,
  };

  const loading = ref(false);
  const saving = ref(false);
  const probing = ref(false);
  const error = ref('');
  const notice = ref('');
  const query = ref('');
  const items = ref<PiMcpServer[]>([]);
  const page = ref(1);
  const pageSize = ref(10);
  const total = ref(0);
  const modalOpen = ref(false);
  const editing = ref<PiMcpServer>();
  const probeTools = ref<PiMcpToolInfo[]>([]);

  const form = reactive({
    code: '',
    name: '',
    description: '',
    configText: '',
    allowedTools: [] as string[],
    egressAllowlist: [] as string[],
  });
  /** 字段级校验错误：只显示在对应输入框下方，不再汇总到弹窗顶部 */
  const fieldErrors = reactive({ code: '', name: '' });
  /** 连接配置字段错误：交给 PiConfigEditor 按字段显示 */
  const configErrors = reactive<Record<string, string>>({});

  /** 列表已由后端按关键字分页，这里直接使用当前页数据。 */
  const rows = computed(() => items.value);

  /** 从 JSON 里读出 type，用于决定能否走控制面探测 */
  const configType = computed(() => {
    try {
      return String((JSON.parse(form.configText) as { type?: unknown }).type ?? '');
    } catch {
      return '';
    }
  });

  function fail(e: unknown) {
    error.value = e instanceof Error ? e.message : '操作失败';
  }

  /** 每次保存/探测前清空上一轮字段错误 */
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
    Object.assign(configErrors, collectPiConfigFieldErrors(config, mcpFields));
    return Object.keys(configErrors).length === 0;
  }

  // 字段变化后重新校验，避免用户已经改对了提示还挂着
  watch(() => [form.code, form.name], () => {
    if (fieldErrors.code || fieldErrors.name) Object.assign(fieldErrors, metadataErrors());
  });
  watch(() => form.configText, () => {
    if (Object.keys(configErrors).length === 0) return;
    const config = parseConfig();
    if (!config) return;
    for (const key of Object.keys(configErrors)) delete configErrors[key];
    Object.assign(configErrors, collectPiConfigFieldErrors(config, mcpFields));
  });

  /** 保存前把 config.url 的 host 自动补进出网名单，避免「填了地址却忘了名单」 */
  function syncEgressFromUrl(config: Record<string, unknown>) {
    const url = typeof config.url === 'string' ? config.url : '';
    if (url === '') return;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host !== '' && !form.egressAllowlist.includes(host)) {
        form.egressAllowlist.push(host);
      }
    } catch {
      // URL 非法交给后端报错
    }
  }

  /** 列表接口字段可能缺省：统一兜底，避免渲染期取 length/join 抛错 */
  const toolsOf = (row: PiMcpServer) => (Array.isArray(row.allowedTools) ? row.allowedTools : []);

  const egressOf = (row: PiMcpServer) =>
    Array.isArray(row.egressAllowlist) ? row.egressAllowlist : [];

  async function load(target = page.value) {
    loading.value = true;
    error.value = '';
    try {
      const result = await piCatalogApi.mcpServerPage(target, pageSize.value, query.value.trim());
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
    probeTools.value = [];
    Object.assign(form, {
      code: '',
      name: '',
      description: '',
      configText: JSON.stringify(
        { type: 'http', url: '', headers: {}, timeoutMs: 20000 },
        null,
        2,
      ),
      allowedTools: [],
      egressAllowlist: [],
    });
    modalOpen.value = true;
  }

  async function openEdit(item: PiMcpServer) {
    error.value = '';
    try {
      const full = await piCatalogApi.mcpServerDetail(item.id);
      editing.value = full;
      probeTools.value = [];
      form.code = full.code;
      form.name = full.name;
      form.description = full.description;
      form.configText = JSON.stringify(full.config, null, 2);
      form.allowedTools = [...toolsOf(full)];
      form.egressAllowlist = [...egressOf(full)];
      resetFormErrors();
      modalOpen.value = true;
    } catch (e) {
      fail(e);
    }
  }

  async function probe() {
    resetFormErrors();
    const config = parseConfig();
    if (!config || !validateConfig(config)) return;
    probing.value = true;
    error.value = '';
    try {
      const result = editing.value
        ? await piCatalogApi.probeMcpServer(editing.value.id)
        : await piCatalogApi.probeMcpDraft(config);
      probeTools.value = result.tools;
      notice.value = `探测到 ${result.tools.length} 个工具（不落库，仅供参考）`;
    } catch {
      // 后端错误由全局 message 弹窗提示，编辑框内不再重复展示
    } finally {
      probing.value = false;
    }
  }

  function addTool(name: string) {
    if (!form.allowedTools.includes(name)) {
      form.allowedTools.push(name);
    }
  }

  async function save() {
    resetFormErrors();
    if (!validateMetadata()) return;
    const config = parseConfig();
    if (!config || !validateConfig(config)) return;
    saving.value = true;
    error.value = '';
    try {
      syncEgressFromUrl(config);

      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        config,
        allowedTools: form.allowedTools,
        egressAllowlist: form.egressAllowlist,
      };
      if (editing.value) {
        await piCatalogApi.updateMcpServer(editing.value.id, {
          ...payload,
          configVersion: editing.value.configVersion,
        });
        notice.value = `${editing.value.code} 已更新`;
      } else {
        const code = form.code.trim();
        await piCatalogApi.createMcpServer({ ...payload, code });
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

  async function remove(item: PiMcpServer) {
    error.value = '';
    try {
      await piCatalogApi.deleteMcpServer(item.id);
      notice.value = `${item.code} 已删除`;
      if (editing.value?.code === item.code) {
        modalOpen.value = false;
      }
      await load();
    } catch (e) {
      fail(e);
    }
  }

  function confirmRemove(item: PiMcpServer) {
    Modal.confirm({
      maskClosable: false,
      title: `删除 MCP 服务 ${item.code}`,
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
      margin: 2px 0 14px;
      font-size: 12px;
    }

    .pi-modal-form .ant-form-item {
      margin-bottom: 14px;
    }


    .pi-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 16px;
    }

    .pi-modal-section {
      margin-bottom: 4px;
    }

    @media (max-width: 720px) {
      .pi-form-grid {
        grid-template-columns: 1fr;
      }
    }

    .pi-mcp-table td {
      vertical-align: top;
    }

    .pi-tag-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    .pi-probe {
      margin: 0 0 18px;
    }

    .pi-probe-tag {
      border: 0;
      cursor: pointer;
    }

  }
</style>
