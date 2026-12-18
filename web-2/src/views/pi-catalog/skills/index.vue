<template>
  <div class="pi-catalog-page">
    <section class="ay-panel resource-panel">
      <div class="ay-panel-inner">
        <input
          ref="archiveInput"
          type="file"
          accept=".zip"
          class="pi-hidden-input"
          @change="onArchiveSelected"
        />
        <input
          ref="replaceInput"
          type="file"
          accept=".zip"
          class="pi-hidden-input"
          @change="onReplaceSelected"
        />

        <div class="table-toolbar">
          <div class="filters">
            <ConsoleSearch class="search-input" v-model="query" placeholder="技能标识 / 名称" aria-label="技能筛选" />
          </div>
          <div class="ay-actions">
            <button class="ay-btn ay-btn-small" type="button" @click="load()">刷新</button>
            <button
              class="ay-btn ay-btn-small ay-btn-primary"
              type="button"
              :disabled="uploading"
              @click="pickArchive"
            >
              <Icon class="icon" icon="ant-design:upload-outlined" />上传技能包
            </button>
          </div>
        </div>

        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="muted">{{ notice }}</p>

        <div class="table-scroll pi-skill-table-scroll">
          <table v-table-actions class="ay-table pi-skill-table">
            <colgroup>
              <col style="width: 16%" />
              <col style="width: 16%" />
              <col />
              <col style="width: 60px" />
              <col style="width: 120px" />
              <col style="width: 80px" />
              <col style="width: 112px" />
            </colgroup>
            <thead>
              <tr>
                <th>标识</th>
                <th>名称</th>
                <th>说明</th>
                <th>文件</th>
                <th>内容哈希</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.code">
                <td><strong>{{ row.code }}</strong></td>
                <td>{{ row.name }}</td>
                <td><div class="pi-skill-description" :title="row.description || ''">{{ row.description || '—' }}</div></td>
                <td>{{ (row.files ?? []).length }}</td>
                <td><code class="pi-code">{{ (row.contentHash || '').slice(0, 12) || '—' }}</code></td>
                <td>
                  <span class="status" :class="{ disabled: row.status !== 'active' }">
                    <i class="dot" />{{ row.status === 'active' ? '启用' : '停用' }}
                  </span>
                </td>
                <td class="pi-skill-actions">
                  <div class="review-row-actions">
                    <button class="ay-link" type="button" @click="openEdit(row)">查看</button>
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
                        ? '没有匹配的技能'
                        : '还没有技能；把 code-review 目录打成 zip 上传即可'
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
          label="技能"
          @update:model-value="load"
          @update:size="changePageSize"
        />

        <div class="info-strip">
          <Icon class="icon" icon="ant-design:info-circle-outlined" />
          <span>上传 zip 技能包，包内必须有 SKILL.md；同名即覆盖，不做版本，变更以内容哈希留痕。</span>
        </div>
      </div>
    </section>

    <ConsoleDialog wrap-class-name="workflow-dialog"
      v-model:open="modalOpen"
      :title="editing ? `技能 · ${editing.code}` : '技能'"
      width="820px"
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
        <div class="pi-skill-summary">
          <div class="pi-skill-summary-main">
            <strong>{{ editing?.code }}</strong>
            <span class="badge">{{ form.status === 'active' ? '启用' : '停用' }}</span>
            <span class="muted">哈希 {{ (editing?.contentHash || '').slice(0, 12) || '—' }}</span>
            <span class="muted">{{ (editing?.files ?? []).length }} 个文件</span>
          </div>
          <button
            class="ay-btn ay-btn-small"
            type="button"
            :disabled="uploading"
            @click="replaceInput?.click()"
          >
            上传新压缩包覆盖
          </button>
        </div>


        <a-form layout="vertical" class="pi-modal-form" :disabled="saving">
          <div class="pi-form-grid">
            <a-form-item
              label="名称"
              required
              :validate-status="nameError ? 'error' : undefined"
              :help="nameError || undefined"
            >
              <ConsoleInput v-model:value="form.name" :maxlength="120" />
            </a-form-item>
            <a-form-item label="状态">
              <a-select v-model:value="form.status" :options="statusOptions" />
            </a-form-item>
          </div>

          <a-form-item label="说明">
            <ConsoleInput v-model:value="form.description" :maxlength="500" />
          </a-form-item>

          <a-form-item label="出网名单（留空表示不出网）">
            <a-select
              v-model:value="form.egressAllowlist"
              mode="tags"
              placeholder="输入域名后回车，如 api.example.com"
              :open="false"
            />

          </a-form-item>

          <div class="pi-skill-section">
            <div class="pi-skill-section-head">
              <span>SKILL.md</span>
              <span class="muted">只读；改内容请上传新压缩包</span>
            </div>
            <pre class="pi-skill-content">{{ previewContent || '（空）' }}</pre>
          </div>

          <div v-if="previewFiles.length" class="pi-skill-section">
            <div class="pi-skill-section-head">
              <span>附带文件</span>
              <span class="muted">存放于对象存储，路径相对技能根目录</span>
            </div>
            <div v-for="file in previewFiles" :key="file.path" class="pi-file-row">
              <code class="pi-code">{{ file.path }}</code>
              <span class="muted">{{ formatSize(file.size) }}</span>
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
  import type { PiSkill } from '@/api/backend/api/piCatalog';
  import { piCatalogApi, uploadPiSkill } from '@/api/backend/api/piCatalog';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { Icon } from '@/components/basic/icon';
  import FrontScope from '@/components/basic/front-scope/index.vue';

  /**
   * 技能目录
   *
   * 一份 zip 一个技能：包内必须有 SKILL.md，同名即覆盖，不做版本，
   * 变更以内容哈希留痕。UI 按 web-2 的 front 风格落地（panel + ay-table + 弹窗表单）。
   */
  defineOptions({
    name: 'PiCatalogSkills',
  });

  const statusOptions = [
    { value: 'active', label: '启用' },
    { value: 'disabled', label: '停用' },
  ];

  /** 弹窗内容滚动：两侧预留滚动条槽，避免滚动条贴住输入框右边框 */
  const modalBodyStyle = {
    maxHeight: '70vh',
    overflowY: 'auto' as const,
    padding: '20px 32px 20px 24px',
    scrollbarGutter: 'stable' as const,
  };

  const loading = ref(false);
  const uploading = ref(false);
  const saving = ref(false);
  const error = ref('');
  const notice = ref('');
  const query = ref('');
  const items = ref<PiSkill[]>([]);
  const page = ref(1);
  const pageSize = ref(10);
  const total = ref(0);
  const modalOpen = ref(false);
  const editing = ref<PiSkill>();
  const archiveInput = ref<HTMLInputElement>();
  const replaceInput = ref<HTMLInputElement>();

  const form = reactive({
    name: '',
    description: '',
    status: 'active',
    egressAllowlist: [] as string[],
  });
  const previewContent = ref('');
  const previewFiles = ref<{ path: string; size: number }[]>([]);
  /** 名称字段校验错误：显示在输入框下方 */
  const nameError = ref('');

  /** 列表已由后端按关键字分页，这里直接使用当前页数据。 */
  const rows = computed(() => items.value);

  function fail(e: unknown) {
    error.value = e instanceof Error ? e.message : '操作失败';
  }

  function formatSize(size: number) {
    return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KB`;
  }

  async function load(target = page.value) {
    loading.value = true;
    error.value = '';
    try {
      const result = await piCatalogApi.skillPage(target, pageSize.value, query.value.trim());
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

  function pickArchive() {
    archiveInput.value?.click();
  }

  /** 上传压缩包＝新增或覆盖：code 由包内 SKILL.md 的 name / 文件名决定。 */
  async function uploadArchive(file: File, code?: string) {
    uploading.value = true;
    error.value = '';
    try {
      const result = await uploadPiSkill(file, code);
      notice.value = result.created
        ? `技能 ${result.code} 已创建`
        : `技能 ${result.code} 已按新压缩包覆盖（${result.contentHash.slice(0, 12)}）`;
      await load();
      if (editing.value && editing.value.code === result.code) {
        await openEdit(result);
      }
    } catch (e) {
      fail(e);
    } finally {
      uploading.value = false;
    }
  }

  async function onArchiveSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await uploadArchive(file);
    }
  }

  async function onReplaceSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file && editing.value) {
      await uploadArchive(file, editing.value.code);
    }
  }

  // 用户改名称时重新校验，避免已经改对了提示还挂着
  watch(() => form.name, () => {
    if (!nameError.value) return;
    const name = form.name.trim();
    if (name === '') nameError.value = '请填写名称';
    else if (name.length > 120) nameError.value = '名称不能超过 120 个字符';
    else nameError.value = '';
  });

  async function openEdit(item: PiSkill) {
    error.value = '';
    try {
      const full = await piCatalogApi.skillDetail(item.id);
      editing.value = full;
      form.name = full.name;
      form.description = full.description;
      form.status = full.status;
      form.egressAllowlist = [...(full.egressAllowlist ?? [])];
      nameError.value = '';
      previewContent.value = full.content ?? '';
      previewFiles.value = (full.files ?? []).map((file) => ({
        path: file.path,
        size: file.size,
      }));
      modalOpen.value = true;
    } catch (e) {
      fail(e);
    }
  }

  async function save() {
    if (!editing.value) return;
    nameError.value = '';
    const name = form.name.trim();
    if (name === '') {
      nameError.value = '请填写名称';
      return;
    }
    if (name.length > 120) {
      nameError.value = '名称不能超过 120 个字符';
      return;
    }
    saving.value = true;
    error.value = '';
    try {
      await piCatalogApi.updateSkill(editing.value.id, {
        name,
        description: form.description.trim(),
        status: form.status,
        egressAllowlist: form.egressAllowlist,
      });
      notice.value = `技能 ${editing.value.code} 已更新`;
      modalOpen.value = false;
      await load();
    } catch {
      // 后端错误由全局 message 弹窗提示，编辑框内不再重复展示
    } finally {
      saving.value = false;
    }
  }

  async function remove(item: PiSkill) {
    error.value = '';
    try {
      await piCatalogApi.deleteSkill(item.id);
      notice.value = `技能 ${item.code} 已删除`;
      if (editing.value?.code === item.code) {
        modalOpen.value = false;
      }
      await load();
    } catch (e) {
      fail(e);
    }
  }

  function confirmRemove(item: PiSkill) {
    Modal.confirm({
      maskClosable: false,
      title: `删除技能 ${item.code}`,
      content: '删除后不可恢复；被工作流引用时会被拒绝。',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: () => remove(item),
    });
  }

  onMounted(load);
</script>

<style lang="less">
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table.ay-table { table-layout: fixed; width: 100%; min-width: 720px; }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table td { white-space: normal; overflow-wrap: anywhere; }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-description { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; white-space: normal; overflow-wrap: anywhere; }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table .ay-link { white-space: nowrap; }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table th:last-child,
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table .pi-skill-actions { position: sticky; right: 0; z-index: 1; background: var(--ui-surface); }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table th:last-child { background: var(--ui-table-head); }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-actions .review-row-actions { flex-wrap: nowrap; gap: 12px; }
  .ay-scope.figma-console-scope .pi-catalog-page .pi-skill-table-scroll .pi-skill-table tbody tr:hover .pi-skill-actions { background: var(--ui-table-hover); }
  .ay-scope {
    .pi-hidden-input {
      display: none;
    }

    .pi-wrap {
      overflow-wrap: anywhere;
      white-space: normal;
    }

    .pi-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-wrap: anywhere;
    }

    .pi-skill-table td {
      vertical-align: top;
    }

    .pi-modal-form .ant-form-item {
      margin-bottom: 14px;
    }


    .pi-form-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 16px;
    }

    .pi-skill-summary {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      border-radius: 8px;
      background: #f7faff;
    }

    .pi-skill-summary-main {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      min-width: 0;
    }

    .pi-skill-summary-main strong {
      font-size: 14px;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-skill-summary-main .muted {
      font-size: 12px;
    }

    .pi-skill-note {
      margin: 8px 0 14px;
      font-size: 12px;
    }

    .pi-skill-hint {
      margin: 6px 0 0;
      font-size: 12px;
      line-height: 1.6;
      color: var(--ay-muted, #7b8aa3);
    }

    .pi-skill-section {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px dashed var(--ay-border, #e4ebf6);
    }

    .pi-skill-section-head {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--ay-text, #1f2d3d);
    }

    .pi-skill-section-head .muted {
      font-weight: 400;
    }

    .pi-skill-content {
      margin: 0;
      padding: 12px 24px 12px 12px;
      max-height: 280px;
      overflow: auto;
      scrollbar-gutter: stable;
      border: 1px solid var(--ay-border, #e4ebf6);
      border-radius: 8px;
      background: #fbfdff;
      color: var(--ui-text);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      line-height: 1.6;
      white-space: pre-wrap;
    }

    .pi-file-row {
      display: flex;
      gap: 12px;
      align-items: baseline;
      padding: 3px 0;
    }

    @media (max-width: 720px) {
      .pi-form-grid {
        grid-template-columns: 1fr;
      }
    }
  }
</style>
