import type { RouteLocationNormalizedLoaded, RouteRecordRaw } from 'vue-router'
import { isNavActive, isNavGroup, navChildren } from './nav'

export interface ConsoleNavItem {
  id: string
  label: string
  route?: RouteRecordRaw
  children?: ConsoleNavItem[]
  tabs?: { label: string, route: RouteRecordRaw }[]
}

interface NavTarget { label: string, paths: string[] }
type NavLink = { id: string } & (NavTarget | { label: string, tabs: NavTarget[] })
type NavEntry = NavLink | { id: string, label: string, children: NavLink[] }

// 只重组展示；权限、路由与原始菜单对象仍由既有流程管理。
const entries: NavEntry[] = [
  { id: 'overview', label: '数据概览', paths: ['/dashboard/overview'] },
  {
    id: 'gateway',
    label: '模型网关',
    children: [
      { id: 'models', label: '模型服务', paths: ['/gateway/channel', '/gateway/model'] },
      { id: 'keys', label: 'API Key 管理', paths: ['/gateway/key'] },
      { id: 'accounts', label: '员工模型与额度', paths: ['/gateway/account', '/gateway/grant'] },
      { id: 'calls', label: '调用日志', paths: ['/gateway/conversation-log'] },
      { id: 'audit', label: '审计日志', paths: ['/gateway/audit'] },
    ],
  },
  {
    id: 'files',
    label: '文件中心',
    children: [
      { id: 'team-files', label: '团队文件', paths: ['/netdisk/manage'] },
      { id: 'file-review', label: '文件审核', paths: ['/netdisk/review'] },
      { id: 'team-overview', label: '团队概览', paths: ['/netdisk/overview'] },
    ],
  },
  {
    id: 'teaching',
    label: 'AI工作台',
    children: [
      { id: 'teaching-course', label: 'AI课程评测', paths: ['/agent-app/teaching'] },
      { id: 'doc-studio', label: 'AI文档生成', paths: ['/agent-app/doc-studio'] },
      { id: 'doc-templates', label: '模板中心', paths: ['/agent-app/doc-studio/templates'] },
      { id: 'pharmacy-drug-manager', label: '药房药品管理', paths: ['/agent-app/pharmacy-drug-manager'] },
    ],
  },
  {
    id: 'system',
    label: '系统管理',
    children: [
      { id: 'users', label: '用户管理', paths: ['/system/user'] },
      { id: 'roles', label: '角色管理', paths: ['/system/role'] },
      { id: 'menus', label: '菜单管理', paths: ['/system/menu'] },
      { id: 'departments', label: '部门管理', paths: ['/system/dept'] },
      { id: 'dictionaries', label: '字典管理', paths: ['/system/dict-type'] },
      {
        id: 'system-monitor',
        label: '系统监控',
        tabs: [
          { label: '在线用户', paths: ['/system/monitor/online'] },
          { label: '登录日志', paths: ['/system/monitor/sys/monitor/login-log', '/system/monitor/login-log'] },
          { label: '操作日志', paths: ['/system/monitor/operation-log'] },
          { label: '服务监控', paths: ['/system/monitor/serve'] },
        ],
      },
      {
        id: 'task-schedule',
        label: '任务调度',
        tabs: [
          { label: '任务管理', paths: ['/system/schedule/system/task', '/system/schedule/task'] },
          { label: '任务日志', paths: ['/system/schedule/system/task/log', '/system/schedule/task/log'] },
        ],
      },
      { id: 'business-reference-data', label: '业务基础数据', paths: ['/system/business-reference-data'] },
      { id: 'data-source', label: '数据源管理', paths: ['/system/data-source'] },
      { id: 'mcp-gateway', label: '能力接入管理', paths: ['/system/mcp-gateway'] },
      { id: 'param-config', label: '参数配置', paths: ['/system/param-config', '/param-config'] },
      { id: 'file-config', label: '文件配置', paths: ['/system/file-config', '/file-config'] },
      { id: 'enterprise-config', label: '企业品牌配置', paths: ['/system/enterprise-config'] },
      { id: 'about', label: '关于', paths: ['/about'] },
    ],
  },
  {
    id: 'workflow',
    label: '工作流',
    children: [
      { id: 'workflows', label: '工作流管理', paths: ['/workflow/manage', '/pi-workflows'] },
      { id: 'skills', label: 'skill管理', paths: ['/workflow/skills'] },
      { id: 'mcp', label: 'mcp管理', paths: ['/workflow/mcp'] },
    ],
  },
  { id: 'external', label: '外部系统管理', paths: ['/workflow/systems'] },
]

export function buildConsoleNavigation(menus: RouteRecordRaw[]): ConsoleNavItem[] {
  const available = new Map<string, RouteRecordRaw>()
  function collect(items: RouteRecordRaw[], parentPath = '') {
    for (const item of items) {
      if (item.meta?.hideInMenu) { continue }
      const path = item.path.startsWith('/')
        ? item.path
        : `${parentPath}/${item.path}`.replace(/\/+/g, '/')
      if (isNavGroup(item)) { collect(navChildren(item), path) }
      else { available.set(path, item) }
    }
  }
  collect(menus)

  function findRoute(paths: string[]) {
    return paths.map(path => available.get(path)).find(Boolean)
  }

  function link(entry: NavLink): ConsoleNavItem | undefined {
    if ('tabs' in entry) {
      const tabs = entry.tabs.flatMap(({ label, paths }) => {
        const route = findRoute(paths)
        return route ? [{ label, route }] : []
      })
      return tabs.length ? { id: entry.id, label: entry.label, route: tabs[0].route, tabs } : undefined
    }
    const route = findRoute(entry.paths)
    return route ? { id: entry.id, label: entry.label, route } : undefined
  }
  return entries.flatMap((entry): ConsoleNavItem[] => {
    if ('children' in entry) {
      const children = entry.children.map(link).filter((item): item is ConsoleNavItem => !!item)
      return children.length ? [{ id: entry.id, label: entry.label, children }] : []
    }
    const item = link(entry)
    return item ? [item] : []
  })
}

export function isConsoleNavActive(item: ConsoleNavItem, route: RouteLocationNormalizedLoaded) {
  if (item.tabs) { return item.tabs.some(tab => isNavActive(tab.route, route)) }
  return !!item.route && isNavActive(item.route, route)
}
