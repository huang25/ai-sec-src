<template>
  <div class="table-toolbar">
    <div class="filters">
      <ConsoleSearch class="search-input" v-model="query" placeholder="模型名" aria-label="模型名称筛选" />
    </div>
  </div>

  <div class="table-scroll">
    <table v-table-actions class="ay-table gw-catalog-table">
      <colgroup>
        <col style="width: 140px" />
        <col style="width: 130px" />
        <col style="width: 130px" />
        <col style="width: 115px" />
        <col style="width: 115px" />
        <col style="width: 134px" />
        <col style="width: 100px" />
      </colgroup>
      <thead>
        <tr>
          <th>模型名</th>
          <th>所属渠道</th>
          <th>上游模型名</th>
          <th>输入单价<br />元 / 百万 Token</th>
          <th>输出单价<br />元 / 百万 Token</th>
          <th>计价同步时间</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td><strong>{{ row.displayName }}</strong></td>
          <td class="gw-wrap"><ModelChannels :model="row" /></td>
          <td class="gw-wrap">{{ row.upstreamName || row.displayName }}</td>
          <td>{{ row.price?.mode === 'expression' ? '按表达式计费' : row.price?.mode === 'per_call' ? `￥${row.price.per_request_yuan} / 次` : priceText(row.price?.input_yuan) }}</td>
          <td>{{ ['expression', 'per_call'].includes(row.price?.mode || '') ? '—' : priceText(row.price?.output_yuan) }}</td>
          <td>{{ row.price?.stale ? '读取失败，显示上次快照' : syncedText(row.price?.synced_at) }}</td>
          <td>
            <div class="review-row-actions">
              <button
                class="ay-link"
                type="button"
                :disabled="!auth('gw:model:edit')"
                @click="openPriceModal(row)"
              >
                修改单价
              </button>
            </div>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td colspan="7" class="empty">
            {{ loading ? '加载中…' : loadError || '暂无匹配模型，请从渠道配置模型清单。' }}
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

  <!-- 修改单价（front 'modelPrice' 弹窗） -->
  <Teleport to="body">
    <div v-if="priceVisible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02">
        <section class="modal wide" role="dialog" aria-modal="true" aria-labelledby="price-dialog-title">
          <header class="modal-header">
            <div>
              <h2 id="price-dialog-title">修改模型单价</h2>
              <p class="console-dialog-description">设置模型输入与输出的计费单价。</p>
            </div>
            <button
              class="icon-button"
              aria-label="关闭对话框"
              :disabled="priceSaving"
              @click="priceVisible = false"
            >
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>
          <div class="modal-body">
            <form id="model-price-form" novalidate @submit.prevent="savePrice">
              <h3>{{ priceTarget?.displayName }}</h3>
              <p v-if="['expression', 'per_call'].includes(priceTarget?.price?.mode || '')" class="model-access-hint">当前使用表达式或按次计费，保存后将改为下方输入、输出 Token 单价。</p>

              <label>
                输入单价（元 / 百万 Token）<span class="required">*</span>
                <ConsoleInput
                  v-model="priceForm.inputYuan"
                  type="number"
                  min="0"
                  step="0.0001"
                  required
                  aria-label="输入单价" :aria-invalid="!!priceFieldErrors.inputYuan" @input="delete priceFieldErrors.inputYuan"
                />
              <small v-if="priceFieldErrors.inputYuan" class="console-field-error" role="alert">{{ priceFieldErrors.inputYuan }}</small>
              </label>
              <label>
                输出单价（元 / 百万 Token）
                 <ConsoleHelp>
                输出价留空时与输入价一致。保存后更新模型单价和同步时间，不改写历史调用的消耗。
              </ConsoleHelp> <ConsoleInput
                  v-model="priceForm.outputYuan"
                  type="number"
                  min="0"
                  step="0.0001"
                  placeholder="留空与输入价一致"
                  aria-label="输出单价" :aria-invalid="!!priceFieldErrors.outputYuan" @input="delete priceFieldErrors.outputYuan"
                />
              <small v-if="priceFieldErrors.outputYuan" class="console-field-error" role="alert">{{ priceFieldErrors.outputYuan }}</small>
              </label>


            </form>
          </div>
          <footer class="modal-footer">
<p v-if="priceError" class="error console-dialog-error">{{ priceError }}</p>
            <button class="ay-btn" :disabled="priceSaving" @click="priceVisible = false">取消</button>
            <button
              class="ay-btn ay-btn-primary"
              type="submit"
              form="model-price-form"
              :disabled="priceSaving"
            >
              {{ priceSaving ? '保存中…' : '保存单价' }}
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
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { onMounted, reactive, ref, watch } from 'vue';
  import { useGatewayDialog } from './useGatewayDialog';
  import Api from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { useGatewayPermissions } from '@/hooks/useGatewayPermissions';
  import { formatToDateTime } from '@/utils/dateUtil';
  import ModelChannels from './model-channels.vue';

  /**
   * 管理员「模型管理」：全量模型目录 + 人民币计价（对齐 front manage tab）
   *
   * 模型由渠道清单自动生成，此处只做展示与单价维护；单价单位为元 / 百万 Token，
   * 保存后写回 new-api 计价配置实时生效。弹窗结构沿用 front 的 modal 系列样式。
   */
  defineOptions({
    name: 'GwManagePanel',
  });

  const emit = defineEmits<{
    (e: 'update:total', value: number): void;
  }>();

  type ModelRow = API.GwModel;

  const { can: auth } = useGatewayPermissions();

  const rows = ref<ModelRow[]>([]);
  const total = ref(0);
  const page = ref(1);
  const size = ref(10);
  const loading = ref(false);
  const loadError = ref('');
  const query = ref('');
  let loadSeq = 0;

  /** 与 front priceText 一致：￥x / 百万，未设置为「待设置」 */
  function priceText(value?: number) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '待设置';
    return `￥${value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })} / 百万`;
  }

  function syncedText(value?: string) {
    if (!value) return '未同步';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : formatToDateTime(date);
  }

  async function load() {
    const seq = ++loadSeq;
    loading.value = true;
    loadError.value = '';
    try {
      const params: any = { page: page.value, pageSize: size.value };
      if (query.value.trim()) params.display_name = query.value.trim();
      const res = await Api.gateway.modelList(params);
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

  /* -------------------- 修改单价 -------------------- */

  const priceVisible = ref(false);
  const priceSaving = ref(false);
  const priceError = ref('');
  const priceFieldErrors = reactive<Record<string, string>>({});
  const priceTarget = ref<ModelRow | null>(null);
  const priceForm = reactive<{ inputYuan: number | string; outputYuan: number | string }>({
    inputYuan: '',
    outputYuan: '',
  });

  function openPriceModal(record: ModelRow) {
    if (!auth('gw:model:edit')) return;
    priceTarget.value = record;
    priceForm.inputYuan = record.price?.input_yuan ?? '';
    priceForm.outputYuan = record.price?.output_yuan ?? '';
    priceError.value = '';
    Object.keys(priceFieldErrors).forEach(key => delete priceFieldErrors[key]);
    priceVisible.value = true;
  }

  async function savePrice() {
    if (!auth('gw:model:edit')) return;
    priceError.value = '';
    Object.keys(priceFieldErrors).forEach(key => delete priceFieldErrors[key]);
    const target = priceTarget.value;
    if (!target) return;

    const input = priceForm.inputYuan === '' ? NaN : Number(priceForm.inputYuan);
    if (!Number.isFinite(input) || input < 0) {
      priceFieldErrors.inputYuan = '请输入合法的输入单价（≥ 0）';
      return;
    }
    let output: number | undefined;
    if (priceForm.outputYuan !== '' && priceForm.outputYuan != null) {
      output = Number(priceForm.outputYuan);
      if (!Number.isFinite(output) || output < 0) {
        priceFieldErrors.outputYuan = '请输入合法的输出单价（≥ 0），或留空与输入价一致';
        return;
      }
    }

    priceSaving.value = true;
    try {
      const payload: any = { input_yuan: input };
      if (target.price?.version) payload.expected_version = target.price.version;
      if (output != null) payload.output_yuan = output;
      await Api.gateway.modelUpdatePrice({ id: target.id }, payload);
      priceVisible.value = false;
      load();
    } catch (e: any) {
      priceError.value = e?.message || '保存失败';
    } finally {
      priceSaving.value = false;
    }
  }

  useGatewayDialog(() => priceVisible.value, () => { priceVisible.value = false; }, 'price-dialog-title', () => priceSaving.value);
  onMounted(load);

  defineExpose({ reload: load });
</script>
