import type { RouteRecordRaw } from 'vue-router';
import { t } from '@/hooks/useI18n';

const moduleName = 'dashboard';

const routes: Array<RouteRecordRaw> = [
  {
    path: '/gateway/quota-self',
    name: 'gateway-quota-legacy',
    redirect: { path: '/dashboard/overview', query: { scope: 'self' } },
    meta: { title: '数据概览', hideInMenu: true },
  },
  {
    path: '/dashboard',
    name: moduleName,
    redirect: '/dashboard/overview',
    meta: {
      title: t('routes.dashboard.dashboard'),
      icon: 'ant-design:dashboard-outlined',
    },
    children: [
      {
        path: 'overview',
        name: `${moduleName}-overview`,
        meta: {
          title: t('routes.dashboard.overview'),
          icon: 'ant-design:fund-projection-screen-outlined',
        },
        component: () => import('@/views/dashboard/overview/index.vue'),
      },
    ],
  },
];

export default routes;
