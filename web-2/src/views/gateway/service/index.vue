<template>
  <section class="ay-panel resource-panel">
    <div class="ay-panel-inner">
      <!-- 与 front 的「模型服务」一致：一个页面，tab 切换；管理员多一个「模型管理」 -->
      <div class="tabs ay-tabs" role="tablist" aria-label="模型资源">
        <button
          v-for="item in tabs"
          :key="item.id"
          role="tab"
          type="button"
          :aria-selected="active === item.id"
          :tabindex="active === item.id ? 0 : -1"
          :class="{ active: active === item.id }"
          @click="switchTab(item.id)"
        >
          {{ item.label }}<span>{{ item.count }}</span>
        </button>
      </div>

      <ChannelPanel
        v-if="active === 'channels'"
        @update:total="channelTotal = $event"
      />
      <ManagePanel v-else-if="active === 'manage'" @update:total="manageTotal = $event" />
      <ModelPanel v-else-if="active === 'models'" @update:total="mineTotal = $event" />
      <p v-else class="empty" role="status">暂无模型服务访问权限，请联系管理员授权。</p>

    </div>
  </section>
</template>

<script lang="ts" setup>
  import { computed, onMounted, ref, watch } from 'vue';
  import Api from '@/api/';
  import { useGatewayPermissions } from '@/hooks/useGatewayPermissions';
  import ChannelPanel from './channel-panel.vue';
  import ManagePanel from './manage-panel.vue';
  import ModelPanel from './model-panel.vue';

  /**
   * 模型服务（合并页，front 设计三视角）
   *
   * front 的「模型服务」是一个页面按 tab 切换，且区分管理员 / 普通用户：
   * - 管理员：渠道管理（上游连接）/ 模型管理（全量目录 + 计价）/ 我的模型（可用模型）
   * - 普通用户：仅我的模型（有效授权 ∩ 模型启用 ∩ 账户已初始化，数据源 /models/mine）
   * web-2 原有的 channel / model 两个菜单页作为薄壳复用本组件。
   */
  defineOptions({
    name: 'GwService',
  });

  const props = withDefaults(
    defineProps<{
      initialTab?: 'channels' | 'manage' | 'models';
    }>(),
    {
      initialTab: undefined,
    },
  );

  type TabId = 'channels' | 'manage' | 'models';

  const { can } = useGatewayPermissions();
  const canViewChannel = computed(() => can('gw:channel:view'));
  const canViewModel = computed(() => can('gw:model:view'));
  const canViewMine = computed(() => can('gw:model:mine'));
  const canAccessTab = (id: TabId | null) => id === 'channels' ? canViewChannel.value : id === 'manage' ? canViewModel.value : id === 'models' && canViewMine.value;
  const preferredTab = (): TabId | null => canViewChannel.value ? 'channels' : canViewModel.value ? 'manage' : canViewMine.value ? 'models' : null;
  const active = ref<TabId | null>(props.initialTab && canAccessTab(props.initialTab) ? props.initialTab : preferredTab());
  watch([canViewChannel, canViewModel, canViewMine], () => {
    if (!canAccessTab(active.value)) active.value = preferredTab();
  }, { flush: 'sync' });

  const channelTotal = ref(0);
  const manageTotal = ref(0);
  const mineTotal = ref(0);

  const tabs = computed(() => {
    const list: { id: TabId; label: string; count: number }[] = [];
    if (canViewChannel.value) {
      list.push({ id: 'channels', label: '渠道管理', count: channelTotal.value });
    }
    if (canViewModel.value) {
      list.push({ id: 'manage', label: '模型管理', count: manageTotal.value });
    }
    if (canViewMine.value) list.push({ id: 'models', label: '我的模型', count: mineTotal.value });
    return list;
  });

  function switchTab(id: TabId) {
    if (canAccessTab(id)) active.value = id;
  }

  /**
   * 预取各 tab 的数量：面板是 v-if 渲染的，未打开的 tab 不会挂载，
   * 数量角标会一直显示 0；这里在页面初始化时按权限各拉一次（只要 total，pageSize=1）。
   * 当前激活的 tab 由面板自身 load() 后 emit，无需重复请求。
   */
  async function preloadCounts() {
    const jobs: Promise<void>[] = [];

    if (canViewChannel.value && active.value !== 'channels') {
      jobs.push(
        Api.gateway
          .channelList({ page: 1, pageSize: 1 })
          .then((res) => {
            channelTotal.value = res.total ?? 0;
          })
          .catch(() => {}),
      );
    }
    if (canViewModel.value && active.value !== 'manage') {
      jobs.push(
        Api.gateway
          .modelList({ page: 1, pageSize: 1 })
          .then((res) => {
            manageTotal.value = res.total ?? 0;
          })
          .catch(() => {}),
      );
    }
    if (canViewMine.value && active.value !== 'models') {
      jobs.push(
        Api.gateway
          .modelMine({ page: 1, pageSize: 1 })
          .then((res) => {
            mineTotal.value = res.total ?? 0;
          })
          .catch(() => {}),
      );
    }

    await Promise.allSettled(jobs);
  }

  onMounted(preloadCounts);
</script>
