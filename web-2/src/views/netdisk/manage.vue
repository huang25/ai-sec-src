<template>
  <div class="doc-space">
    <section id="file-center-panel" aria-label="团队文件">
      <!-- 画布工具栏 -->
      <div class="doc-canvas-toolbar">
        <ConsoleSearch class="doc-canvas-search"
          v-model="query"
          placeholder="搜索文件或文件夹"
          aria-label="搜索文件或文件夹"
        />
        <div class="doc-canvas-actions">
          <!-- 剪贴板独立入口：不依赖列表选择，进入目标目录后始终可见 -->
          <template v-if="pasteItems.length">
            <button
              class="ay-btn"
              type="button"
              :disabled="loading || !pasteEnabled"
              :title="pasteHint"
              @click="pasteToCurrentDir"
            >
              <Icon class="icon" icon="ant-design:snippets-outlined" />
              粘贴到当前目录（{{ pasteItems.length }}）
            </button>
            <button class="ay-link" type="button" @click="clearPaste">
              取消{{ pasteMode === 'cut' ? '剪切' : '复制' }}
            </button>
          </template>
          <a-dropdown v-if="selectedRows.length && canBatchMenu" :trigger="['click']">
            <button class="ay-btn" type="button">
              批量操作（{{ selectedRows.length }}）
              <Icon class="icon" icon="ant-design:down-outlined" />
            </button>
            <template #overlay>
              <a-menu @click="onBatchCommand">
                <a-menu-item v-if="canDownload" key="download"> 批量下载 </a-menu-item>
                <a-menu-item v-if="canCopy" key="copy"> 复制所选 </a-menu-item>
                <a-menu-item v-if="canBatchMove" key="cut"> 剪切所选 </a-menu-item>
                <a-menu-item v-if="canBatchDelete" key="delete"> 删除所选 </a-menu-item>
                <a-menu-divider v-if="canPermission" />
                <a-menu-item v-if="canPermission" key="permission"> 权限设置 </a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>
          <button v-if="canMkdir" class="ay-btn" type="button" @click="openMkdir">
            <Icon class="icon" icon="ant-design:folder-add-outlined" />新建文件夹
          </button>
          <button
            v-if="canUpload"
            class="ay-btn ay-btn-primary"
            type="button"
            @click="openUpload"
          >
            <Icon class="icon" icon="ant-design:cloud-upload-outlined" />上传文件
          </button>
        </div>
      </div>

      <!-- 筛选 + 视图操作 -->
      <div class="doc-tree-toolbar">
        <div class="doc-tree-filters">
          <ConsoleSelect
            v-model="typeFilter"
            class="doc-filter-multiple"
            aria-label="文件类型筛选"
            placeholder="全部类型"
            clearable
            :empty-value="[]"
            :max-tag-count="1"
            :options="typeOptions.map((type) => ({ value: type, label: type }))"
          />
          <ConsoleSelect
            v-model="uploaderFilter"
            class="doc-filter-multiple"
            aria-label="文件上传人筛选"
            placeholder="全部上传人"
            clearable
            searchable
            :empty-value="[]"
            :max-tag-count="1"
            :options="uploaderOptions.map((name) => ({ value: name, label: name }))"
          />
          <div class="doc-upload-date-filter">
            <span>上传时间</span>
            <FrontDateRange
              model-value="custom"
              :presets="false"
              v-model:start="rangeStart"
              v-model:end="rangeEnd"
              label="文件上传"
            />
          </div>
          <button v-if="hasFilter" class="ay-link" type="button" @click="resetFilters">
            重置
          </button>
        </div>
        <div class="doc-tree-view-actions">
          <button class="ay-link" type="button" @click="refresh">刷新</button>
          <ConsoleSelect
            v-model="sortBy"
            aria-label="文件排序"
            :options="[{ label: '最近更新', value: 'putTime' }, { label: '名称排序', value: 'name' }, { label: '文件大小', value: 'size' }]"
          />
        </div>
        <nav class="doc-directory-nav" aria-label="文件夹路径">
          <div class="doc-directory-history">
            <button
              class="icon-button"
              type="button"
              aria-label="后退到上次浏览的目录"
              :disabled="loading || directoryIndex === 0"
              @click="moveDirectoryHistory(-1)"
            >
              <Icon class="icon" icon="ant-design:left-outlined" />
            </button>
            <button
              class="icon-button"
              type="button"
              aria-label="前进到下次浏览的目录"
              :disabled="loading || directoryIndex === directoryHistory.length - 1"
              @click="moveDirectoryHistory(1)"
            >
              <Icon class="icon" icon="ant-design:right-outlined" />
            </button>
          </div>
          <ol class="doc-directory-path">
            <li v-for="(name, index) in ['全部文件', ...pathList]" :key="`${index}-${name}`">
              <Icon v-if="index" class="doc-path-separator" icon="ant-design:right-outlined" aria-hidden="true" />
              <span v-if="index === pathList.length" aria-current="location">{{ name }}</span>
              <button v-else class="ay-link" type="button" :disabled="loading" @click="jumpTo(index)">
                {{ name }}
              </button>
            </li>
          </ol>
          <span v-if="isSearching" class="doc-search-hint">· 全盘搜索「{{ query }}」</span>
        </nav>
      </div>

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <!-- 文件列表 -->
      <section class="ay-panel doc-file-list-panel">
        <div class="table-scroll">
          <table v-table-actions class="ay-table doc-tree-table" aria-label="团队文件">
            <thead>
              <tr>
                <th class="check-cell doc-col-check">
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    :checked="allChecked"
                    :indeterminate="selectedRows.length > 0 && !allChecked"
                    :disabled="loading || !rows.length"
                    @change="toggleAll"
                  />
                </th>
                <th class="doc-col-name">文件名称</th>
                <th class="doc-col-size">大小</th>
                <th class="doc-col-owner">上传人</th>
                <th class="doc-col-time">更新时间</th>
                <th class="doc-col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="row in rows"
                :key="`${row.type}:${row.name}`"
                :class="{ 'doc-tree-folder': row.type === 'dir' }"
              >
                <td class="check-cell">
                  <input
                    type="checkbox"
                    :aria-label="`选择 ${row.name}`"
                    :checked="isChecked(row)"
                    @change="toggleOne(row)"
                  />
                </td>
                <td class="doc-file-open-cell">
                  <div class="doc-tree-name">
                    <FileThumbnail
                      :name="row.name"
                      :mime-type="row.mimeType"
                      :folder="row.type === 'dir'"
                      :preview-path="row.type === 'file' && permOf(row).canRead ? currentPath : undefined"
                    />
                    <div class="doc-tree-name-body">
                      <button
                        class="ay-link doc-tree-primary doc-file-open"
                        type="button"
                        :aria-label="`${row.type === 'dir' ? '进入文件夹' : '预览文件'} ${row.name}`"
                        @click="openRow(row)"
                      >
                        {{ row.name }}
                      </button>
                    </div>
                  </div>
                </td>
                <td>{{ row.type === 'dir' ? '—' : formatSize(row.fsize) }}</td>
                <td>{{ row.uploader || '—' }}</td>
                <td class="doc-tree-time">{{ formatTime(row.putTime) }}</td>
                <td>
                  <div class="doc-row-actions doc-tree-row-actions">
                    <button
                      v-if="row.type === 'file' && canPreview"
                      class="ay-link"
                      type="button"
                      @click="openPreview(row)"
                    >
                      预览
                    </button>
                    <button
                      v-if="canPermission"
                      class="ay-link"
                      type="button"
                      @click="openPermission(row)"
                    >
                      权限设置
                    </button>
                    <a-dropdown
                      v-if="canRowMenu(row)"
                      :trigger="['click']"
                      placement="bottomRight"
                    >
                      <button class="ay-link" type="button" aria-label="更多操作">
                        <Icon class="icon" icon="ant-design:more-outlined" />
                      </button>
                      <template #overlay>
                        <a-menu @click="onRowCommand($event, row)">
                          <a-menu-item
                            v-if="row.type === 'dir' && canMkdir"
                            key="mkdir"
                          >
                            新建子文件夹
                          </a-menu-item>
                          <a-menu-item
                            v-if="row.type === 'dir' && canUpload"
                            key="upload"
                          >
                            上传到此文件夹
                          </a-menu-item>
                          <a-menu-item v-if="canDownload" key="download"> 下载 </a-menu-item>
                          <a-menu-item v-if="canEditRow(row)" key="edit"> 编辑 </a-menu-item>
                          <a-menu-item v-if="permOf(row).canDelete" key="delete" danger>
                            删除
                          </a-menu-item>
                        </a-menu>
                      </template>
                    </a-dropdown>
                  </div>
                </td>
              </tr>
              <tr v-if="!rows.length && !loading">
                <td colspan="6" class="empty">
                  <Icon class="icon" icon="ant-design:folder-open-outlined" />
                  <p>{{ loading ? '加载中…' : '暂无可访问的文件或文件夹' }}</p>
                  <button v-if="hasFilter" class="ay-link" type="button" @click="resetFilters">
                    清除筛选
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="marker" class="table-footer doc-tree-footer">
          <button
            class="ay-link"
            type="button"
            :disabled="loading"
            @click="loadMore"
          >
            {{ loading ? '加载中…' : '加载更多' }}
          </button>
        </div>
      </section>

      <div v-show="false" class="doc-library-footer">
        <span>
          <Icon class="icon" icon="ant-design:safety-certificate-outlined" />
          查看与操作分别授权。文件夹可向下继承，子项也可单独设置。
        </span>
        <button class="ay-link" type="button" @click="openPolicy">
          上传与预览范围<Icon class="icon" icon="ant-design:question-circle-outlined" />
        </button>
      </div>
    </section>

    <FileUploadModal ref="uploadModalRef" @changed="refresh" />
    <FilePreviewModal ref="previewModalRef" @permission="openPreviewPermission" />
    <FileEditModal ref="editModalRef" @changed="refresh" />
    <FileMkdirModal ref="mkdirModalRef" @changed="refresh" />
    <FilePermissionModal ref="permissionModalRef" @changed="refreshPerms" />
    <UploadPolicyModal ref="policyModalRef" />
  </div>
</template>

<script lang="ts" setup>
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import ConsoleSearch from '@/components/basic/console-controls/ConsoleSearch.vue';
  import { computed, onMounted, ref, watch } from 'vue';
  import { message, Modal } from 'ant-design-vue';
  import { isEmpty } from 'lodash-es';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';
  import FrontDateRange from '@/components/basic/front-date-range/index.vue';
  import { hasPermission } from '@/permission';
  import { useUserStore } from '@/store/modules/user';
  import { formatSizeUnits } from '@/utils';
  import { formatToDateTime } from '@/utils/dateUtil';
  import { saveRemoteFile } from '@/utils/downloadFile';
  import { baseApiUrl } from '@/utils/request';
  import FileUploadModal from './components/file-upload-modal.vue';
  import FilePreviewModal from './components/file-preview-modal.vue';
  import FileEditModal from './components/file-edit-modal.vue';
  import FileMkdirModal from './components/file-mkdir-modal.vue';
  import FilePermissionModal from './components/file-permission-modal.vue';
  import UploadPolicyModal from './components/upload-policy-modal.vue';
  import FileThumbnail from './components/file-thumbnail.vue';

  /**
   * 团队文件
   *
   * UI（类名 / 结构）取自 `front/src/views/FileCenterView.vue` 的 team-space 部分；
   * 数据与操作复用 web-2 的 netdisk 接口。
   *
   * 与原型的关键差异：front 是本地全量数据构建的**树形**视图；
   * web-2 接口是 `path + marker` 的**逐层进入 + 游标分页**模型，无法一次拿到整棵树，
   * 因此改为「面包屑进入目录 + 当前层列表 + 加载更多」，其余交互保持一致。
   */
  defineOptions({
    name: 'NetDiskManage',
  });

  type FileRow = API.SFileInfo;

  const userStore = useUserStore();

  const uploadModalRef = ref<InstanceType<typeof FileUploadModal>>();
  const previewModalRef = ref<InstanceType<typeof FilePreviewModal>>();
  const editModalRef = ref<InstanceType<typeof FileEditModal>>();
  const mkdirModalRef = ref<InstanceType<typeof FileMkdirModal>>();
  const permissionModalRef = ref<InstanceType<typeof FilePermissionModal>>();
  const policyModalRef = ref<InstanceType<typeof UploadPolicyModal>>();

  const rawRows = ref<FileRow[]>([]);
  const directoryHistory = ref<string[][]>([[]]);
  const directoryIndex = ref(0);
  const pathList = computed(() => directoryHistory.value[directoryIndex.value]);
  const marker = ref('');
  const loading = ref(false);
  const error = ref('');

  const query = ref('');
  const typeFilter = ref<string[]>([]);
  /** 上传人筛选（多选）：选项来自当前已加载列表中的 uploader 去重 */
  const uploaderFilter = ref<string[]>([]);
  const rangeStart = ref('');
  const rangeEnd = ref('');
  /** 默认按「最近更新」排序：目录取其内文件（含子目录）的最近更新时间 */
  const sortBy = ref<'name' | 'putTime' | 'size'>('putTime');

  const selectedKeys = ref<string[]>([]);
  /** 剪贴板：批量复制 / 剪切后暂存，粘贴到目标目录 */
  const pasteItems = ref<API.FileOpItem[]>([]);
  const pasteOriginPath = ref('');
  const pasteMode = ref<'copy' | 'cut' | ''>('');

  /** 文件级 ACL（来自「权限设置」弹窗）：按钮显隐以此为准 */
  type PermActions = {
    canRead: boolean;
    canUpdate: boolean;
    canDelete: boolean;
    canMove: boolean;
  };
  /** 未加载到权限时按「无权限」处理，与后端默认拒绝保持一致 */
  const DEFAULT_PERM: PermActions = {
    canRead: false,
    canUpdate: false,
    canDelete: false,
    canMove: false,
  };
  /** path → 当前用户的有效权限 */
  const effectivePerms = ref<Record<string, PermActions>>({});

  /** 「权限设置」入口：必须同时具备查看与保存权限，普通角色只有查看时不再显示 */
  const canPermission = computed(
    () => hasPermission('netdisk:permission:list') && hasPermission('netdisk:permission:update'),
  );

  /** 行对应的有效权限（未加载到时按「只读」处理） */
  const permOf = (row: FileRow): PermActions =>
    effectivePerms.value[permissionPathOf(row)] ?? DEFAULT_PERM;

  /** 当前目录的有效权限（决定新建文件夹等操作是否可用） */
  const currentPerm = computed<PermActions>(
    () => effectivePerms.value[currentPath.value] ?? DEFAULT_PERM,
  );

  /** 编辑 = 重命名（canMove）或内容修改（canUpdate） */
  const canEditRow = (row: FileRow) => {
    const perm = permOf(row);
    return perm.canMove || perm.canUpdate;
  };

  /** 批量移动：目标目录可编辑 + 所选全部可移动 */
  const canBatchMove = computed(
    () =>
      currentPerm.value.canUpdate
      && selectedRows.value.length > 0
      && selectedRows.value.every((row) => permOf(row).canMove),
  );

  /** 批量删除：所选全部可删除 */
  const canBatchDelete = computed(
    () => selectedRows.value.length > 0 && selectedRows.value.every((row) => permOf(row).canDelete),
  );

  /** 与后端 RbacGuard 一致：管理员可创建目录；其他角色使用独立按钮权限。 */
  const canMkdir = computed(
    () => userStore.userInfo?.roles?.some((role) => role.value === 'admin')
      || hasPermission('netdisk:manage:mkdir'),
  );
  /** 其他入口仍按各自角色权限控制。 */
  const canUpload = computed(() => hasPermission('netdisk:manage:token'));
  const canCopy = computed(() => hasPermission('netdisk:manage:copy'));
  const canDownload = computed(() => hasPermission('netdisk:manage:download'));
  const canPreview = computed(
    () => hasPermission('netdisk:manage:read') || hasPermission('netdisk:manage:download'),
  );

  /** 行内「更多」：按行判断，没有任何可用项时连三点图标一起隐藏 */
  const canRowMenu = (row: FileRow) =>
    canDownload.value
    || canEditRow(row)
    || permOf(row).canDelete
    || (row.type === 'dir' && (canMkdir.value || canUpload.value));

  /** 批量下拉：没有任何可用项时整个入口隐藏 */
  const canBatchMenu = computed(
    () =>
      canDownload.value
      || canCopy.value
      || canBatchMove.value
      || canBatchDelete.value
      || canPermission.value,
  );

  /** 拉取当前目录与当前页文件的有效权限（一次请求，避免逐行查询） */
  async function loadEffectivePerms(list: FileRow[], dirPath: string, reset = false) {
    const paths = [...new Set([dirPath, ...list.map((row) => permissionPathOf(row))])];
    if (!paths.length) return;
    try {
      const data = await Api.netDiskPermission.netDiskPermissionEffective({ paths });
      if (dirPath !== currentPath.value) return;
      const map: Record<string, PermActions> = reset ? {} : { ...effectivePerms.value };
      for (const item of data) {
        map[item.path] = {
          canRead: item.canRead,
          canUpdate: item.canUpdate,
          canDelete: item.canDelete,
          canMove: item.canMove,
        };
      }
      effectivePerms.value = map;
    } catch {
      // 读取失败时保持默认（只读），避免误显示无权限按钮
    }
  }


  const isSearching = computed(() => !isEmpty(query.value.trim()));

  /** 当前路径，保持 web-2 的 `a/b/` 形式 */
  const currentPath = computed(() =>
    pathList.value.length ? `${pathList.value.join('/')}/` : '',
  );

  /** 目标文件夹选项：团队根目录 + 当前路径链路（逐层模型下只有这些目录可知可写） */
  const folderOptions = computed(() => {
    const options = [{ label: '团队根目录（默认）', value: '' }];
    let prefix = '';
    const last = pathList.value.length - 1;
    pathList.value.forEach((name, index) => {
      prefix += `${name}/`;
      options.push({
        label: index === last ? `${prefix}（当前目录）` : prefix,
        value: prefix,
      });
    });
    return options;
  });

  /** 剪贴板来源目录（用于按钮提示） */
  const pasteOriginText = computed(() => pasteOriginPath.value || '团队根目录');

  /** 粘贴是否可用：不可用时给出原因，避免请求后才报「无需操作」 */
  const pasteState = computed(() => {
    if (!pasteItems.value.length) return { enabled: false, hint: '' };
    if (isSearching.value)
      return { enabled: false, hint: '搜索状态下请先进入目标文件夹，再粘贴' };
    if (!currentPerm.value.canUpdate)
      return { enabled: false, hint: '当前目录没有编辑权限，无法粘贴' };
    if (pasteMode.value === 'cut') {
      if (pasteOriginPath.value === currentPath.value) {
        return { enabled: false, hint: `当前目录已是来源目录（${pasteOriginText.value}），无需粘贴` };
      }
      // 后端会静默跳过「文件夹移动到自身内部」，这里提前拦下
      const nested = pasteItems.value.find(
        (item) =>
          item.type === 'dir'
          && currentPath.value.startsWith(`${pasteOriginPath.value}${item.name}/`),
      );
      if (nested) return { enabled: false, hint: `不能把文件夹「${nested.name}」移动到它自身内部` };
    }
    return { enabled: true, hint: `来源目录：${pasteOriginText.value}` };
  });
  const pasteEnabled = computed(() => pasteState.value.enabled);
  const pasteHint = computed(() => pasteState.value.hint);

  const keyOf = (row: FileRow) => `${row.type}:${row.name}`;
  const selectedRows = computed(() =>
    rows.value.filter((row) => selectedKeys.value.includes(keyOf(row))),
  );
  const allChecked = computed(
    () => rows.value.length > 0 && selectedKeys.value.length === rows.value.length,
  );

  const typeOptions = computed(() => {
    const set = new Set<string>();
    for (const row of rawRows.value) {
      if (row.type === 'dir') continue;
      const type = extensionOf(row.name);
      if (type) set.add(type.toUpperCase());
    }
    return [...set].sort();
  });

  /** 上传人选项：从当前已加载的列表里遍历去重 */
  const uploaderOptions = computed(() => {
    const set = new Set<string>();
    for (const row of rawRows.value) {
      const name = (row.uploader || '').trim();
      if (name) set.add(name);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  });

  const hasFilter = computed(
    () =>
      !!query.value
      || typeFilter.value.length > 0
      || uploaderFilter.value.length > 0
      || !!rangeStart.value
      || !!rangeEnd.value,
  );

  /** 类型 / 上传人 / 时间 / 排序在前端完成：接口只支持 path + key + marker */
  const filtered = computed(() => {
    const start = rangeStart.value;
    const end = rangeEnd.value;
    return rawRows.value.filter((row) => {
      if (typeFilter.value.length > 0) {
        if (row.type === 'dir') return false;
        if (!typeFilter.value.includes(extensionOf(row.name).toUpperCase())) return false;
      }
      if (uploaderFilter.value.length > 0 && !uploaderFilter.value.includes(row.uploader || ''))
        return false;
      if (start || end) {
        // 「上传时间」筛选只针对文件；文件夹不参与时间范围筛选
        if (row.type === 'dir') return false;
        const day = (row.putTime || '').slice(0, 10);
        if (!day) return false;
        if (start && day < start) return false;
        if (end && day > end) return false;
      }
      return true;
    });
  });

  /** 页面展示用：过滤 + 排序后的当前层列表（文件夹始终排在文件前面，分别排序） */
  const rows = computed(() => {
    const list = [...filtered.value];
    list.sort((a, b) => {
      // 文件夹始终排在文件前面
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      // 文件夹 / 文件分别按所选方式排序
      if (sortBy.value === 'size') {
        const diff = Number(b.fsize || 0) - Number(a.fsize || 0);
        if (diff) return diff;
      }
      else if (sortBy.value === 'putTime') {
        const diff = (b.putTime || '').localeCompare(a.putTime || '');
        if (diff) return diff;
      }
      // 更新时间 / 大小相同时按名称升序
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    return list;
  });

  function extensionOf(name: string) {
    const index = name.lastIndexOf('.');
    return index > 0 ? name.slice(index + 1) : '';
  }

  function formatSize(size?: string) {
    return size ? formatSizeUnits(size) : '—';
  }

  function formatTime(time?: string) {
    return time ? formatToDateTime(time) : '—';
  }

  /* -------------------- 数据加载 -------------------- */

  async function fetchPage(reset: boolean) {
    if (loading.value) return;
    loading.value = true;
    error.value = '';
    try {
      const data = await Api.netDiskManage.netDiskManageList({
        path: currentPath.value,
        key: query.value.trim(),
        marker: reset ? '' : marker.value,
      });
      const list = data.list || [];
      rawRows.value = reset ? list : [...rawRows.value, ...list];
      marker.value = data.marker || '';
      if (reset) selectedKeys.value = [];
      // 按「权限设置」里给角色配置的可操作刷新按钮显隐
      loadEffectivePerms(list, currentPath.value, reset);
    } catch (e: any) {
      error.value = e?.message || '文件列表加载失败';
      if (reset) rawRows.value = [];
    } finally {
      loading.value = false;
    }
  }

  function refresh() {
    marker.value = '';
    fetchPage(true);
  }

  /** 权限弹窗保存后刷新按钮显隐 */
  function refreshPerms() {
    loadEffectivePerms(rawRows.value, currentPath.value, true);
  }

  function loadMore() {
    fetchPage(false);
  }

  /* -------------------- 路径与选择 -------------------- */

  function navigateTo(path: string[]) {
    directoryHistory.value = [...directoryHistory.value.slice(0, directoryIndex.value + 1), path];
    directoryIndex.value++;
  }

  function moveDirectoryHistory(offset: -1 | 1) {
    const next = directoryIndex.value + offset;
    if (!loading.value && next >= 0 && next < directoryHistory.value.length) directoryIndex.value = next;
  }

  function jumpTo(depth: number) {
    if (!loading.value) navigateTo(pathList.value.slice(0, depth));
  }

  function enterDir(row: FileRow) {
    if (loading.value) return;
    if (isSearching.value) {
      const belong = row.belongTo ? row.belongTo.split('/') : [];
      query.value = '';
      navigateTo([...belong, row.name]);
    } else {
      navigateTo([...pathList.value, row.name]);
    }
  }

  function openRow(row: FileRow) {
    if (row.type === 'dir') {
      enterDir(row);
    } else {
      openPreview(row);
    }
  }

  /** 列表项所在目录（搜索模式下用 belongTo） */
  function dirOf(row: FileRow) {
    return isSearching.value ? row.belongTo || '' : currentPath.value;
  }

  /**
   * 所选项目的共同来源目录。
   * 批量复制/剪切接口只接受一个 originPath，搜索结果跨目录选择时无法表达，返回 null。
   */
  function commonOriginOf(list: FileRow[]): string | null {
    if (!isSearching.value) return currentPath.value;
    const origins = new Set(list.map((row) => row.belongTo || ''));
    return origins.size === 1 ? [...origins][0] : null;
  }

  function openPreview(row: FileRow) {
    previewModalRef.value?.open(row, dirOf(row));
  }

  function openPolicy() {
    policyModalRef.value?.open();
  }

  function isChecked(row: FileRow) {
    return selectedKeys.value.includes(keyOf(row));
  }

  function toggleOne(row: FileRow) {
    const key = keyOf(row);
    selectedKeys.value = isChecked(row)
      ? selectedKeys.value.filter((item) => item !== key)
      : [...selectedKeys.value, key];
  }

  function toggleAll(event: Event) {
    const checked = (event.target as HTMLInputElement).checked;
    selectedKeys.value = checked ? rows.value.map(keyOf) : [];
  }

  /* -------------------- 操作 -------------------- */

  function openUpload() {
    // 默认回填当前所在目录，未进入子目录时即团队根目录
    uploadModalRef.value?.open(folderOptions.value, currentPath.value || undefined);
  }

  function openMkdir() {
    mkdirModalRef.value?.open(currentPath.value, folderOptions.value);
  }

  /** 在某文件夹下新建子文件夹：权限与工具栏「新建文件夹」一致 */
  function openSubMkdir(row: FileRow) {
    const parent = isSearching.value ? (row.belongTo ? `${row.belongTo}/` : '') : currentPath.value;
    const dirPath = `${parent}${row.name}/`;
    const folders = folderOptions.value.some((item) => item.value === dirPath)
      ? folderOptions.value
      : [...folderOptions.value, { label: dirPath, value: dirPath }];
    mkdirModalRef.value?.open(dirPath, folders);
  }

  /** 上传到某个文件夹：权限与工具栏「上传文件」一致 */
  function openUploadTo(row: FileRow) {
    const parent = isSearching.value ? (row.belongTo ? `${row.belongTo}/` : '') : currentPath.value;
    uploadModalRef.value?.open(folderOptions.value, `${parent}${row.name}/`);
  }

  /** 编辑：重命名 +（1MB 内文本）内容在线编辑 */
  function openEdit(row: FileRow) {
    editModalRef.value?.open(row, dirOf(row));
  }

  /** 权限记录以完整相对路径为准：文件 a/b.txt，目录 a/b/ */
  function permissionPathOf(row: FileRow) {
    const dir = isSearching.value ? (row.belongTo ? `${row.belongTo}/` : '') : currentPath.value;
    return row.type === 'dir' ? `${dir}${row.name}/` : `${dir}${row.name}`;
  }

  function openPermission(row: FileRow) {
    permissionModalRef.value?.open(permissionPathOf(row), row.type, row.name);
  }

  /** 预览弹窗内点击「权限设置」 */
  function openPreviewPermission(payload: { name: string; type: 'file' | 'dir'; path: string }) {
    const path =
      payload.type === 'dir' ? `${payload.path}${payload.name}/` : `${payload.path}${payload.name}`;
    permissionModalRef.value?.open(path, payload.type, payload.name);
  }

  function openBatchPermission() {
    permissionModalRef.value?.openBatch(
      selectedRows.value.map((row) => ({
        path: permissionPathOf(row),
        type: row.type,
        name: row.name,
      })),
    );
  }

  function download(row: FileRow) {
    Api.netDiskManage.netDiskManageDownload({
      path: dirOf(row),
      name: row.name,
    }).then((url) => saveRemoteFile(url, row.name));
  }

  /* -------------------- 下载（文件 / 文件夹 / 批量） -------------------- */

  /**
   * 多个文件打包为一个 ZIP 后下载。
   * 浏览器会静默拦截同一操作里的第二次及后续自动下载，因此不再逐个点击 a 标签，
   * 改为后端流式返回一个压缩包，前端只触发一次下载。
   */
  async function downloadZip(files: { path: string; name: string }[]) {
    if (!files.length) return;
    const closeLoading = message.loading('正在打包下载…', 0);
    try {
      // VITE_BASE_API_URL 开发环境是 '/'，业务接口统一以 /api 开头（与 request 封装里的路径保持一致）
      const response = await fetch(`${baseApiUrl.replace(/\/$/, '')}/api/netdisk/manage/download-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userStore.token}`,
        },
        body: JSON.stringify({ items: files }),
      });
      if (!response.ok) {
        let detail = '';
        try {
          const data = await response.json();
          detail = data?.message || data?.error || '';
        } catch {
          // 非 JSON 错误响应，使用状态码提示
        }
        throw new Error(detail || `打包下载失败（HTTP ${response.status}）`);
      }

      const blob = await response.blob();
      const disposition = response.headers.get('content-disposition') || '';
      const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
      const fileName = encodedName
        ? decodeURIComponent(encodedName)
        : `团队文件_${new Date().toISOString().slice(0, 10)}.zip`;
      const objectUrl = URL.createObjectURL(blob);
      saveRemoteFile(objectUrl, fileName);
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);

      const failed = Number(response.headers.get('x-download-failed') || 0);
      if (failed) message.warning(`已打包 ${files.length - failed} 个文件，${failed} 个因无权限或不存在未加入压缩包`);
      else message.success(`已打包下载 ${files.length} 个文件`);
    } catch (error: any) {
      message.error(error?.message || '打包下载失败，请稍后重试');
    } finally {
      closeLoading();
    }
  }

  /** 后端下载接口不支持文件夹打包：按 path + marker 逐层枚举出文件夹内全部文件（广度优先） */
  async function collectFolderFiles(rootPath: string, maxFiles: number) {
    const files: { path: string; name: string }[] = [];
    const queue: string[] = [rootPath];
    const visited = new Set<string>();
    let truncated = false;
    while (queue.length > 0 && files.length < maxFiles) {
      const path = queue.shift() as string;
      if (visited.has(path)) continue;
      visited.add(path);
      let marker = '';
      do {
        const data = await Api.netDiskManage.netDiskManageList({ path, marker });
        for (const item of data.list || []) {
          if (item.type === 'dir') {
            queue.push(`${path}${item.name}/`);
            continue;
          }
          if (files.length >= maxFiles) {
            truncated = true;
            break;
          }
          files.push({ path, name: item.name });
        }
        marker = truncated ? '' : data.marker || '';
      } while (marker && files.length < maxFiles);
    }
    if (queue.length > 0) truncated = true;
    return { files, truncated };
  }

  /** 文件夹下载：递归收集其中的文件后逐个下载 */
  async function downloadFolder(row: FileRow) {
    const closeLoading = message.loading(`正在收集「${row.name}」中的文件…`, 0);
    try {
      const { files, truncated } = await collectFolderFiles(`${dirOf(row)}${row.name}/`, 200);
      if (!files.length) {
        message.warning('该文件夹中没有可下载的文件');
        return;
      }
      if (truncated) message.info(`文件夹内容较多，仅下载前 ${files.length} 个文件`);
      await downloadZip(files);
    } finally {
      closeLoading();
    }
  }

  /** 批量下载：所选文件直接下载，文件夹递归收集后逐个下载 */
  async function batchDownload(list: FileRow[]) {
    if (!list.length) return;
    const closeLoading = message.loading('正在准备下载…', 0);
    try {
      const files: { path: string; name: string }[] = [];
      let truncated = false;
      for (const row of list) {
        if (files.length >= 500) {
          truncated = true;
          break;
        }
        if (row.type === 'file') {
          files.push({ path: dirOf(row), name: row.name });
          continue;
        }
        const nested = await collectFolderFiles(`${dirOf(row)}${row.name}/`, 500 - files.length);
        files.push(...nested.files);
        truncated = truncated || nested.truncated;
      }
      if (!files.length) {
        message.warning('所选内容中没有可下载的文件');
        return;
      }
      if (truncated) message.info(`内容较多，本次仅下载前 ${files.length} 个文件`);
      await downloadZip(files);
    } finally {
      closeLoading();
    }
  }

  function remove(files: API.FileOpItem[]) {
    Modal.confirm({
      maskClosable: false,
      title: `确认删除所选 ${files.length} 项？`,
      content: '删除后不可恢复。',
      okType: 'danger',
      onOk: async () => {
        await Api.netDiskManage.netDiskManageDelete(
          { path: currentPath.value, files },
          { showSuccessMsg: false },
        );
        message.success('已删除');
        refresh();
      },
    });
  }

  function onRowCommand(info: any, row: FileRow) {
    if (info.key === 'mkdir') openSubMkdir(row);
    else if (info.key === 'upload') openUploadTo(row);
    else if (info.key === 'download') {
      if (row.type === 'dir') downloadFolder(row);
      else download(row);
    }
    else if (info.key === 'edit') openEdit(row);
    else if (info.key === 'delete') remove([{ type: row.type, name: row.name }]);
  }

  async function onBatchCommand(info: any) {
    const files = selectedRows.value.map((row) => ({ type: row.type, name: row.name }));
    if (info.key === 'download') {
      await batchDownload(selectedRows.value);
      return;
    }
    if (info.key === 'copy' || info.key === 'cut') {
      const origin = commonOriginOf(selectedRows.value);
      if (origin === null) {
        message.warning('搜索模式下请选择同一文件夹内的文件再复制或剪切');
        return;
      }
      pasteItems.value = files;
      pasteOriginPath.value = origin;
      pasteMode.value = info.key;
      // 清空选择：粘贴改由工具栏剪贴板按钮承载，不再依赖列表勾选
      selectedKeys.value = [];
      message.success(
        `已${info.key === 'copy' ? '复制' : '剪切'} ${files.length} 项，进入目标文件夹后点击「粘贴到当前目录」`,
      );
      return;
    }
    if (info.key === 'delete') {
      remove(files);
      return;
    }
    if (info.key === 'permission') {
      openBatchPermission();
    }
  }

  /** 清空剪贴板 */
  function clearPaste() {
    pasteItems.value = [];
    pasteOriginPath.value = '';
    pasteMode.value = '';
  }

  /** 粘贴到当前目录：先做本地校验，避免发出必然失败的请求 */
  async function pasteToCurrentDir() {
    if (!pasteItems.value.length) return;
    if (!pasteEnabled.value) {
      message.warning(pasteHint.value || '当前目录无法粘贴');
      return;
    }

    const isCut = pasteMode.value === 'cut';
    const count = pasteItems.value.length;
    const payload = {
      files: pasteItems.value,
      originPath: pasteOriginPath.value,
      toPath: currentPath.value,
    };
    try {
      if (isCut) await Api.netDiskManage.netDiskManageCut(payload);
      else await Api.netDiskManage.netDiskManageCopy(payload);
      message.success(isCut ? `已移动 ${count} 项到当前目录` : `已复制 ${count} 项到当前目录`);
      clearPaste();
      refresh();
    } catch {
      // 请求层已提示错误
    }
  }

  function resetFilters() {
    query.value = '';
    typeFilter.value = [];
    uploaderFilter.value = [];
    rangeStart.value = '';
    rangeEnd.value = '';
  }


  /* -------------------- 联动 -------------------- */

  let queryTimer: ReturnType<typeof setTimeout> | undefined;

  watch(query, () => {
    clearTimeout(queryTimer);
    queryTimer = setTimeout(() => refresh(), 300);
  });

  watch(pathList, () => refresh());

  /** 切换目录/搜索后，剔除已不在候选列表中的筛选项 */
  watch(uploaderOptions, (options) => {
    if (!uploaderFilter.value.length) return;
    const next = uploaderFilter.value.filter((name) => options.includes(name));
    if (next.length !== uploaderFilter.value.length) uploaderFilter.value = next;
  });

  watch(typeOptions, (options) => {
    if (!typeFilter.value.length) return;
    const next = typeFilter.value.filter((type) => options.includes(type));
    if (next.length !== typeFilter.value.length) typeFilter.value = next;
  });

  onMounted(refresh);
</script>

<style lang="less">
  // 保留原生按钮的键盘交互，将点击区域延伸到整个文件名称单元格。
  .ay-scope .console-v02 .doc-tree-table {
    .doc-file-open-cell { position: relative; }
    .doc-file-open { position: static; text-decoration: none; }
    .doc-file-open:hover { text-decoration: none; }
    .doc-file-open::after {
      position: absolute;
      inset: 0;
      content: '';
      cursor: pointer;
    }
    .doc-file-open:focus-visible { outline: none; }
    .doc-file-open:focus-visible::after {
      outline: 2px solid var(--ui-accent);
      outline-offset: -2px;
    }
  }

  /**
   * 列宽修正
   *
   * front 的 `.doc-tree-table` 是按 5 列写死的：
   *   th:first-child → width:auto（名称列）
   *   th:nth-child(2/3/4) → 84 / 72 / 130px
   *   th:last-child → 175px（操作列）
   *
   * 本项目多了一列复选框，`nth-child` 全部错位：复选框吃掉了 auto，
   * 名称列被压成 84px。这里用「类 + 更高优先级」重排 6 列，不改动 front 的原始 CSS 副本。
   */
  .ay-scope .console-v02 .doc-tree-table {
    min-width: 940px;

    th.doc-col-check {
      width: 44px;
    }

    :is(th, td).check-cell {
      padding-inline: 0;
      vertical-align: middle;

    }

    th.doc-col-name {
      width: auto;
    }

    th.doc-col-size {
      width: 100px;
    }

    th.doc-col-owner {
      width: 120px;
    }

    th.doc-col-time {
      width: 170px;
    }

    th.doc-col-actions {
      width: 200px;
    }
  }

  .ay-scope .console-v02 .doc-tree-footer {
    justify-content: flex-end;
  }

  /* 多选筛选：与原型 doc-filter-multiple 对齐 */
  .ay-scope .console-v02 .doc-tree-filters .doc-filter-multiple {
    min-width: 150px;
    max-width: 220px;
  }

  .doc-directory-nav {
    display: flex;
    flex: 0 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    min-width: 0;
    color: var(--ui-secondary);
    font-size: 13px;

    .doc-directory-history {
      display: flex;
      gap: 4px;

      .icon-button { width: 28px; height: 28px; }
      .icon { width: 14px; height: 14px; }
      .icon-button:disabled { color: var(--ui-muted); background: transparent; cursor: default; }
    }

    .doc-directory-path {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 8px;
      min-width: 0;
      margin: 0;
      padding: 0;
      list-style: none;

      li { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
      li > :is(button, span) { min-width: 0; overflow-wrap: anywhere; text-align: left; }
    }

    .doc-path-separator { flex: 0 0 12px; width: 12px; height: 12px; color: var(--ui-muted); }
    .doc-search-hint { min-width: 0; overflow-wrap: anywhere; color: var(--ui-muted); }
  }
</style>
