<template>
  <div class="doc-space">
    <section id="file-review-panel" class="file-review-page" aria-label="文件审核">
      <section class="file-review-content">
        <div>
          <div class="review-status-toolbar">
            <div class="tabs ay-tabs review-status-tabs" role="tablist" aria-label="审核状态">
              <button
                v-for="tab in tabs"
                :key="tab.value"
                type="button"
                role="tab"
                :aria-selected="status === tab.value"
                :class="{ active: status === tab.value }"
                @click="switchStatus(tab.value)"
              >
                {{ tab.label }}<span>{{ tabCount(tab.value) }}</span>
              </button>
            </div>
          </div>

          <div class="file-review-filters">
            <ConsoleSearch class="doc-canvas-search"
              v-model="keyword"
              :placeholder="canManageReview ? '搜索文件名称或上传人' : '搜索本人上传的文件名称'"
              aria-label="搜索审核文件"
              @enter-press="search"
            />
            <div class="review-upload-date">
              <span>上传时间</span>
              <FrontDateRange
                model-value="custom"
                :presets="false"
                v-model:start="start"
                v-model:end="end"
                label="审核文件上传"
              />
            </div>
            <button class="ay-link" type="button" @click="search">搜索</button>
            <button v-if="hasFilter" class="ay-link" type="button" @click="reset">重置</button>
          </div>

          <p v-if="rangeError" class="error" role="alert">{{ rangeError }}</p>
          <p v-if="error" class="error" role="alert">{{ error }}</p>

          <div ref="reviewTableScroll" class="table-scroll file-review-scroll" :class="{ 'has-fixed-actions-shadow': !reviewTableEdge.right }">
            <table v-table-actions ref="reviewTable" class="ay-table file-review-table" aria-label="上传文件审核列表">
              <colgroup>
                <col style="width: 200px" />
                <col style="width: 85px" />
                <col style="width: 90px" />
                <col style="width: 110px" />
                <col style="width: 145px" />
                <col style="width: 90px" />
                <col style="width: 100px" />
                <col style="width: 145px" />
                <col style="width: 160px" />
                <col :style="{ width: reviewActionsWidth }" />
              </colgroup>
              <thead>
                <tr>
                  <th>文件名称</th>
                  <th>大小</th>
                  <th>上传人</th>
                  <th>上传角色</th>
                  <th>上传时间</th>
                  <th>审核状态</th>
                  <th>审核人</th>
                  <th>审核时间</th>
                  <th>审核信息</th>
                  <th class="review-actions-cell">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in items" :key="row.id">
                  <td>
                    <button
                      v-if="row.status !== 'rejected'"
                      class="ay-link review-file-name"
                      type="button"
                      @click="openPreview(row)"
                    >
                      <FileThumbnail
                        :name="row.name"
                        :mime-type="row.mimeType"
                        :size="28"
                      />
                      <strong>{{ row.name }}</strong>
                    </button>
                    <span
                      v-else
                      class="review-file-name is-disabled"
                      title="已驳回文件已移出团队文件，不可预览"
                    >
                      <FileThumbnail :name="row.name" :mime-type="row.mimeType" :size="28" />
                      <strong>{{ row.name }}</strong>
                    </span>
                  </td>
                  <td>{{ formatSizeUnits(row.size || 0) }}</td>
                  <td>{{ row.uploaderName || '—' }}</td>
                  <td class="review-wrap">{{ row.uploaderRole || '—' }}</td>
                  <td>{{ formatTime(row.createdAt) }}</td>
                  <td>
                    <span class="file-review-status" :class="row.status">
                      {{ statusLabelOf(row.status) }}
                    </span>
                  </td>
                  <td>{{ row.reviewerName || '—' }}</td>
                  <td>{{ row.reviewedAt ? formatTime(row.reviewedAt) : '—' }}</td>
                  <td class="review-wrap">
                    <template v-if="row.status === 'pending'">
                      <span class="muted">等待审核</span>
                    </template>
                    <template v-else-if="row.status === 'rejected'">
                      <span class="review-reason" :title="row.remark">
                        {{ row.remark || '未填写原因' }}
                      </span>
                    </template>
                    <span v-else class="muted">—</span>
                  </td>
                  <td class="review-actions-cell">
                    <div class="review-row-actions">
                      <button
                        v-if="row.status !== 'rejected'"
                        class="ay-link"
                        type="button"
                        @click="openPreview(row)"
                      >
                        预览
                      </button>
                      <template v-if="row.status === 'pending' && canManageReview">
                        <button class="ay-link" type="button" @click="openApprove(row)">审核通过</button>
                        <button class="ay-link danger-text" type="button" @click="openReject(row)">
                          审核不通过
                        </button>
                      </template>
                      <button
                        v-else-if="row.status !== 'pending'"
                        class="ay-link"
                        type="button"
                        @click="openDetail(row)"
                      >
                        审核详情
                      </button>
                    </div>
                  </td>
                </tr>
                <tr v-if="!items.length && !loading">
                  <td colspan="10" class="empty">
                    <Icon class="icon" icon="ant-design:file-outlined" />
                    <p>暂无审核记录</p>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <FrontPager
            :model-value="page"
            :size="pageSize"
            :total="total"
            :size-options="[10, 20, 50]"
            :disabled="loading"
            label="文件审核"
            @update:model-value="$event !== page && goPage($event)"
            @update:size="pageSize = $event; search()"
          />
        </div>
      </section>

      <!-- 审核弹窗：通过确认 / 不通过原因 / 审核详情 -->
      <Teleport to="body">
        <div v-if="modal" class="ay-scope">
          <div
            class="modal-backdrop ay-page console-v02 document-modal-backdrop"
          >
            <section
              class="modal file-review-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="file-review-modal-title"
            >
              <header class="modal-header">
                <div>
                  <h2 id="file-review-modal-title">
                    {{ modalTitle }}
                  </h2>
                  <p class="console-dialog-description">查看文件信息并确认审核结果。</p>
                </div>
                <button class="icon-button" aria-label="关闭审核弹窗" @click="closeModal">
                  <Icon class="icon" icon="ant-design:close-outlined" />
                </button>
              </header>

              <div class="modal-body">
                <p class="review-modal-filename">{{ activeRow?.name }}</p>

                <dl v-if="modal === 'detail'" class="review-result-detail">
                  <dt>审核状态</dt>
                  <dd>{{ statusLabelOf(activeRow?.status || 'pending') }}</dd>
                  <dt>上传人</dt>
                  <dd>{{ activeRow?.uploaderName || '—' }}</dd>
                  <dt>上传角色</dt>
                  <dd>{{ activeRow?.uploaderRole || '—' }}</dd>
                  <dt>审核人</dt>
                  <dd>{{ activeRow?.reviewerName || '—' }}</dd>
                  <dt>审核时间</dt>
                  <dd>{{ activeRow?.reviewedAt ? formatTime(activeRow.reviewedAt) : '—' }}</dd>
                  <template v-if="activeRow?.status === 'rejected'">
                    <dt>不通过原因</dt>
                    <dd class="review-reason-full">{{ activeRow?.remark || '未填写原因' }}</dd>
                  </template>
                </dl>

                <p v-else-if="modal === 'approve'" class="review-modal-text">
                  确认通过「{{ activeRow?.name }}」的审核？通过后文件会出现在团队文件中，并按角色权限展示。
                </p>

                <label v-else class="review-rejection-label">
                  不通过原因 <span class="danger-text">*</span>
                  <ConsoleInput multiline
                    v-model="reason"
                    rows="5"
                    maxlength="200"
                    placeholder="请填写审核不通过的原因"
                    aria-label="审核不通过原因"
                  ></ConsoleInput>
                  <small class="muted">{{ reason.length }} / 200</small>
                </label>

                <p v-if="modalError" class="error" role="alert">{{ modalError }}</p>
              </div>

              <footer class="modal-footer">
                <button class="ay-btn" type="button" :disabled="submitting" @click="closeModal">
                  {{ modal === 'detail' ? '关闭' : '取消' }}
                </button>
                <button
                  v-if="modal !== 'detail'"
                  class="ay-btn ay-btn-primary"
                  type="button"
                  :disabled="submitting"
                  @click="submitModal"
                >
                  {{ modal === 'approve' ? '确认通过' : '确认不通过' }}
                </button>
              </footer>
            </section>
          </div>
        </div>
      </Teleport>

      <!-- 审核前预览文件内容 -->
      <FilePreviewModal ref="previewModalRef" hide-permission />
    </section>
  </div>
</template>

<script lang="ts" setup>
import ConsoleInput from '@/components/basic/console-controls/ConsoleInput.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { computed, onMounted, ref, watch } from 'vue';
  import { useResizeObserver, useScroll } from '@vueuse/core';
  import { message } from 'ant-design-vue';
  import { Api } from '@/api/';
  import { hasPermission } from '@/permission';
  import { useUserStore } from '@/store/modules/user';
  import { Icon } from '@/components/basic/icon';
  import FrontDateRange from '@/components/basic/front-date-range/index.vue';
  import FrontPager from '@/components/basic/front-pager/index.vue';
  import { formatSizeUnits } from '@/utils';
  import { formatToDateTime } from '@/utils/dateUtil';
  import FilePreviewModal from './components/file-preview-modal.vue';
  import FileThumbnail from './components/file-thumbnail.vue';

  defineOptions({
    name: 'NetDiskReview',
  });

  type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'all';
  type ModalKind = '' | 'approve' | 'reject' | 'detail';
  const userStore = useUserStore();
  const canManageReview = computed(() => hasPermission('netdisk:review:manage')
    || userStore.userInfo?.roles?.some(role => role.value === 'admin'));

  const tabs: { label: string; value: ReviewStatus }[] = [
    { label: '全部', value: 'all' },
    { label: '待审核', value: 'pending' },
    { label: '已通过', value: 'approved' },
    { label: '已驳回', value: 'rejected' },
  ];

  const loading = ref(false);
  const error = ref('');
  const items = ref<API.ReviewItem[]>([]);
  const reviewActionsWidth = computed(() => canManageReview.value && items.value.some(row => row.status === 'pending') ? '220px' : '160px');
  const reviewTableScroll = ref<HTMLDivElement | null>(null);
  const reviewTable = ref<HTMLTableElement | null>(null);
  const { arrivedState: reviewTableEdge, measure: measureReviewScroll } = useScroll(reviewTableScroll);
  useResizeObserver([reviewTableScroll, reviewTable], measureReviewScroll);
  const total = ref(0);
  const page = ref(1);
  const pageSize = ref(10);
  const status = ref<ReviewStatus>('pending');
  const keyword = ref('');
  const start = ref('');
  const end = ref('');
  const counts = ref<Record<ReviewStatus, number>>({
    all: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
  });

  const modal = ref<ModalKind>('');
  const activeRow = ref<API.ReviewItem | null>(null);
  const reason = ref('');
  const modalError = ref('');
  const submitting = ref(false);

  const previewModalRef = ref<InstanceType<typeof FilePreviewModal>>();

  const maxPage = computed(() => Math.max(Math.ceil(total.value / pageSize.value), 1));
  const hasFilter = computed(
    () => !!keyword.value.trim() || !!start.value || !!end.value || status.value !== 'pending',
  );
  const rangeError = computed(() =>
    start.value && end.value && start.value > end.value ? '起始日不能晚于结束日' : '',
  );
  const modalTitle = computed(() => {
    if (modal.value === 'approve') return '审核通过';
    if (modal.value === 'reject') return '审核不通过';
    return '审核详情';
  });

  const statusLabelOf = (value: string) => {
    if (value === 'pending') return '待审核';
    if (value === 'approved') return '已通过';
    if (value === 'rejected') return '已驳回';
    return '全部';
  };

  const tabCount = (value: ReviewStatus) => counts.value[value] ?? 0;

  const formatTime = (value?: string) => (value ? formatToDateTime(value) : '—');

  const loadCounts = async () => {
    try {
      const [all, pending, approved, rejected] = await Promise.all([
        Api.netDiskReview.netDiskReviewList({ status: 'all', page: 1, pageSize: 1 }),
        Api.netDiskReview.netDiskReviewList({ status: 'pending', page: 1, pageSize: 1 }),
        Api.netDiskReview.netDiskReviewList({ status: 'approved', page: 1, pageSize: 1 }),
        Api.netDiskReview.netDiskReviewList({ status: 'rejected', page: 1, pageSize: 1 }),
      ]);
      counts.value = {
        all: all.total ?? 0,
        pending: pending.total ?? 0,
        approved: approved.total ?? 0,
        rejected: rejected.total ?? 0,
      };
    } catch {
      // 角标失败不影响列表
    }
  };

  const load = async () => {
    if (rangeError.value) {
      items.value = [];
      total.value = 0;
      return;
    }

    loading.value = true;
    error.value = '';
    try {
      const data = await Api.netDiskReview.netDiskReviewList({
        status: status.value,
        page: page.value,
        pageSize: pageSize.value,
        keyword: keyword.value.trim() || undefined,
        start: start.value || undefined,
        end: end.value || undefined,
      });
      items.value = data.items || [];
      total.value = data.total || 0;
      if (status.value === 'pending') counts.value.pending = total.value;
    } catch (e: any) {
      error.value = e?.message || '审核列表加载失败';
      items.value = [];
      total.value = 0;
    } finally {
      loading.value = false;
    }
  };

  const search = () => {
    page.value = 1;
    load();
  };

  const switchStatus = (value: ReviewStatus) => {
    if (status.value === value) return;
    status.value = value;
    page.value = 1;
    load();
  };

  const reset = () => {
    keyword.value = '';
    start.value = '';
    end.value = '';
    status.value = 'pending';
    page.value = 1;
    load();
  };

  const goPage = (next: number) => {
    page.value = Math.min(Math.max(next, 1), maxPage.value);
    load();
  };

  /** 预览前置校验中：避免连点重复请求 */
  const previewChecking = ref(false);

  const openPreview = async (row: API.ReviewItem) => {
    // 驳回时后端会清理暂存对象，已驳回记录没有可预览的源文件
    if (row.status === 'rejected') {
      message.warning('已驳回文件不可预览');
      return;
    }
    if (previewChecking.value) return;
    previewChecking.value = true;
    try {
      // 审核记录不是文件快照：先确认对象仍在，避免弹窗打开后没有内容
      const preview = await Api.netDiskReview.netDiskReviewPreview(row.id, {
        showErrorMsg: false,
      });
      previewModalRef.value?.open(
        {
          id: String(row.id),
          type: 'file',
          name: row.name,
          fsize: row.size || '0',
          mimeType: row.mimeType,
          putTime: row.createdAt,
          uploader: row.uploaderName,
          belongTo: row.targetPath || '',
        } as API.SFileInfo,
        row.targetPath || '',
        row.id,
        preview,
      );
    } catch (err: any) {
      const notFound =
        err?.response?.status === 404
        || err?.response?.data?.code === 404
        || err?.code === 404;
      message.warning(
        notFound ? '文件已被删除，暂时无法查看' : err?.message || '文件预览失败，请稍后重试',
      );
    } finally {
      previewChecking.value = false;
    }
  };

  const openApprove = (row: API.ReviewItem) => {
    if (!canManageReview.value) return;
    activeRow.value = row;
    modal.value = 'approve';
    reason.value = '';
    modalError.value = '';
  };

  const openReject = (row: API.ReviewItem) => {
    if (!canManageReview.value) return;
    activeRow.value = row;
    modal.value = 'reject';
    reason.value = '';
    modalError.value = '';
  };

  const openDetail = (row: API.ReviewItem) => {
    activeRow.value = row;
    modal.value = 'detail';
    modalError.value = '';
  };

  const closeModal = () => {
    if (submitting.value) return;
    modal.value = '';
    activeRow.value = null;
    reason.value = '';
    modalError.value = '';
  };

  const submitModal = async () => {
    if (!activeRow.value || !canManageReview.value) return;
    if (modal.value === 'reject' && !reason.value.trim()) {
      modalError.value = '请填写审核不通过的原因';
      return;
    }

    submitting.value = true;
    modalError.value = '';
    try {
      if (modal.value === 'approve') {
        await Api.netDiskReview.netDiskReviewApprove({ id: activeRow.value.id });
        message.success(`已通过「${activeRow.value.name}」`);
      } else {
        await Api.netDiskReview.netDiskReviewReject({
          id: activeRow.value.id,
          remark: reason.value.trim(),
        });
      }
      modal.value = '';
      activeRow.value = null;
      await Promise.all([load(), loadCounts()]);
    } catch (e: any) {
      modalError.value = e?.message || '操作失败，请重试';
    } finally {
      submitting.value = false;
    }
  };

  watch([keyword, start, end], () => {
    page.value = 1;
  });

  watch(total, (value) => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(value / pageSize.value)));
  });

  onMounted(() => {
    load();
    loadCounts();
  });
</script>

<style lang="less">
  .ay-scope .console-v02 {
    .review-status-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 20px;
      border-bottom: 1px solid var(--ui-line);

      > .ay-btn { flex-shrink: 0; }
    }

    .review-status-toolbar > .review-status-tabs {
      display: flex;
      flex: 1;
      min-width: 0;
      align-self: stretch;
      align-items: stretch;
      overflow-x: auto;
      margin: 0 0 -1px;
      padding-bottom: 0;
      background: none;

      button {
        height: auto;

        &.active::after {
          bottom: 0;
        }
      }
    }

    .file-review-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
      margin-bottom: 18px;

      .doc-canvas-search {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 280px;
        height: 32px;
        padding: 0 10px;
        border: 1px solid #e1e8f4;
        border-radius: 8px;
        background: #fff;

        input {
          flex: 1;
          border: 0;
          outline: none;
          font-size: 13px;
        }
      }
    }

    .review-upload-date {
      display: flex;
      align-items: center;
      gap: 10px;
      color: var(--ui-muted);
      font-size: 12px;
    }

    .file-review-scroll {
      isolation: isolate;
    }

    .file-review-table {
      table-layout: fixed;
      min-width: 1230px;

      td {
        vertical-align: middle;
      }

      td.review-wrap {
        white-space: normal;
        overflow-wrap: anywhere;
      }

      .review-actions-cell {
        position: sticky;
        right: 0;
        z-index: 2;
        padding: 12px 16px;
        text-align: center;
        background: var(--ui-surface);

        &::after {
          position: absolute;
          top: 0;
          bottom: -1px;
          left: 0;
          width: 30px;
          transform: translateX(-100%);
          content: '';
          pointer-events: none;
          transition: box-shadow 200ms ease;
        }
      }

      th.review-actions-cell {
        z-index: 3;
        background: var(--ui-table-head);
      }

      tbody tr:hover > .review-actions-cell {
        background: var(--ui-table-hover);
      }

      .review-actions-cell .review-row-actions {
        justify-content: center;
        flex-wrap: nowrap;
        gap: 12px;

        .ay-link { white-space: nowrap; font-size: 14px; line-height: 22px; }
      }
    }

    .file-review-scroll.has-fixed-actions-shadow .review-actions-cell::after {
      box-shadow: inset -10px 0 8px -8px rgb(38 38 70 / 16%);
    }

    .review-file-name {
      display: flex;
      align-items: center;
      gap: 8px;
      white-space: normal;
      overflow-wrap: anywhere;
      text-align: left;
    }

    .review-file-name.is-disabled {
      color: var(--ui-text-tertiary, #8b98ab);
      cursor: default;
    }

    .file-review-status {
      display: inline-flex;
      padding: 4px 8px;
      border-radius: 4px;
      font-size: 12px;
      white-space: nowrap;

      &.pending {
        background: color-mix(in srgb, var(--ui-warning) 10%, transparent);
        color: var(--ui-warning);
      }

      &.approved {
        background: color-mix(in srgb, var(--ui-success) 10%, transparent);
        color: var(--ui-success);
      }

      &.rejected {
        background: color-mix(in srgb, var(--ui-danger) 10%, transparent);
        color: var(--ui-danger);
      }
    }

    .review-reason {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      color: var(--ui-danger);
    }

    .review-row-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;

      button {
        font-size: 12px;
      }
    }

    .file-review-modal {
      width: min(560px, 94vw);
    }

    .review-modal-filename {
      margin-bottom: 16px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }

    .review-modal-text {
      color: var(--ay-muted);
    }

    .review-rejection-label {
      display: block;
      color: var(--ui-secondary);
      font-size: 13px;

      textarea {
        display: block;
        width: 100%;
        margin: 10px 0;
        padding: 12px;
        border: 1px solid #dce5f1;
        border-radius: 6px;
        font: inherit;
        resize: vertical;
      }

      small {
        display: block;
        text-align: right;
      }
    }

    .review-result-detail {
      display: grid;
      grid-template-columns: 90px 1fr;
      gap: 14px;
      font-size: 13px;

      dt {
        color: var(--ui-muted);
      }

      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
    }

    .review-reason-full {
      max-height: 250px;
      overflow: auto;
      white-space: pre-wrap;
    }
  }
</style>
