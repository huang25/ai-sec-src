<template>
  <nav ref="strip" class="console-window-tabs" aria-label="已打开的窗口">
    <div
      v-for="tab in tabsViewStore.getTabsList"
      :key="tab.path"
      class="console-window-tab"
      :class="{ active: route.path === tab.path, pinned: tab.path === HOME_WINDOW_PATH }"
      :data-window-path="tab.path"
    >
      <RouterLink :to="tab.fullPath" class="console-window-link" :aria-current="route.path === tab.path ? 'page' : undefined" :title="titleOf(tab)">
        <ConsoleNavIcon v-if="tab.path === HOME_WINDOW_PATH" name="overview" class="console-window-home-icon" width="16" height="16" />
        <span class="console-window-title">{{ titleOf(tab) }}</span>
      </RouterLink>
      <button v-if="tab.path !== HOME_WINDOW_PATH" type="button" class="console-window-close" :aria-label="`关闭${titleOf(tab)}窗口`" @click="tabsViewStore.closeCurrentTab(tab)">
        <img :src="route.path === tab.path ? closeActive : closeIcon" alt="" width="16" height="16" />
      </button>
    </div>
  </nav>
</template>

<script lang="ts" setup>
  import { nextTick, onMounted, ref, watch } from 'vue';
  import { useRoute, type RouteLocationNormalizedLoaded } from 'vue-router';
  import { HOME_WINDOW_PATH, useTabsViewStore } from '@/store/modules/tabsView';
  import { transformI18n } from '@/hooks/useI18n';
  import { breadcrumbOf } from '../shell/nav';
  import ConsoleNavIcon from '../shell/ConsoleNavIcon.vue';
  import closeActive from '@/assets/window-tabs/close-active.svg';
  import closeIcon from '@/assets/window-tabs/close.svg';

  const route = useRoute();
  const tabsViewStore = useTabsViewStore();
  const strip = ref<HTMLElement>();

  function titleOf(tab: RouteLocationNormalizedLoaded) {
    if (tab.path === HOME_WINDOW_PATH) return '数据概览';
    if (['/gateway/channel', '/gateway/model'].includes(tab.path)) return '模型服务';
    const crumbs = breadcrumbOf([tab as any]);
    // 标签页应显示当前页面，而不是父级分组；路由 meta.title 可能是 i18n key，需要先翻译
    const rawTitle = crumbs[crumbs.length - 1]?.meta?.title;
    return transformI18n(rawTitle as any) || '未命名页面';
  }

  async function revealActive() {
    await nextTick();
    const active = strip.value?.querySelector<HTMLElement>('.console-window-tab.active');
    if (!active || !strip.value) return;
    if (active.offsetLeft < strip.value.scrollLeft) strip.value.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > strip.value.scrollLeft + strip.value.clientWidth) strip.value.scrollLeft = active.offsetLeft + active.offsetWidth - strip.value.clientWidth;
  }

  onMounted(() => {
    tabsViewStore.addTabs(route);
    revealActive();
  });
  watch(() => [route.fullPath, tabsViewStore.getTabsList.length], revealActive);
</script>
