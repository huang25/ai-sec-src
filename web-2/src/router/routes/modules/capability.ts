import type { RouteRecordRaw } from 'vue-router'

/**
 * 数据源能力列表页：从数据源列表「能力列表」按钮进入，不显示在菜单中。
 * 新建/编辑均在该页内以弹窗形式完成，无需独立路由。
 */
const routes: Array<RouteRecordRaw> = [
  {
    path: '/system/data-source/:datasourceId/capabilities',
    name: 'system-capability-list',
    component: () => import('@/views/system/capability/index.vue'),
    meta: {
      title: '能力列表',
      hideInMenu: true,
      // 本页不在菜单树中，面包屑无法从 route.matched 推导上级；
      // 显式声明上级导航链（系统管理 / 数据源管理），由布局面包屑渲染
      breadcrumbParents: [
        { path: '/system', meta: { title: '系统管理' } },
        { path: '/system/data-source', meta: { title: '数据源管理' } },
      ],
    },
  },
]

export default routes
