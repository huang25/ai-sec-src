import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import {
  useRoute,
  type RouteLocationMatched,
  type RouteLocationNormalizedLoaded,
} from 'vue-router';
import { useKeepAliveStore } from './keepAlive';
import { store } from '@/store';
import router from '@/router';
import { LOGIN_NAME, REDIRECT_NAME, PAGE_NOT_FOUND_NAME } from '@/router/constant';

/** 不需要出现在标签页中的路由 */
export const routeExcludes = [REDIRECT_NAME, LOGIN_NAME, PAGE_NOT_FOUND_NAME] as const;
export const HOME_WINDOW_PATH = '/dashboard/overview';

export const useTabsViewStore = defineStore(
  'tabs-view',
  () => {
    const currentRoute = useRoute();
    const tabsList = ref<RouteLocationNormalizedLoaded[]>([]);

    const getTabsList = computed(() => {
      return tabsList.value.filter((item) => {
        return item && !isInRouteExcludes(item) && router.hasRoute(item.name!);
      });
    });
    /** 当前activity tab */
    const getCurrentTab = computed(() => {
      return tabsList.value.find((item) => {
        return item && !isInRouteExcludes(item) && item.path === currentRoute.path;
      });
    });

    /** 给定的路由是否在排除名单里面 */
    const isInRouteExcludes = (route: RouteLocationNormalizedLoaded) => {
      return route.meta?.hideInTabs || routeExcludes.some((n) => n === route.name);
    };

    /** 将已关闭的标签页的组件从keep-alive中移除 */
    const delCompFromClosedTabs = (closedTabs: RouteLocationNormalizedLoaded[]) => {
      const keepAliveStore = useKeepAliveStore();
      const routes = router.getRoutes();
      const compNames = closedTabs.reduce<string[]>((prev, curr) => {
        if (curr.name && router.hasRoute(curr.name) && !tabsList.value.some(item => item.name === curr.name)) {
          const componentName = routes.find((n) => n.name === curr.name)?.components?.default?.name;
          componentName && prev.push(componentName);
        }
        return prev;
      }, []);
      keepAliveStore.remove(compNames);
    };

    const getRawRoute = (route: RouteLocationNormalizedLoaded): RouteLocationNormalizedLoaded => {
      return {
        ...route,
        meta: { ...route.meta },
        matched: route.matched.map((item) => {
          const { meta, path, name } = item;
          return { meta, path, name };
        }) as RouteLocationMatched[],
      };
    };

    /** 概览固定首位；同一路径的搜索/分页参数更新已有窗口，详情 ID 则各自独立。 */
    const ensureHomeWindow = () => {
      if (!router.hasRoute('dashboard-overview')) return;
      const home = tabsList.value.find(item => item?.path === HOME_WINDOW_PATH) || router.resolve({ name: 'dashboard-overview' });
      const seen = new Set<string>([HOME_WINDOW_PATH]);
      const rest = tabsList.value.filter(item => {
        if (!item || isInRouteExcludes(item) || !router.hasRoute(item.name!) || seen.has(item.path)) return false;
        seen.add(item.path);
        return true;
      });
      tabsList.value = [getRawRoute({ ...home, meta: { ...home.meta, title: '数据概览' } } as RouteLocationNormalizedLoaded), ...rest];
    };

    /** 添加标签页 */
    const addTabs = (route: RouteLocationNormalizedLoaded) => {
      ensureHomeWindow();
      if (isInRouteExcludes(route)) {
        return false;
      }
      if (route.path === HOME_WINDOW_PATH) {
        tabsList.value[0] = getRawRoute({ ...route, meta: { ...route.meta, title: '数据概览' } });
        return true;
      }
      const index = tabsList.value.findIndex((item) => item.path === route.path);
      if (index < 0) {
        tabsList.value.push(getRawRoute(route));
      } else {
        tabsList.value[index] = getRawRoute(route);
      }
      return true;
    };
    /** 关闭左侧 */
    const closeLeftTabs = (route: RouteLocationNormalizedLoaded) => {
      const index = tabsList.value.findIndex((item) => item.fullPath == route.fullPath);
      if (index < 0) return;
      const closed = tabsList.value.slice(0, index).filter(item => item.path !== HOME_WINDOW_PATH);
      tabsList.value = tabsList.value.filter(item => !closed.includes(item));
      delCompFromClosedTabs(closed);
    };
    /** 关闭右侧 */
    const closeRightTabs = (route: RouteLocationNormalizedLoaded) => {
      const index = tabsList.value.findIndex((item) => item.fullPath == route.fullPath);
      if (index < 0) return;
      delCompFromClosedTabs(tabsList.value.splice(index + 1));
    };
    /** 关闭其他 */
    const closeOtherTabs = (route: RouteLocationNormalizedLoaded) => {
      const targetIndex = tabsList.value.findIndex((item) => item.fullPath === route.fullPath);
      if (targetIndex !== -1) {
        const closed = tabsList.value.filter(item => item.path !== HOME_WINDOW_PATH && item.fullPath !== route.fullPath);
        tabsList.value = tabsList.value.filter(item => !closed.includes(item));
        delCompFromClosedTabs(closed);
      }
    };
    /** 关闭当前页 */
    const closeCurrentTab = (route: RouteLocationNormalizedLoaded) => {
      if (route.path === HOME_WINDOW_PATH) return;
      const index = tabsList.value.findIndex((item) => item.fullPath == route.fullPath);
      if (index < 0) return;
      const isDelCurrentTab = currentRoute.path === route.path;
      delCompFromClosedTabs(tabsList.value.splice(index, 1));
      // 如果关闭的tab就是当前激活的tab，则重定向页面
      if (isDelCurrentTab) {
        const next = tabsList.value[index] || tabsList.value[index - 1];
        router.push(next?.fullPath || HOME_WINDOW_PATH);
      }
    };
    /** 关闭全部 */
    const closeAllTabs = () => {
      const closed = tabsList.value.filter(item => item.path !== HOME_WINDOW_PATH);
      tabsList.value = tabsList.value.filter(item => item.path === HOME_WINDOW_PATH);
      delCompFromClosedTabs(closed);
      ensureHomeWindow();
    };
    // 更新tab标题
    const updateTabTitle = (title: string) => {
      const currentRoute = router.currentRoute.value;
      const upTarget = tabsList.value.find((item) => item.fullPath === currentRoute.fullPath);
      if (upTarget) {
        upTarget.meta.title = title;
      }
    };

    watch(
      () => currentRoute.fullPath,
      () => {
        addTabs(currentRoute);
      },
      { immediate: true },
    );

    return {
      tabsList,
      getTabsList,
      getCurrentTab,
      addTabs,
      closeLeftTabs,
      closeRightTabs,
      closeOtherTabs,
      closeCurrentTab,
      closeAllTabs,
      updateTabTitle,
    };
  },
  {
    persist: {
      pick: ['tabsList'],
    },
  },
);

// 在组件setup函数外使用
export function useTabsViewStoreWithOut() {
  return useTabsViewStore(store);
}
