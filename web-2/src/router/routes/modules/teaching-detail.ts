import type { RouteRecordRaw } from 'vue-router';

const routes: Array<RouteRecordRaw> = [
  {
    path: '/agent-app/teaching-detail/:id',
    name: 'agent-app-teaching-detail',
    component: () => import('@/views/agent-app/teaching-detail/index.vue'),
    meta: {
      title: '课程测评详情',
      hideInMenu: true,
      activeMenu: '/agent-app/teaching',
      keepAlive: false,
    },
  },
];

export default routes;