import type { RouteRecordRaw } from 'vue-router'

/**
 * AI 文档生成 / 模板中心的辅助页。
 *
 * 「AI文档生成」（/agent-app/doc-studio）与「模板中心」（/agent-app/doc-studio/templates）
 * 两个菜单页只由后端 sys_menu 注入（component 分别为 agent-app/doc-studio/index、
 * agent-app/doc-studio/templates/index），侧栏是否展示取决于角色是否被授予
 * agent-app:doc-studio:list；此处不要再静态声明，否则会绕过菜单权限且停用不生效。
 *
 * 静态声明的只有隐藏页：新建、详情、模板预览。它们不进入侧栏，
 * 供菜单页内部跳转使用。
 */
const routes: Array<RouteRecordRaw> = [
  {
    path: '/agent-app/doc-studio/create',
    name: 'agent-app-doc-studio-create',
    component: () => import('@/views/agent-app/doc-studio/create.vue'),
    meta: {
      title: '新建文档',
      hideInMenu: true,
      activeMenu: '/agent-app/doc-studio',
      keepAlive: false,
    },
  },
  {
    path: '/agent-app/doc-studio/detail/:id',
    name: 'agent-app-doc-studio-detail',
    component: () => import('@/views/agent-app/doc-studio/detail.vue'),
    meta: {
      title: '文档详情',
      hideInMenu: true,
      activeMenu: '/agent-app/doc-studio',
      keepAlive: false,
    },
  },
  {
    path: '/agent-app/doc-studio/templates/preview/:id',
    name: 'agent-app-doc-studio-template-preview',
    component: () => import('@/views/agent-app/doc-studio/templates/preview.vue'),
    meta: {
      title: '模板预览',
      hideInMenu: true,
      activeMenu: '/agent-app/doc-studio/templates',
      keepAlive: false,
    },
  },
]

export default routes
