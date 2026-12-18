<template>
  <!-- 控制台外壳：复用既有菜单与用户状态，视觉覆盖限定在 figma-console-scope。 -->
  <div class="ay-scope figma-console-scope">
    <div class="ay-page ay-console console-v02">
      <!-- 顶栏 -->
      <header class="ay-nav topbar">
        <div class="top-left">
          <button
            type="button"
            class="icon-button mobile-toggle"
            aria-label="打开导航"
            @click="mobileOpen = !mobileOpen"
          >
            <MenuOutlined />
          </button>
          <button type="button" class="console-brand" :aria-label="`${enterpriseName}首页`" @click="goHome">
            <span class="console-brand-artwork">
              <img :src="headerLogoUrl" alt="" />
            </span>
          </button>
          <WindowTabs />
        </div>

        <div class="top-tools">
          <div ref="profileRef" class="profile-wrap">
            <button
              type="button"
              class="profile-button"
              :aria-expanded="profileOpen"
              @click="profileOpen = !profileOpen"
            >
              <span class="avatar"><img :src="avatarSrc" alt="" @error="avatarFailed = true" /></span>
              <span>{{ displayName }}</span>
              <DownOutlined />
            </button>
            <div v-if="profileOpen" class="profile-menu">
              <div class="profile-identity">
                <span class="avatar profile-identity-avatar"><img :src="avatarSrc" alt="用户头像" @error="avatarFailed = true" /></span>
                <div class="profile-identity-text">
                  <strong>{{ displayName }}<span v-if="departmentLabel" class="muted">{{ departmentLabel }}</span></strong>
                  <small>{{ roleLabel }}</small>
                </div>
              </div>
              <button type="button" @click="goAccountSettings">
                <SettingOutlined />账号设置
              </button>
              <button type="button" @click="doLock">
                <LockOutlined />锁定屏幕
              </button>
              <button type="button" disabled>
                <SwapOutlined />切换角色（待开发）
              </button>
              <button type="button" @click="doLogout">
                <LogoutOutlined />退出登录
              </button>
            </div>
          </div>
        </div>
      </header>

      <div class="header-location console-location-bar">
        <nav class="ay-breadcrumbs" aria-label="面包屑">
          <template v-for="(item, index) in crumbs" :key="String(item.name ?? index)">
            <span v-if="index === crumbs.length - 1" class="breadcrumb-current" aria-current="page">
              <TitleI18n :title="item.meta?.title" />
            </span>
            <template v-else>
              <span class="breadcrumb-ancestor"><TitleI18n :title="item.meta?.title" /></span>
              <img class="breadcrumb-separator" :src="breadcrumbSeparator" width="17" height="17" alt="" />
            </template>
          </template>
        </nav>
      </div>

      <div v-if="mobileOpen" class="nav-scrim" @click="mobileOpen = false" />

      <!-- 侧栏 -->
      <aside class="ay-sidebar sidebar" :class="{ expanded: mobileOpen }">
        <nav aria-label="主导航">
          <SideNav :items="navigation" />
        </nav>

        <div v-if="quota" class="sidebar-bottom">
          <!-- 额度卡：无网关账户时自动隐藏 -->
          <div class="quota-small">
            <span>
              剩余平台额度
              <Icon class="icon" icon="ant-design:thunderbolt-outlined" />
            </span>
            <strong>
              {{ quota.remaining.toFixed(2) }}
              <small>元</small>
            </strong>
            <div class="progress"><i :style="{ width: `${quota.percent}%` }" /></div>
            <small>管理员分配 · 所有密钥共用</small>
          </div>

        </div>
      </aside>

      <!-- 主区 -->
      <main ref="mainScroll" class="ay-console-main">
        <!-- 详情等页面可通过 PAGE_HEADER.hideHeader 整块隐藏标题栏；
             页面自渲染页头的（见 PAGE_HEADING_OWNERS）也不再重复渲染，避免标题与说明出现两份 -->
        <div v-if="!pageHeader.hideHeader && !ownsHeading" class="ay-console-heading">
          <div>
            <div v-if="pageDesc.eyebrow" class="eyebrow">{{ pageDesc.eyebrow }}</div>
            <h1 class="ay-console-title">
              <TitleI18n :title="displayTitle" />
            </h1>
            <p
              v-if="pageDesc.description || headerActionsEnabled"
              id="ay-page-header-description"
              class="ay-page-description"
            >{{ pageDesc.description }}</p>
          </div>
          <div v-if="headerActionsEnabled" class="ay-actions">
            <!-- 页面自定义标题区右侧内容（如统计），通过路由 meta.headerActions 控制是否启用 -->
            <div
              v-if="headerActionsEnabled"
              id="ay-page-header-actions"
              class="ay-page-header-actions"
            />
          </div>
        </div>

        <nav v-if="currentSection?.tabs" class="console-section-tabs" :aria-label="currentSection.label">
          <RouterLink
            v-for="tab in currentSection.tabs"
            :key="tab.route.path"
            :to="tab.route.path"
            :aria-current="isNavActive(tab.route, route) ? 'page' : undefined"
          >
            {{ tab.label }}
          </RouterLink>
        </nav>
        <TabsView />
      </main>
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import {
    DownOutlined,
    LockOutlined,
    LogoutOutlined,
    MenuOutlined,
    SettingOutlined,
    SwapOutlined,
  } from '@ant-design/icons-vue';
  import { message, Modal } from 'ant-design-vue';
  import Api from '@/api/';
  import { useEnterpriseConfigStore } from '@/store/modules/enterpriseConfig';
  import { getPlatformLogoFullUrl } from '@/utils/brand';
  import breadcrumbSeparator from '@/assets/window-tabs/breadcrumb-separator.svg';
  import { defaultAvatar, getAvatarUrl } from '@/utils/avatar';
  import { Icon } from '@/components/basic/icon';
  import { TitleI18n } from '@/components/basic/title-i18n';
  import { TabsView } from './tabs';
  import WindowTabs from './tabs/window-tabs.vue';
  import { buildConsoleNavigation, isConsoleNavActive } from './shell/console-navigation';
  import { breadcrumbOf, isNavActive, ownsPageHeading, pageDescOf, pageHeaderOf } from './shell/nav';
  import { teachingCourseBreadcrumbKey, type TeachingCourseBreadcrumb } from './shell/breadcrumb-context';
  import SideNav from './shell/side-nav.vue';
  import { useKeepAliveStore } from '@/store/modules/keepAlive';
  import { useTabsViewStore } from '@/store/modules/tabsView';
  import { useLockscreenStore } from '@/store/modules/lockscreen';
  import { useUserStore } from '@/store/modules/user';
  import { LOGIN_NAME } from '@/router/constant';

  defineOptions({
    name: 'Layout',
  });

  const route = useRoute();
  const router = useRouter();
  const userStore = useUserStore();
  const enterpriseStore = useEnterpriseConfigStore();
  const headerLogoUrl = computed(() => getPlatformLogoFullUrl(enterpriseStore.config.platformLogoFull));
  const enterpriseName = computed(() => enterpriseStore.name);
  const lockscreenStore = useLockscreenStore();
  const keepAliveStore = useKeepAliveStore();
  const tabsViewStore = useTabsViewStore();

  const mobileOpen = ref(false);
  const profileOpen = ref(false);
  const profileRef = ref<HTMLElement | null>(null);
  const mainScroll = ref<HTMLElement | null>(null);
  const quota = ref<null | { remaining: number; percent: number }>(null);

  const navigation = computed(() => buildConsoleNavigation(userStore.menus));
  const currentSection = computed(() =>
    navigation.value
      .find(item => item.id === 'system')
      ?.children?.find(item => item.tabs && isConsoleNavActive(item, route)),
  );
  const userInfo = computed(() => userStore.userInfo);
  const displayName = computed(() => userInfo.value?.nickname || userInfo.value?.username || '未登录');
  const avatarFailed = ref(false);
  const avatarSrc = computed(() => avatarFailed.value ? defaultAvatar : getAvatarUrl(userInfo.value?.avatar));
  watch(() => userInfo.value?.avatar, () => { avatarFailed.value = false; });
  const departmentLabel = computed(() => (userInfo.value as any)?.dept?.name ?? '');
  const roleLabel = computed(() => {
    const names = (userInfo.value?.roles ?? []).map(role => (role.name || role.value || '').trim()).filter(Boolean);
    return [...new Set(names)].join('、') || '未分配角色';
  });

  const teachingCourseBreadcrumb = ref<TeachingCourseBreadcrumb | null>(null);
  provide(teachingCourseBreadcrumbKey, teachingCourseBreadcrumb);
  watch(teachingCourseBreadcrumb, current => {
    if (current?.taskId === Number(route.params.id) && current.course && route.name === 'agent-app-teaching-detail') {
      tabsViewStore.updateTabTitle(current.course);
    }
  });
  const crumbs = computed(() => {
    if (route.name === 'agent-app-teaching-detail') {
      const current = teachingCourseBreadcrumb.value;
      const course = current?.taskId === Number(route.params.id) ? current.course : '';
      return [
        { name: 'teaching-workspace', meta: { title: 'AI工作台' } },
        { name: 'teaching-list', meta: { title: 'AI课程评测' } },
        { name: 'teaching-course', meta: { title: course || '评测详情' } },
      ];
    }
    const trail = breadcrumbOf(route.matched as any);
    // 不在菜单树中的静态页（如能力列表）无法从 route.matched 推导上级，
    // 由路由 meta.breadcrumbParents 显式补齐「系统管理 / 数据源管理」等上级链
    const parents = route.meta?.breadcrumbParents ?? [];
    if (!parents.length) return trail;
    return [
      ...parents.map((item, index) => ({
        name: `__bc-parent-${index}`,
        meta: item.meta,
      })),
      ...trail,
    ];
  });
  const pageTitle = computed(() => (route.meta?.title as any) ?? '');
  const pageDesc = computed(() => pageDescOf(route));
  /** 页头覆盖（见 nav.ts PAGE_HEADER）：title 覆盖大标题 / hideDemoLabel / headerActions */
  const pageHeader = computed(() => pageHeaderOf(route));
  const displayTitle = computed(() => currentSection.value?.label || pageHeader.value.title || pageTitle.value);
  const headerActionsEnabled = computed(() => pageHeader.value.headerActions);
  const ownsHeading = computed(() => ownsPageHeading(route.path));
  /** 顶部栏「本地演示」徽标：药房页不展示演示标记，其余页面保持不变 */
  const showEnvBadge = computed(() => route.path !== '/agent-app/pharmacy-drug-manager');

  function goHome() {
    if (router.hasRoute('dashboard-overview')) {
      router.push({ name: 'dashboard-overview' });
    } else {
      router.push('/');
    }
  }

  function goAccountSettings() {
    profileOpen.value = false;
    router.push({ name: 'account-settings' });
  }

  function doLock() {
    profileOpen.value = false;
    lockscreenStore.setLock(true);
  }

  function doLogout() {
    profileOpen.value = false;
    Modal.confirm({
      maskClosable: false,
      title: '您确定要退出登录吗？',
      centered: true,
      onOk: async () => {
        await userStore.logout();
        keepAliveStore.clear();
        localStorage.clear();
        message.success('成功退出登录');
        router.replace({ name: LOGIN_NAME, query: { redirect: route.fullPath } });
      },
    });
  }

  /* -------------------- 个人额度 -------------------- */

  async function loadQuota() {
    try {
      const detail = await Api.gateway.quotaSelf();
      const remaining = (detail?.quota ?? 0) / 500000;
      const used = (detail?.used_quota ?? 0) / 500000;
      const total = remaining + used;
      quota.value = {
        remaining,
        percent: total ? Math.min(100, (used / total) * 100) : 0,
      };
    } catch {
      quota.value = null;
    }
  }

  /* -------------------- 交互细节 -------------------- */

  function onDocumentClick(event: MouseEvent) {
    if (!profileOpen.value) return;
    const target = event.target as Node | null;
    if (target && !profileRef.value?.contains(target)) profileOpen.value = false;
  }

  watch(
    () => route.fullPath,
    () => {
      profileOpen.value = false;
      mobileOpen.value = false;
      mainScroll.value?.scrollTo({ top: 0, left: 0 });
    },
  );

  onMounted(() => {
    document.addEventListener('click', onDocumentClick);
    loadQuota();
  });

  onUnmounted(() => {
    document.removeEventListener('click', onDocumentClick);
  });
</script>

<style lang="less">
  /* 页面标题栏右侧自定义挂载点（如教学页统计），保留各页面原有操作挂载点 */
  .ay-scope .ay-actions {
    display: flex;
    align-items: center;
    gap: 18px;
    flex-shrink: 0;
  }

  .ay-scope .ay-page-header-actions {
    display: flex;
    align-items: center;
    min-height: 34px;
  }
</style>
