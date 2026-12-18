<template>
  <Teleport to="body">
    <div v-if="visible" class="ay-scope">
      <div class="modal-backdrop ay-page console-v02 document-modal-backdrop">
        <section
          class="modal document-modal wide"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-permission-title"
        >
          <header class="modal-header">
            <div>
              <h2 id="doc-permission-title">{{ title }}</h2>
              <p class="console-dialog-description">{{ description }}</p>
            </div>
            <button class="icon-button" aria-label="关闭对话框" :disabled="saving" @click="close">
              <Icon class="icon" icon="ant-design:close-outlined" />
            </button>
          </header>

          <div class="modal-body">
            <div v-if="loading" class="empty">正在加载权限…</div>
            <ul v-else class="doc-access-list" aria-label="角色文件权限">
              <li v-for="row in rows" :key="row.roleId" class="doc-access-member">
                <div class="doc-access-member-info">
                  <strong>{{ row.roleName }}</strong>
                  <div>
                    <span>角色</span>
                    <span v-if="row.roleValue === 'admin'">超管</span>
                  </div>
                </div>
                <div class="doc-access-member-actions">
                  <span
                    class="doc-permission-select"
                    :class="{ 'is-inherited': inheritParent }"
                    :role="inheritParent ? 'button' : undefined"
                    :tabindex="inheritParent ? 0 : undefined"
                    :aria-label="inheritParent ? `${row.roleName} 文件权限，点击了解如何单独设置` : undefined"
                    @click="showInheritanceHint"
                    @keydown.enter="showInheritanceHint"
                    @keydown.space="showInheritanceHint"
                  >
                    <ConsoleSelect
                      :class="{ 'doc-permission-none': levelOf(row) === 'none' }"
                      :model-value="levelOf(row)"
                      :disabled="inheritParent"
                      :aria-label="`${row.roleName} 文件权限`"
                      :placeholder="levelOf(row) === 'mixed' ? '—' : undefined"
                      :options="[
                        ...(levelOf(row) === 'mixed' ? [{ label: '—', value: 'mixed', disabled: true }] : []),
                        { label: '无权限', value: 'none' },
                        { label: '仅查看', value: 'read' }, { label: '可操作', value: 'operate' },
                      ]"
                      @update:model-value="onLevelChange(row, $event)"
                    />
                  </span>
                </div>
              </li>
              <li v-if="!rows.length" class="empty">暂无角色</li>
            </ul>
          </div>

          <footer class="modal-footer">
            <button
              v-if="canToggleInherit"
              class="ay-btn doc-inherit-action"
              :disabled="saving"
              @click="inheritParent = !inheritParent"
            >
              {{ inheritParent ? '单独设置' : '使用父文件夹权限' }}
            </button>
            <button class="ay-btn" :disabled="saving" @click="close">取消</button>
            <button class="ay-btn ay-btn-primary" :disabled="saving || loading" @click="handleSave">
              {{ saving ? '保存中…' : '保存权限' }}
            </button>
          </footer>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<script lang="ts" setup>
  import ConsoleSelect from '@/components/basic/console-controls/ConsoleSelect.vue';
  import { computed, ref } from 'vue';
  import { message } from 'ant-design-vue';
  import { Api } from '@/api/';
  import { Icon } from '@/components/basic/icon';

  defineOptions({
    name: 'FilePermissionModal',
  });

  const emit = defineEmits(['changed']);
  /** 三态：on = 全部具备，off = 全部没有，mixed = 所选内容不一致（保存时保持各项原值） */
  type PermState = 'on' | 'off' | 'mixed';
  type PermLevel = 'none' | 'read' | 'operate' | 'mixed';

  type PermTarget = {
    /** 完整相对路径：文件为 a/b.txt，目录为 a/b/ */
    path: string;
    type: 'file' | 'dir';
    name: string;
  };

  type PermRow = {
    roleId: number;
    roleName: string;
    roleValue?: string;
    read: PermState;
    /** 管理 = 编辑 + 删除 + 移动 */
    manage: PermState;
    /** 每个目标上该角色的原始权限，用于 mixed 状态下保持原值 */
    origins: { canRead: boolean; canManage: boolean }[];
  };

  const visible = ref(false);
  const loading = ref(false);
  const saving = ref(false);
  const targets = ref<PermTarget[]>([]);
  const rows = ref<PermRow[]>([]);
  /** 使用父文件夹权限：保存时清空本层配置，权限回退到最近的上级配置 */
  const inheritParent = ref(false);

  function showInheritanceHint(event: Event) {
    if (!inheritParent.value) return;
    event.preventDefault();
    message.info({
      key: 'file-permission-inheritance-hint',
      content: '当前使用父文件夹权限，请先点击左下角“单独设置”后再修改。',
    });
  }

  const isBatch = computed(() => targets.value.length > 1);

  function parentPathOf(path: string) {
    const normalizedPath = path.replace(/\/+$/, '');
    const separator = normalizedPath.lastIndexOf('/');
    return separator > 0 ? normalizedPath.slice(0, separator + 1) : '';
  }

  const parentPath = computed(() => {
    const target = targets.value[0];
    return target ? parentPathOf(target.path) : '';
  });
  const parentFolderName = computed(() => parentPath.value.replace(/\/+$/, '').split('/').pop() || '');
  /** 根目录下的文件没有父文件夹，隐藏继承切换入口 */
  const canToggleInherit = computed(() => !isBatch.value && !!parentPath.value);
  const description = computed(() => {
    if (inheritParent.value && parentFolderName.value) {
      return `当前使用父文件夹“${parentFolderName.value}”权限，如需单独设置，请点击“单独设置”按钮`;
    }
    return '设置角色对所选文件或文件夹的访问权限。';
  });

  const title = computed(() =>
    isBatch.value
      ? `批量配置权限 - 已选 ${targets.value.length} 项`
      : `配置权限 - ${targets.value[0]?.name || ''}`,
  );

  /** 单个目标的权限状态直接取原值；批量时聚合成三态 */
  function aggregate(values: boolean[]): PermState {
    if (!values.length) return 'off';
    if (values.every(Boolean)) return 'on';
    if (values.every((value) => !value)) return 'off';
    return 'mixed';
  }
  /** mixed 表示用户没有改动该角色，保留各目标原值 */
  function resolve(state: PermState, original: boolean) {
    if (state === 'on') return true;
    if (state === 'off') return false;
    return original;
  }

  function levelOf(row: PermRow): PermLevel {
    if (row.read === 'mixed' || row.manage === 'mixed') return 'mixed';
    if (row.manage === 'on') return 'operate';
    if (row.read === 'on') return 'read';
    return 'none';
  }

  function onLevelChange(row: PermRow, level: string) {
    if (level === 'mixed') return;
    if (level === 'operate') {
      row.read = 'on';
      row.manage = 'on';
      return;
    }
    if (level === 'read') {
      row.read = 'on';
      row.manage = 'off';
      return;
    }
    row.read = 'off';
    row.manage = 'off';
  }

  async function load(list: PermTarget[]) {
    targets.value = list;
    rows.value = [];
    inheritParent.value = false;
    visible.value = true;
    loading.value = true;

    try {
      // 一次拿全部目标的权限：逐项请求会把 N 个请求打满限流（20 次/分钟）
      const [roleRes, groups, parentGroups] = await Promise.all([
        Api.systemRole.roleList({ page: 1, pageSize: 100 }),
        Api.netDiskPermission.netDiskPermissionBatchGet({
          targets: list.map(({ path, type }) => ({ path, type })),
        }),
        list.length === 1 && parentPathOf(list[0].path)
          ? Api.netDiskPermission.netDiskPermissionBatchGet({
              targets: [{ path: parentPathOf(list[0].path), type: 'dir' }],
            })
          : Promise.resolve([]),
      ]);

      // 后端保证返回顺序与传入顺序一致
      const permMaps = list.map((item, index) => {
        const group = groups[index];
        const items = group?.path === item.path ? group.items : [];
        return new Map<number, API.FilePermissionItem>(
          (items || []).map((perm) => [perm.roleId, perm]),
        );
      });

      const hasOwnPermissions = list.length > 1 || !!(groups[0]?.items?.length ?? 0);
      const parentPermissionMap = new Map<number, API.FilePermissionItem>(
        (parentGroups[0]?.items ?? []).map((perm) => [perm.roleId, perm]),
      );

      rows.value = (roleRes.items ?? []).map((role) => {
        const origins = permMaps.map((map) => {
          const perm = map.get(role.id);
          return {
            canRead: perm?.canRead ?? false,
            // 历史数据里只要具备任一管理动作，即视为拥有「管理」
            canManage: !!(perm?.canUpdate || perm?.canDelete || perm?.canMove),
          };
        });

        const displayedOrigin = !hasOwnPermissions && list.length === 1
          ? parentPermissionMap.get(role.id)
          : undefined;
        const canRead = displayedOrigin?.canRead ?? origins[0]?.canRead ?? false;
        const canManage = !!(displayedOrigin?.canUpdate || displayedOrigin?.canDelete || displayedOrigin?.canMove)
          || (!displayedOrigin && (origins[0]?.canManage ?? false));
        return {
          roleId: role.id,
          roleName: role.name,
          roleValue: role.value,
          read: hasOwnPermissions ? aggregate(origins.map((item) => item.canRead)) : canRead ? 'on' : 'off',
          manage: hasOwnPermissions ? aggregate(origins.map((item) => item.canManage)) : canManage ? 'on' : 'off',
          origins,
        };
      });

      // 本层没有任何配置时，等价于「已在继承父文件夹权限」
      inheritParent.value = canToggleInherit.value && !hasOwnPermissions;
    } catch {
      // 请求层已提示错误
      visible.value = false;
    } finally {
      loading.value = false;
    }
  }

  function open(path: string, type: 'file' | 'dir', name: string) {
    load([{ path, type, name }]);
  }

  function openBatch(list: PermTarget[]) {
    if (!list.length) return;
    load(list);
  }

  const handleSave = async () => {
    if (!targets.value.length) return;
    saving.value = true;
    try {
      const useParent = inheritParent.value && canToggleInherit.value;
      const payloads = targets.value.map((target, index) => ({
        path: target.path,
        type: target.type,
        // 继承父级 = 清空本层配置，由后端按「最近的上层配置」生效
        items: useParent
          ? []
          : rows.value.map((row) => {
              const origin = row.origins[index] ?? { canRead: false, canManage: false };
              const canRead = resolve(row.read, origin.canRead);
              const canManage = resolve(row.manage, origin.canManage);
              return {
                roleId: row.roleId,
                canRead,
                canUpdate: canManage,
                canDelete: canManage,
                canMove: canManage,
              };
            }),
      }));

      if (payloads.length > 1) {
        await Api.netDiskPermission.netDiskPermissionSaveBatch({ targets: payloads });
      } else {
        const [payload] = payloads;
        await Api.netDiskPermission.netDiskPermissionSave(payload);
      }
      visible.value = false;
      // 通知列表刷新按钮权限（当前用户角色可能被调整）
      emit('changed');
    } finally {
      saving.value = false;
    }
  };

  const close = () => {
    visible.value = false;
    rows.value = [];
    targets.value = [];
  };

  defineExpose({
    open,
    openBatch,
  });
</script>

<style lang="less" scoped>
  .doc-permission-select {
    display: inline-flex;

    &.is-inherited {
      cursor: pointer;

      :deep(.console-control) { pointer-events: none; }
    }
  }

  :deep(.doc-permission-none .semi-select-content-wrapper) {
    color: var(--ui-placeholder);
  }
</style>
