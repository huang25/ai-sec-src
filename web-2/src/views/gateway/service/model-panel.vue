<template>
  <!-- front「我的模型」tab：所有人可见，数据源为有效授权模型 -->
  <div class="table-toolbar">
    <div class="filters">
      <ConsoleSearch class="search-input" v-model="query" placeholder="模型名" aria-label="模型名称筛选" />
    </div>
    <div class="ay-actions">
      <button v-if="canViewKeys" class="ay-btn" type="button" @click="goKeys">
        <Icon class="icon" icon="ant-design:key-outlined" />我的 API Key
      </button>
    </div>
  </div>

  <p v-if="loaded && !accountReady" class="model-access-hint">
    额度账户尚未初始化，模型授权暂不生效；请联系管理员完成初始化或稍后重试。
  </p>

  <div class="table-scroll">
    <table v-table-actions class="ay-table gw-my-models">
      <thead>
        <tr>
          <th>模型名称</th>
          <th>所属渠道</th>
          <th>上游模型名</th>
          <th>协议类型</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td><strong>{{ row.displayName }}</strong></td>
          <td class="gw-wrap"><ModelChannels :model="row" /></td>
          <td class="gw-wrap">{{ row.upstreamName || row.displayName }}</td>
          <td>OpenAI 兼容</td>
          <td>
            <div class="review-row-actions">
              <button class="ay-link" type="button" @click="openConnect(row)">接入配置</button>
              <button v-if="canViewCallLogs" class="ay-link" type="button" @click="openLogs(row)">调用日志</button>
            </div>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td colspan="5" class="empty">
            {{
              loading
                ? '加载中…'
                : loadError || '当前没有匹配的可用模型，请联系管理员检查授权、渠道及测试状态。'
            }}
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <FrontPager
    :model-value="page"
    :size="size"
    :total="total"
    label="模型"
    @update:model-value="onPage"
    @update:size="onSize"
  />

  <!-- 接入配置（front 'model' 弹窗）：服务地址 + 模型名 + 三种配置方式示例 -->
  <Teleport to="body">
    <div v-if="connectVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="model-connect-title">
          <header class="modal-header">
            <div>
              <h2 id="model-connect-title">模型接入信息</h2>
              <p class="console-dialog-description">查看模型接入地址与调用示例。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" @click="connectVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">

            <div class="detail-row">
              <span>企业服务地址</span>
              <div class="copy-field">
                <code>{{ connectBase }}</code>
                <button class="icon-button" aria-label="复制服务地址" @click="copyText(connectBase)">
                  <Icon class="icon" icon="ant-design:copy-outlined" />
                </button>
              </div>
            </div>
            <label>
              模型名称
              <ConsoleSelect v-model="connectModel" aria-label="模型名称" :options="connectModel ? [{ label: connectModel, value: connectModel }] : []" />
            </label>
            <label>
              配置方式
              <ConsoleSelect
                v-model="connectClient"
                aria-label="接入配置方式"
                :options="[{ label: 'cURL 请求示例', value: 'curl' }, { label: 'TeleAgent 配置', value: 'TeleAgent' }, { label: 'Python SDK 示例', value: 'SDK' }]"
              />
            </label>
            <div class="review-code">
              <pre>{{ connectionSnippet }}</pre>
              <button class="ay-btn ay-btn-small" @click="copyText(connectionSnippet)">
                <Icon class="icon" icon="ant-design:copy-outlined" />复制配置示例
              </button>
            </div>

          </div>
          <footer class="modal-footer">
            <button class="ay-btn" @click="connectVisible = false">关闭</button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { computed, onMounted, ref, watch } from 'vue';
  import { useGatewayDialog } from './useGatewayDialog';
  import { message } from 'ant-design-vue';
  import Api from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { useConversationLogNavigation } from '@/hooks/useConversationLogNavigation';
  import { useGatewayPageNavigation } from '@/hooks/useGatewayPageNavigation';
  import { copyToClipboard } from '@/utils/clipboard';
  import { resolveGatewayBaseUrl } from '@/utils/urlUtils';
  import ModelChannels from './model-channels.vue';

  defineOptions({
    name: 'GwModelPanel',
  });

  const emit = defineEmits<{
    (e: 'update:total', value: number): void;
  }>();

  type ModelRow = API.GwModel;

  const { canAccessPage, openPage } = useGatewayPageNavigation();
  const canViewKeys = computed(() => canAccessPage('/gateway/key', 'key:view'));
  const { canViewCallLogs, openCallLogs } = useConversationLogNavigation();

  const rows = ref<ModelRow[]>([]);
  const total = ref(0);
  const page = ref(1);
  const size = ref(10);
  const loading = ref(false);
  const loadError = ref('');
  const loaded = ref(false);
  const accountReady = ref(true);
  const query = ref('');
  let loadSeq = 0;

  async function load() {
    const seq = ++loadSeq;
    loading.value = true;
    loadError.value = '';
    try {
      const params: any = { page: page.value, pageSize: size.value };
      if (query.value.trim()) params.display_name = query.value.trim();
      const res = await Api.gateway.modelMine(params);
      if (seq !== loadSeq) return;
      rows.value = res.items ?? [];
      total.value = res.total ?? rows.value.length;
      accountReady.value = res.account_ready !== false;
      loaded.value = true;
      emit('update:total', total.value);
    } catch {
      if (seq !== loadSeq) return;
      rows.value = [];
      total.value = 0;
      loaded.value = true;
      loadError.value = '加载失败，请稍后重试';
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }

  function onPage(value: number) {
    page.value = value;
    load();
  }

  function onSize(value: number) {
    size.value = value;
    page.value = 1;
    load();
  }

  let queryTimer: ReturnType<typeof setTimeout> | undefined;
  watch(query, () => {
    clearTimeout(queryTimer);
    queryTimer = setTimeout(() => {
      page.value = 1;
      load();
    }, 300);
  });

  /** 跳转「API Key 管理」菜单页：动态菜单路由 name = 后端菜单 path（如 /gateway/key） */
  function goKeys() {
    return openPage('/gateway/key', 'key:view');
  }

  /* -------------------- 接入配置弹窗 -------------------- */

  const connectVisible = ref(false);
  const connectModel = ref('');
  const connectClient = ref<'curl' | 'TeleAgent' | 'SDK'>('curl');
  const connectBase = ref(resolveGatewayBaseUrl(import.meta.env.VITE_GW_PUBLIC_BASE_URL as string));

  function openConnect(row: ModelRow) {
    connectModel.value = row.displayName;
    connectVisible.value = true;
  }

  const connectionSnippet = computed(() => {
    const model = connectModel.value || 'YOUR_AUTHORIZED_MODEL';
    const base = connectBase.value || 'https://ai.example.com/v1';
    if (connectClient.value === 'TeleAgent') {
      return `服务类型：OpenAI 兼容\n服务地址：${base}\n模型名称：${model}\n模型类型：文本生成\nAPI Key：填入创建时保存的完整密钥`;
    }
    if (connectClient.value === 'SDK') {
      return `from openai import OpenAI\nclient = OpenAI(base_url="${base}", api_key="<YOUR_API_KEY>")\nresult = client.chat.completions.create(model="${model}", messages=[{"role":"user","content":"你好"}])`;
    }
    const shellQuote = (v: string) => `'${String(v).replaceAll("'", `'\\''`)}'`;
    return `curl ${shellQuote(`${base}/chat/completions`)} -X POST -H "Authorization: Bearer <YOUR_API_KEY>" -H "Content-Type: application/json" -d ${shellQuote(JSON.stringify({ model, messages: [{ role: 'user', content: '你好' }]}))}`;
  });

  async function copyText(text: string) {
    try {
      await copyToClipboard(text);
      message.success('已复制');
    } catch {
      message.error('复制失败，请手动选择复制');
    }
  }

  /* -------------------- 其他入口 -------------------- */

  function openLogs(row: ModelRow) {
    return openCallLogs({ model_name: row.displayName, scope: 'self' });
  }

  useGatewayDialog(() => connectVisible.value, () => { connectVisible.value = false; }, 'model-connect-title');
  onMounted(load);

  defineExpose({ reload: load });
</script>
