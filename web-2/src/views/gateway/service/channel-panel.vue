<template>
  <!-- 工具栏 -->
  <div class="table-toolbar">
    <div class="filters">
      <ConsoleSearch class="search-input" v-model="query" placeholder="渠道名称" aria-label="渠道名称筛选" />
      <ConsoleSelect
        v-model="status"
        aria-label="渠道状态筛选"
        :options="[{ label: '全部状态', value: 'all' }, { label: '启用', value: '1' }, { label: '手动禁用', value: '2' }, { label: '自动禁用', value: '3' }]"
      />
    </div>
    <div class="ay-actions">
      <button
        class="ay-btn ay-btn-primary"
        type="button"
        :disabled="!auth('gw:channel:create')"
        @click="openForm({})"
      >
        <Icon class="icon" icon="ant-design:plus-outlined" />新增渠道
      </button>
    </div>
  </div>

  <!-- 列表 -->
  <div class="table-scroll">
    <table v-table-actions class="ay-table gw-channel-table">
      <colgroup>
        <col style="width: 120px" />
        <col style="width: 64px" />
        <col style="width: 170px" />
        <col style="width: 60px" />
        <col style="width: 72px" />
        <col style="width: 90px" />
        <col style="width: 95px" />
        <col style="width: 132px" />
        <col style="width: 185px" />
      </colgroup>
      <thead>
        <tr>
          <th>渠道名称</th>
          <th>类型</th>
          <th>服务地址</th>
          <th>模型数</th>
          <th>响应</th>
          <th>状态</th>
          <th>备注</th>
          <th>创建时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td><strong>{{ row.name }}</strong></td>
          <td>{{ row.type === 1 ? 'OpenAI' : `Type-${row.type}` }}</td>
          <td class="gw-wrap">{{ row.base_url }}</td>
          <td>{{ modelCount(row) }}</td>
          <td>{{ responseText(row) }}</td>
          <td>
            <span class="status" :class="{ disabled: row.status !== 1 }">
              <i class="dot" />{{ statusText(row.status) }}
            </span>
            <small :class="{ 'danger-text': row.test_summary?.status === 'fail' }" :title="testSummaryTitle(row)">
              {{ testSummaryText(row) }}
            </small>
          </td>
          <td>{{ row.remark || '—' }}</td>
          <td>{{ createdText(row.created_time) }}</td>
          <td>
            <div class="review-row-actions">
              <button
                class="ay-link"
                type="button"
                :disabled="!auth('gw:channel:edit')"
                @click="openForm(row)"
              >
                编辑
              </button>
              <button
                class="ay-link"
                type="button"
                :disabled="!auth('gw:channel:toggle')"
                @click="openStateToggle(row)"
              >
                {{ row.status === 1 ? '禁用' : '启用' }}
              </button>
              <button
                class="ay-link"
                type="button"
                :disabled="!auth('gw:channel:edit')"
                @click="openTest(row)"
              >
                深度测试
              </button>
              <button
                class="ay-link"
                type="button"
                :disabled="!auth('gw:channel:view')"
                @click="openHistory(row)"
              >
                测试历史
              </button>
              <button
                class="ay-link danger-text"
                type="button"
                :disabled="!auth('gw:channel:delete')"
                @click="openDelete(row)"
              >
                删除
              </button>
            </div>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td colspan="9" class="empty">{{ loading ? '加载中…' : loadError || '暂无匹配渠道' }}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <FrontPager
    :model-value="page"
    :size="size"
    :total="total"
    label="渠道"
    @update:model-value="onPage"
    @update:size="onSize"
  />

  <!-- ========== 新增 / 编辑渠道（front 'channel' 弹窗） ========== -->
  <Teleport to="body">
    <div v-if="formVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="channel-dialog-title">
          <header class="modal-header">
            <div>
              <h2 id="channel-dialog-title">模型渠道配置</h2>
              <p class="console-dialog-description">配置上游模型服务，保存后同步可用模型。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="saving" @click="formVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">
            <form class="gateway-channel-form" novalidate @submit.prevent="submitForm">
              <label>
                渠道名称 <span class="required">*</span>
                <ConsoleInput v-model="form.name" maxlength="50" placeholder="例如：企业 vLLM 服务" required aria-label="渠道名称" :aria-invalid="!!fieldErrors.name" :aria-describedby="fieldErrors.name ? 'channel-name-error' : undefined" @input="delete fieldErrors.name" />
              <small v-if="fieldErrors.name" id="channel-name-error" class="console-field-error" role="alert">{{ fieldErrors.name }}</small>
              </label>
              <label>
                协议类型
                <ConsoleSelect model-value="openai" disabled aria-label="渠道协议类型" :options="[{ label: 'OpenAI 兼容', value: 'openai' }]" />
              </label>
              <label>
                服务地址 <span class="required">*</span>
                <ConsoleHelp text="填上游根地址即可，无需 /v1 路径（网关自动拼接）。" />
                <ConsoleInput
                  v-model="form.base_url"
                  type="url"
                  required
                  placeholder="http://provider.example.com:8000"
                  aria-label="渠道服务地址" :aria-invalid="!!fieldErrors.base_url" :aria-describedby="fieldErrors.base_url ? 'channel-base_url-error' : undefined" @input="delete fieldErrors.base_url"
                />
              <small v-if="fieldErrors.base_url" id="channel-base_url-error" class="console-field-error" role="alert">{{ fieldErrors.base_url }}</small>
              </label>
              <label>
                认证凭据 <span v-if="!editingId" class="required">*</span>
                <ConsoleHelp :text="editingId ? '认证凭据不回显、不明文保存；留空表示不修改。' : '认证凭据不回显、不明文保存。'" />
                <ConsoleInput
                  v-model="form.key"
                  type="password"
                  autocomplete="off"
                  :required="!editingId"
                  placeholder="输入上游凭据"
                  aria-label="渠道认证凭据" :aria-invalid="!!fieldErrors.key" :aria-describedby="fieldErrors.key ? 'channel-key-error' : undefined" @input="delete fieldErrors.key"
                />
              <small v-if="fieldErrors.key" id="channel-key-error" class="console-field-error" role="alert">{{ fieldErrors.key }}</small>
              </label>
              <label>
                模型清单（也可通过下方映射发布）
                <ConsoleHelp text="支持手动输入或获取上游模型。配置映射后自动以对外名发布，不需要重复填写。" />
                <textarea
                  v-model="form.modelNames"
                  rows="2"
                  placeholder="输入对外模型名，以逗号或换行分隔"
                  aria-label="渠道模型清单" :aria-invalid="!!fieldErrors.modelNames" :aria-describedby="fieldErrors.modelNames ? 'channel-modelNames-error' : undefined" @input="delete fieldErrors.modelNames"
                />
              <small v-if="fieldErrors.modelNames" id="channel-modelNames-error" class="console-field-error" role="alert">{{ fieldErrors.modelNames }}</small>
              </label>
              <div class="ay-actions">
                <button type="button" class="ay-btn ay-btn-small" :disabled="probing" @click="probeModels">
                  <Icon class="icon" icon="ant-design:reload-outlined" />{{ probing ? '获取中…' : '获取模型清单' }}
                </button>
              </div>
              <div v-if="probeOptions.length" class="gw-probe-options">
                <label v-for="name in probeOptions" :key="name">
                  <input
                    type="checkbox"
                    :checked="modelNamesList.includes(name)"
                    @change="toggleProbeModel(name)"
                  />{{ name }}
                </label>
              </div>
              <label>模型映射 <ConsoleHelp text="左侧是对外模型名，用于目录、授权和定价；右侧是实际调用的上游名。保存后自动发布对外名。" /></label>
              <div class="gw-mappings">
                <div v-for="(row, index) in form.mappings" :key="index">
                  <ConsoleInput v-model="row.request_name" placeholder="请求模型名（对外）" :aria-label="`映射请求模型名 ${index + 1}`" />
                  <Icon class="icon" icon="ant-design:arrow-right-outlined" />
                  <ConsoleInput v-model="row.upstream_name" placeholder="上游模型名" :aria-label="`映射上游模型名 ${index + 1}`" />
                  <button
                    class="ay-link danger-text"
                    type="button"
                    :aria-label="`删除映射 ${index + 1}`"
                    @click="form.mappings.splice(index, 1)"
                  >
                    删除
                  </button>
                </div>
                <button
                  class="ay-btn ay-btn-small"
                  type="button"
                  @click="form.mappings.push({ request_name: '', upstream_name: '' })"
                >
                  <Icon class="icon" icon="ant-design:plus-outlined" />添加映射
                </button>
              </div>
              <small v-if="fieldErrors.mappings" class="console-field-error" role="alert">{{ fieldErrors.mappings }}</small>
              <p v-if="publishedModelNames.length" class="model-access-hint">保存后对外模型：{{ publishedModelNames.join('、') }}</p>
              <label>
                测试模型
                <ConsoleHelp text="连接配置或映射变更后需重新测试；未通过时先保存为手动禁用。每个新模型可在深度测试中单独验证。" />
                <ConsoleSelect
                  v-model="form.test_model"
                  aria-label="渠道测试模型"
                  :options="[{ label: '默认使用对外模型首项', value: '' }, ...publishedModelNames.map(name => ({ label: name, value: name }))]"
                />
              </label>
              <div class="review-test-controls">
                <button
                  type="button"
                  class="ay-btn"
                  :disabled="testingRemote || !publishedModelNames.length"
                  @click="runRemoteTest"
                >
                  {{ testingRemote ? '测试中…' : '测试连接' }}
                </button>
              </div>
              <div
                v-if="remoteTestResult"
                class="callout"
                :class="{ 'warning-text': !remoteTestResult.ok }"
              >
                {{ remoteTestResult.ok ? '连接通过' : '连接未通过' }} ·
                {{ remoteTestResult.model }}<template v-if="remoteTestResult.upstream_model && remoteTestResult.upstream_model !== remoteTestResult.model"> → {{ remoteTestResult.upstream_model }}</template> ·
                {{ remoteTestResult.message }}
                {{ remoteTestResult.latency_ms != null ? `（${remoteTestResult.latency_ms}ms）` : '' }}
              </div>
              <label>
                备注（选填）
                <ConsoleInput v-model="form.remark" maxlength="100" placeholder="例如：仅内网使用" aria-label="渠道备注" />
              </label>
              <label v-if="!editingId" class="inline-check">
                <input v-model="form.saveEnabled" type="checkbox" />保存为启用状态
              </label>

            </form>
          </div>
          <footer class="modal-footer">
<p v-if="formError" class="error console-dialog-error" role="alert">{{ formError }}</p>
            <button class="ay-btn" :disabled="saving" @click="formVisible = false">取消</button>
            <button class="ay-btn ay-btn-primary" :disabled="saving" @click="submitForm">
              {{ saving ? '保存中…' : (editingId ? '保存修改' : '保存渠道') }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>

  <!-- ========== 深度测试（front 'channelTest' 弹窗） ========== -->
  <Teleport to="body">
    <div v-if="testVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="deep-test-title">
          <header class="modal-header">
            <div>
              <h2 id="deep-test-title">渠道深度测试</h2>
              <p class="console-dialog-description">验证渠道中各模型的连接与调用能力。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="testing" @click="testVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">

            <div class="detail-row"><span>渠道</span><strong>{{ testTarget?.name || '—' }}</strong></div>
            <label>
              测试模型
              <ConsoleSelect
                v-model="testModel"
                aria-label="深度测试模型"
                :options="[{ label: '连接与基础能力检查', value: '' }, ...testModels.map(name => ({ label: name, value: name }))]"
              />
            </label>
            <div class="ay-actions">
              <button class="ay-btn ay-btn-primary" :disabled="testing" @click="runTest">
                {{ testing ? '检测中…' : '运行测试' }}
              </button>
            </div>
            <template v-if="testResult">
              <div class="review-result-title">
                <strong>{{ testResult.all_pass ? '适用检查项全部通过' : '存在失败或未执行项' }}</strong>
                <small>测试模型：{{ testResult.retest_model || '—' }}</small>
              </div>
              <div class="table-scroll">
                <table class="ay-table review-test-table">
                  <thead>
                    <tr><th>检查项</th><th>结果</th><th>耗时</th><th>说明</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in testResult.items" :key="item.test_type">
                      <td>{{ deepTestName(item.test_type) }}</td>
                      <td>
                        <span class="status" :class="{ disabled: item.result !== 'pass' }">
                          <i class="dot" />{{ deepTestResultText(item.result) }}
                        </span>
                      </td>
                      <td>{{ item.latency_ms != null ? `${item.latency_ms} ms` : '—' }}</td>
                      <td class="gw-wrap">{{ deepTestDetailText(item) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
          </div>
          <footer class="modal-footer">
            <button class="ay-btn" @click="testVisible = false">关闭</button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>

  <!-- ========== 测试历史（front 'testHistory' 弹窗） ========== -->
  <Teleport to="body">
    <div v-if="historyVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="test-history-title">
          <header class="modal-header">
            <div>
              <h2 id="test-history-title">渠道测试记录</h2>
              <p class="console-dialog-description">查看渠道连接测试的结果和执行记录。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" @click="historyVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">

            <div class="table-scroll">
              <table class="ay-table">
                <thead>
                  <tr><th>检测时间 / 操作者</th><th>检查项</th><th>结果</th><th>耗时</th><th>说明</th></tr>
                </thead>
                <tbody>
                  <tr v-for="item in historyRows" :key="item.id">
                    <td>
                      {{ formatToDateTime(new Date(item.testedAt)) }}
                      <small>#{{ item.testedBy }}</small>
                    </td>
                    <td>{{ deepTestName(item.testType) }}</td>
                    <td>
                      <span class="status" :class="{ disabled: item.result !== 'pass' }">
                        <i class="dot" />{{ deepTestResultText(item.result) }}
                      </span>
                    </td>
                    <td>{{ item.latencyMs != null ? `${item.latencyMs} ms` : '—' }}</td>
                    <td class="gw-wrap">{{ deepTestDetailText(item) }}</td>
                  </tr>
                  <tr v-if="!historyRows.length">
                    <td colspan="5" class="empty">
                      {{ historyLoading ? '加载中…' : '暂无检测记录，可先运行一次深度测试。' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <FrontPager
              :model-value="historyPage"
              :size="historySize"
              :total="historyTotal"
              label="测试记录"
              @update:model-value="onHistoryPage"
              @update:size="onHistorySize"
            />
          </div>
          <footer class="modal-footer">
            <button class="ay-btn" @click="historyVisible = false">关闭</button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>

  <!-- ========== 启停确认（front 'resourceState' 弹窗） ========== -->
  <Teleport to="body">
    <div v-if="stateVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal" role="dialog" aria-modal="true" aria-labelledby="state-dialog-title">
          <header class="modal-header">
            <div>
              <h2 id="state-dialog-title">调整资源状态</h2>
              <p class="console-dialog-description">确认资源的启用状态及影响范围。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="stateSaving" @click="stateVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">
            <h3>{{ stateTarget?.name || '—' }}</h3>
            <p>即将{{ stateTarget && stateTarget.status === 1 ? '停用' : '启用' }}渠道。</p>

            <label>
              操作原因 <span class="required">*</span>
              <ConsoleInput multiline
                v-model="stateReason"
                rows="2"
                placeholder="请填写操作原因"
                aria-label="操作原因"
              />
            </label>
          </div>
          <footer class="modal-footer">
            <button class="ay-btn" :disabled="stateSaving" @click="stateVisible = false">取消</button>
            <button class="ay-btn ay-btn-primary" :disabled="stateSaving" @click="confirmStateToggle">
              {{ stateSaving ? '处理中…' : `确认${stateTarget && stateTarget.status === 1 ? '停用' : '启用'}` }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>

  <!-- ========== 删除确认（front 'channelDelete' 弹窗） ========== -->
  <Teleport to="body">
    <div v-if="deleteVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="delete-dialog-title">
          <header class="modal-header">
            <div>
              <h2 id="delete-dialog-title">删除渠道</h2>
              <p class="console-dialog-description">确认渠道及关联模型的处理范围后再删除。</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="deleting" @click="deleteVisible = false">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">
            <h3>{{ deleteTarget?.name || '—' }}</h3>

            <label>
              原因（选填，写入审计日志）
              <ConsoleInput multiline v-model="deleteReason" rows="2" placeholder="例如：上游服务下线" aria-label="删除原因" />
            </label>
          </div>
          <footer class="modal-footer">
            <button class="ay-btn" :disabled="deleting" @click="deleteVisible = false">取消</button>
            <button class="ay-btn ay-btn-primary" :disabled="deleting" @click="confirmDelete">
              {{ deleting ? '删除中…' : '确认删除' }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
import ConsoleHelp from '@/components/basic/console-dialog/ConsoleHelp.vue';
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { computed, onMounted, reactive, ref, watch } from 'vue';
  import { message } from 'ant-design-vue';
  import Api from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { useGatewayPermissions } from '@/hooks/useGatewayPermissions';
  import { formatToDateTime } from '@/utils/dateUtil';
  import { useGatewayDialog } from './useGatewayDialog';

  defineOptions({
    name: 'GwChannelPanel',
  });

  const emit = defineEmits<{
    (e: 'update:total', value: number): void;
  }>();

  type ChannelRow = API.GwChannel;
  type TestRecordRow = API.GwTestRecord;

  const STATUS_TEXT: Record<number, string> = {
    1: '启用',
    2: '手动禁用',
    3: '自动禁用',
  };

  /** 深测检查项中文名（与后端 DEEP_TEST_ITEMS 对应） */
  const DEEP_TEST_NAMES: Record<string, string> = {
    connectivity: '网络连通',
    chat: '对话响应',
    stream: '流式响应',
    usage: '用量回传',
    tools: '工具调用',
  };

  const { can: auth } = useGatewayPermissions();

  const rows = ref<ChannelRow[]>([]);
  const total = ref(0);
  const page = ref(1);
  const size = ref(10);
  const loading = ref(false);
  const loadError = ref('');
  const query = ref('');
  const status = ref('all');
  let loadSeq = 0;

  function statusText(value: number) {
    return STATUS_TEXT[value] ?? `未知(${value})`;
  }

  function testSummaryText(row: ChannelRow) {
    const labels = { untested: '未测试', pass: '最近测试通过', fail: '最近测试未通过', incomplete: '最近测试记录不完整' };
    return labels[row.test_summary?.status ?? 'untested'];
  }

  function testSummaryTitle(row: ChannelRow) {
    const summary = row.test_summary;
    if (!summary?.tested_at) return '暂无平台深度测试记录';
    return `最近测试：${formatToDateTime(summary.tested_at)}；模型：${summary.model || '—'}。地址、凭据或模型配置变更后请重新测试。`;
  }

  function responseText(row: ChannelRow) {
    if (row.test_summary && row.test_summary.status !== 'untested') {
      const latency = row.test_summary.latency_ms;
      return latency != null ? `${latency} ms` : '—';
    }
    return row.response_time ? `${row.response_time} ms` : '—';
  }

  function modelCount(row: ChannelRow) {
    if (row.model_count != null) return row.model_count;
    return String(row.models ?? '')
      .split(',')
      .filter(Boolean).length;
  }

  function createdText(value?: number) {
    return value ? formatToDateTime(new Date(value * 1000)) : '—';
  }

  async function load() {
    const seq = ++loadSeq;
    loading.value = true;
    loadError.value = '';
    try {
      const params: any = { page: page.value, pageSize: size.value };
      if (query.value.trim()) params.name = query.value.trim();
      if (status.value !== 'all') params.status = Number(status.value);
      const res = await Api.gateway.channelList(params);
      if (seq !== loadSeq) return;
      rows.value = res.items ?? [];
      total.value = res.total ?? rows.value.length;
      emit('update:total', total.value);
    } catch {
      if (seq !== loadSeq) return;
      rows.value = [];
      total.value = 0;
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

  watch(status, () => {
    page.value = 1;
    load();
  });

  /* -------------------- 启停（front 'resourceState'：原因必填） -------------------- */

  const stateVisible = ref(false);
  const stateSaving = ref(false);
  const stateTarget = ref<ChannelRow | null>(null);
  const stateReason = ref('');

  function openStateToggle(row: ChannelRow) {
    if (!auth('gw:channel:toggle')) return;
    stateTarget.value = row;
    stateReason.value = '';
    stateVisible.value = true;
  }

  async function confirmStateToggle() {
    if (!auth('gw:channel:toggle')) return;
    if (!stateReason.value.trim()) {
      message.warning('请填写操作原因');
      return;
    }
    if (!stateTarget.value) return;
    const enabling = stateTarget.value.status !== 1;
    stateSaving.value = true;
    try {
      await Api.gateway.channelToggle(
        { id: stateTarget.value.id },
        { enabled: enabling, reason: stateReason.value.trim() },
        { showSuccessMsg: false, showErrorMsg: false },
      );
      message.success(enabling ? '已启用' : '已停用');
      stateVisible.value = false;
      load();
    } catch (e: any) {
      message.error(e?.message || '操作失败');
    } finally {
      stateSaving.value = false;
    }
  }

  /* -------------------- 删除（front 'channelDelete'：影响说明 + 原因） -------------------- */

  const deleteVisible = ref(false);
  const deleting = ref(false);
  const deleteTarget = ref<ChannelRow | null>(null);
  const deleteReason = ref('');

  function openDelete(row: ChannelRow) {
    if (!auth('gw:channel:delete')) return;
    deleteTarget.value = row;
    deleteReason.value = '';
    deleteVisible.value = true;
  }

  async function confirmDelete() {
    if (!auth('gw:channel:delete')) return;
    if (!deleteTarget.value) return;
    deleting.value = true;
    try {
      await Api.gateway.channelDelete(
        { id: deleteTarget.value.id },
        { reason: deleteReason.value.trim() || undefined },
        { showSuccessMsg: false, showErrorMsg: false },
      );
      message.success('删除成功');
      deleteVisible.value = false;
      load();
    } catch (e: any) {
      message.error(e?.message || '删除失败');
    } finally {
      deleting.value = false;
    }
  }

  /* -------------------- 表单 -------------------- */

  interface MappingRow {
    request_name: string;
    upstream_name: string;
  }

  const formVisible = ref(false);
  const saving = ref(false);
  const probing = ref(false);
  const editingId = ref<number | null>(null);
  const formError = ref('');
  const fieldErrors = reactive<Record<string, string>>({});
  function clearFormErrors() {
    formError.value = '';
    Object.keys(fieldErrors).forEach(key => delete fieldErrors[key]);
  }
  const probeOptions = ref<string[]>([]);
  const originalMappingNames = ref<string[]>([]);
  const form = reactive<Record<string, any>>({
    name: '',
    base_url: '',
    key: '',
    modelNames: '',
    test_model: '',
    mappings: [] as MappingRow[],
    remark: '',
    saveEnabled: true,
  });

  /** textarea 文本 → 模型名数组（逗号 / 中文逗号 / 换行分隔） */
  const modelNamesList = computed(() =>
    String(form.modelNames ?? '')
      .split(/[,，\n]/)
      .map((s: string) => s.trim())
      .filter(Boolean),
  );

  // Preview publication; the server validates and applies the authoritative rule.
  const publishedModelNames = computed(() => {
    const pairs = (form.mappings as MappingRow[]).map(row => [row.request_name.trim(), row.upstream_name.trim()]).filter(([from, to]) => from && to);
    const keys = new Set(pairs.map(([from]) => from));
    const targets = new Set(pairs.filter(([from, to]) => from !== to).map(([, to]) => to));
    const selected = modelNamesList.value.filter(name => !originalMappingNames.value.includes(name) || keys.has(name));
    return [...new Set([...selected.filter(name => !targets.has(name) || keys.has(name)), ...pairs.map(([from]) => from).filter(name => !targets.has(name))])];
  });

  function mappingPayload(): Record<string, string> | null {
    const mapping: Record<string, string> = Object.create(null);
    for (const row of form.mappings as MappingRow[]) {
      const from = row.request_name.trim(), to = row.upstream_name.trim();
      if (!from && !to) continue;
      if (!from || !to || Object.hasOwn(mapping, from) || /[,，\s]/.test(from) || /[,，\s]/.test(to)) {
        fieldErrors.mappings = '映射两端需填写完整模型名，请求名不能重复，模型名不能包含逗号或空白字符';
        return null;
      }
      mapping[from] = to;
    }
    for (const from of Object.keys(mapping)) {
      const seen = new Set<string>();
      let current = from;
      while (Object.hasOwn(mapping, current) && mapping[current] !== current) {
        if (seen.has(current)) {
          fieldErrors.mappings = '模型映射不能形成循环';
          return null;
        }
        seen.add(current);
        current = mapping[current];
      }
    }
    return mapping;
  }

  async function openForm(record: Partial<ChannelRow>) {
    if (!auth(record.id ? 'gw:channel:edit' : 'gw:channel:create')) return;
    editingId.value = record.id ?? null;
    form.name = record.name ?? '';
    form.base_url = record.base_url ?? '';
    form.key = '';
    form.test_model = record.test_model ?? '';
    form.remark = record.remark ?? '';
    form.saveEnabled = true;
    clearFormErrors();
    probeOptions.value = [];
    originalMappingNames.value = [];
    remoteTestResult.value = null;

    if (record.id) {
      const detail = await Api.gateway.channelInfo({ id: record.id });
      form.modelNames = String(detail?.models ?? '');
      form.test_model = detail?.test_model || form.test_model;
      form.remark = detail?.remark ?? form.remark;
      const parsed = (detail?.model_mapping_parsed ?? {}) as Record<string, string>;
      originalMappingNames.value = Object.keys(parsed);
      form.mappings = Object.entries(parsed).map(([k, v]) => ({
        request_name: k,
        upstream_name: String(v),
      }));
    } else {
      form.modelNames = '';
      form.mappings = [];
    }
    if (form.mappings.length === 0) form.mappings = [{ request_name: '', upstream_name: '' }];
    formVisible.value = true;
  }

  function toggleProbeModel(name: string) {
    const list = [...modelNamesList.value];
    const idx = list.indexOf(name);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(name);
    form.modelNames = list.join(',');
  }

  async function probeModels() {
    if (!auth(editingId.value ? 'gw:channel:edit' : 'gw:channel:create')) return;
    clearFormErrors();
    if (!/^https?:\/\//.test(form.base_url) || !form.key) {
      if (!/^https?:\/\//.test(form.base_url)) fieldErrors.base_url = '请输入有效的服务地址';
      if (!form.key) fieldErrors.key = '请输入认证凭据';
      return;
    }
    probing.value = true;
    try {
      const ids = await Api.gateway.channelProbeModels({
        base_url: form.base_url,
        key: form.key,
      }, { showErrorMsg: false });
      if (!ids?.length) {
        formError.value = '未从上游获取到模型（确认地址/凭据与 /v1/models 支持）';
        return;
      }
      probeOptions.value = ids;
      if (!modelNamesList.value.length) form.modelNames = ids.join(',');
      message.success(`已获取 ${ids.length} 个模型`);
    } catch (e: any) {
      formError.value = e?.message || '获取模型清单失败';
    } finally {
      probing.value = false;
    }
  }

  const testingRemote = ref(false);
  const remoteTestResult = ref<API.GwTestRemoteResult | null>(null);
  const draftSignature = () => JSON.stringify([form.base_url, form.key, form.modelNames, form.mappings, form.test_model]);
  watch(draftSignature, () => { remoteTestResult.value = null; });
  watch(publishedModelNames, names => {
    if (form.test_model && !names.includes(form.test_model)) form.test_model = '';
  });

  async function runRemoteTest() {
    if (!auth(editingId.value ? 'gw:channel:edit' : 'gw:channel:create')) return;
    clearFormErrors();
    if (!/^https?:\/\//.test(form.base_url) || !form.key) {
      if (!/^https?:\/\//.test(form.base_url)) fieldErrors.base_url = '请输入有效的服务地址';
      if (!form.key) fieldErrors.key = '请输入认证凭据';
      return;
    }
    const mapping = mappingPayload();
    if (!mapping) return;
    const model = form.test_model || publishedModelNames.value[0];
    if (!model) {
      fieldErrors.modelNames = '请先填写模型清单并选择测试模型';
      return;
    }
    testingRemote.value = true;
    remoteTestResult.value = null;
    const testedSignature = draftSignature();
    try {
      const result = await Api.gateway.channelTestRemote({
        base_url: form.base_url,
        key: form.key,
        model,
        model_mapping: JSON.stringify(mapping),
      }, { showErrorMsg: false });
      if (draftSignature() === testedSignature) remoteTestResult.value = result;
    } catch (e: any) {
      if (draftSignature() === testedSignature) remoteTestResult.value = { ok: false, message: e?.message || '测试失败' };
    } finally {
      testingRemote.value = false;
    }
  }

  async function submitForm() {
    if (!auth(editingId.value ? 'gw:channel:edit' : 'gw:channel:create')) return;
    clearFormErrors();
    if (!form.name?.trim()) {
      fieldErrors.name = '请输入渠道名称';
      return;
    }
    if (!/^https?:\/\//.test(form.base_url ?? '')) {
      fieldErrors.base_url = '请输入有效的服务地址（http:// 或 https:// 开头）';
      return;
    }
    if (!editingId.value && !form.key) {
      fieldErrors.key = '请输入认证凭据';
      return;
    }
    const mapping = mappingPayload();
    if (!mapping) return;
    if (!publishedModelNames.value.length) {
      fieldErrors.modelNames = '请填写模型清单或模型映射';
      return;
    }
    saving.value = true;
    try {
      const payload: Record<string, any> = {
        name: form.name.trim(),
        type: 1,
        base_url: form.base_url.trim(),
        models: publishedModelNames.value.join(','),
      };
      if (form.key) payload.key = form.key;
      payload.test_model = form.test_model || '';
      // Always send editable optional fields so clearing them persists.
      payload.remark = form.remark?.trim() || '';
      payload.model_mapping = JSON.stringify(mapping);

      let modelSync: API.GwChannelModelSync | undefined;
      if (editingId.value) {
        const result = await Api.gateway.channelUpdate({ id: editingId.value }, payload as any, { successMsg: '', showErrorMsg: false });
        modelSync = result?.model_sync;
        if (result?.retest_required) message.warning('地址/凭据/映射已变更，建议重新深度测试');
      } else {
        // 「保存为启用状态」未勾选：创建时直接落库手动禁用（新建渠道不在 new-api
        // 内存缓存，创建后再调 status 接口会静默 no-op）
        if (form.saveEnabled === false) payload.status = 2;
        const result = await Api.gateway.channelCreate(payload as any, { successMsg: '', showErrorMsg: false });
        modelSync = result?.model_sync;
      }
      if (modelSync?.status === 'incomplete') {
        const reasons = modelSync.failures.map(item => `${item.model}：${item.message}`).join('；');
        message.warning(`渠道已保存，模型目录或计价同步未完成：${reasons}。系统将自动重试。`, 10);
      } else {
        message.success(editingId.value ? '更新成功' : '创建成功');
      }
      formVisible.value = false;
      load();
    } catch (e: any) {
      formError.value = e?.message || '保存失败';
    } finally {
      saving.value = false;
    }
  }

  /* -------------------- 深度测试（弹窗内运行 + 结果表） -------------------- */

  const testVisible = ref(false);
  const testing = ref(false);
  const testModels = ref<string[]>([]);
  const testModel = ref<string>('');
  const testTarget = ref<ChannelRow | null>(null);
  const testResult = ref<API.GwDeepTestResult | null>(null);

  function openTest(row: ChannelRow) {
    if (!auth('gw:channel:edit')) return;
    testTarget.value = row;
    testModels.value = String(row.models ?? '')
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
    testModel.value = row.test_model || testModels.value[0] || '';
    testResult.value = null;
    testVisible.value = true;
  }

  function deepTestName(type: string) {
    return DEEP_TEST_NAMES[type] ?? type;
  }

  function deepTestResultText(result: string) {
    return result === 'pass' ? '通过' : result === 'skipped' ? '不适用' : '失败';
  }

  function deepTestDetailText(item: { detail?: Record<string, any> | null }) {
    const detail = item?.detail ?? {};
    return String(detail.message || detail.reason || '—');
  }

  async function runTest() {
    if (!auth('gw:channel:edit')) return;
    if (!testTarget.value) return;
    testing.value = true;
    testResult.value = null;
    try {
      testResult.value = await Api.gateway.channelDeepTest(
        { id: testTarget.value.id },
        { model: testModel.value || undefined },
        { showErrorMsg: false },
      );
      load();
    } catch (e: any) {
      message.error(e?.message || '测试失败');
    } finally {
      testing.value = false;
    }
  }

  /* -------------------- 测试历史（弹窗表格 + 分页） -------------------- */

  const historyVisible = ref(false);
  const historyLoading = ref(false);
  const historyTarget = ref<ChannelRow | null>(null);
  const historyRows = ref<TestRecordRow[]>([]);
  const historyTotal = ref(0);
  const historyPage = ref(1);
  const historySize = ref(5);

  function openHistory(row: ChannelRow) {
    if (!auth('gw:channel:view')) return;
    historyTarget.value = row;
    historyPage.value = 1;
    historyRows.value = [];
    historyTotal.value = 0;
    historyVisible.value = true;
    loadHistory();
  }

  async function loadHistory() {
    if (!auth('gw:channel:view')) return;
    if (!historyTarget.value) return;
    historyLoading.value = true;
    try {
      const result = await Api.gateway.channelTestHistory({
        id: historyTarget.value.id,
        page: historyPage.value,
        pageSize: historySize.value,
      });
      historyRows.value = result?.items ?? [];
      historyTotal.value = result?.total ?? historyRows.value.length;
    } catch {
      historyRows.value = [];
      historyTotal.value = 0;
    } finally {
      historyLoading.value = false;
    }
  }

  function onHistoryPage(value: number) {
    historyPage.value = value;
    loadHistory();
  }

  function onHistorySize(value: number) {
    historySize.value = value;
    historyPage.value = 1;
    loadHistory();
  }

  useGatewayDialog(() => formVisible.value, () => { formVisible.value = false; }, 'channel-dialog-title', () => saving.value);
  useGatewayDialog(() => testVisible.value, () => { testVisible.value = false; }, 'deep-test-title', () => testing.value);
  useGatewayDialog(() => historyVisible.value, () => { historyVisible.value = false; }, 'test-history-title');
  useGatewayDialog(() => stateVisible.value, () => { stateVisible.value = false; }, 'state-dialog-title', () => stateSaving.value);
  useGatewayDialog(() => deleteVisible.value, () => { deleteVisible.value = false; }, 'delete-dialog-title', () => deleting.value);
  onMounted(load);

  defineExpose({ reload: load });
</script>
