/**
 * 壳层导航的数据抽取
 *
 * 目的：把「菜单树 → 导航节点」的判断逻辑从模板里抽出来，
 * 模板只负责渲染，便于替换 UI（当前 UI 取自 front 的 .ay-sidebar 结构）。
 *
 * 菜单来源仍然是 web-2 的 `userStore.menus`（后端菜单 → routeHelper 转换后的 RouteRecordRaw[]），
 * 所以新增页面依旧只需在数据库菜单里配置，无需改这里的代码。
 */
import type { RouteLocationNormalizedLoaded, RouteRecordRaw } from 'vue-router';

/** 目录节点：meta.type === 0，或有子路由且未声明 hideChildrenInMenu（与既有 a-menu 渲染规则一致） */
export function isNavGroup(item?: RouteRecordRaw | null): boolean {
  if (!item) return false;
  if (item.meta?.type === 0) return true;
  return !Object.is(item.meta?.hideChildrenInMenu, true) && !!item.children?.length;
}

/** 参与渲染的子节点（过滤 hideInMenu） */
export function navChildren(item?: RouteRecordRaw | null): RouteRecordRaw[] {
  return (item?.children || []).filter((child) => !child.meta?.hideInMenu);
}

/** 当前路由是否命中该菜单项（兼容 meta.activeMenu 指向） */
export function isNavActive(item: RouteRecordRaw, route: RouteLocationNormalizedLoaded): boolean {
  const active = (route.meta?.activeMenu ?? route.name) as string | undefined;
  if (item.name && active === item.name) return true;
  const itemActive = item.meta?.activeMenu as string | undefined;
  return !!itemActive && itemActive === active;
}

// 动态路由可能仍带有旧名称，展示名称与当前侧边导航保持一致。
const FILE_TITLES: Record<string, string> = {
  '/netdisk': '文件中心',
  '/netdisk/overview': '团队概览',
  '/agent-app': 'AI工作台',
  '/agent-app/teaching': 'AI课程评测',
};

/** 面包屑：去掉 Layout 根节点，只保留有 title 的层级 */
export function breadcrumbOf(matched: RouteRecordRaw[]): RouteRecordRaw[] {
  return matched.filter((item) => !!item.meta?.title && item.name !== 'Layout').map((item) => {
    const title = FILE_TITLES[item.path];
    return title ? { ...item, meta: { ...item.meta, title } } : item;
  });
}

const callLogDescription = {
  eyebrow: '',
  description: '与数据概览使用相同请求口径，重试合并展示；未采集会话详情的请求仍保留消费与错误记录。查看轨迹可按会话浏览轮次。',
};

const keyManagementDescription = {
  eyebrow: '',
  description: '统一管理个人与员工 API Key，配置可用模型、额度和访问限制，查看密钥状态与调用记录。',
};

const modelServiceDescription = {
  eyebrow: '',
  description: '统一管理上游渠道、模型目录与计费单价，查看已授权模型及接入信息。',
};

const enterpriseBrandDescription = {
  eyebrow: '',
  description: '灵活配置品牌信息与界面样式，打造企业专属的平台形象。',
};

/** 页头副标题：原型里每个页面都有 eyebrow + 一句话说明，这里按路由名映射；未命中则留空 */
export const PAGE_DESC: Record<string, { eyebrow: string; description: string }> = {
  '/gateway/channel': modelServiceDescription,
  '/gateway/model': modelServiceDescription,
  '/system/enterprise-config': enterpriseBrandDescription,
  '/gateway/key': keyManagementDescription,
  '/gateway/conversation-log': callLogDescription,
  '/gateway/audit': {
    eyebrow: 'GATEWAY AUDIT',
    description: '查询渠道、模型、密钥、员工授权与额度的变更记录。',
  },
  '/agent-app/pharmacy-drug-manager': {
    eyebrow: 'PHARMACY WORKSPACE',
    // 页头副标题承担原列表底部信息条的说明，页面内不再单独渲染 info-strip。
    description: '导入 PDF 建立药品清单，自动识别药品信息；识别完成在「字段核对」确认字段，再进入「资料管理」补充首营资料与资质文件，并按审核节点逐级通过。',
  },
  '/system/business-reference-data': {
    eyebrow: 'BUSINESS REFERENCE DATA',
    description: '导入并维护分类、编码和业务目录，供 AI 查询并填写业务表。',
  },
  'dashboard-overview': {
    eyebrow: 'AI USAGE DASHBOARD',
    description: '按自然日汇总组织或个人的模型调用、Token 与额度消耗。',
  },
  'gw-model': modelServiceDescription,
  'gw-channel': modelServiceDescription,
  'gw-key': keyManagementDescription,
  'gw-grant': {
    eyebrow: 'EMPLOYEE ACCESS',
    description: '员工与角色的模型授权，按全量替换方式维护。',
  },
  'gw-account': {
    eyebrow: 'EMPLOYEE ACCESS',
    description: '平台用户与模型账户映射，以及额度调整流水。',
  },
  'gw-conversation-log': callLogDescription,
  'netdisk-overview': {
    eyebrow: 'ENTERPRISE FILES',
    description: '查看团队文件规模、访问趋势与成员使用情况。',
  },
  '/netdisk/overview': {
    eyebrow: '',
    description: '查看团队文件规模、访问趋势与成员使用情况。',
  },
  'netdisk-manage': {
    eyebrow: 'ENTERPRISE FILES',
    description: '团队文件的上传、预览、移动与权限管理。',
  },
  '/netdisk/review': {
    eyebrow: '',
    description: '可查看所有角色上传的文件，审核待处理材料。审核通过后，文件才会出现在团队文件中。',
  },
  '/workflow/manage': {
    eyebrow: 'SECURE WORKFLOWS',
    description: '发布不可变工作流版本，提交任务并追踪会话、工具调用与输出产物。',
  },
  '/workflow/skills': {
    eyebrow: 'CAPABILITY CATALOG',
    description: '上传与维护技能包；同名直接覆盖，变更以内容哈希留痕。',
  },
  '/workflow/mcp': {
    eyebrow: 'CAPABILITY CATALOG',
    description: '登记 MCP 服务，约束允许工具与出网域名。',
  },
  '/workflow/systems': {
    eyebrow: 'CAPABILITY CATALOG',
    description: '登记外部系统与动作目录，为 HTTP 接口定义参数与请求方式。',
  },
  '/agent-app/doc-studio': {
    eyebrow: 'AI DOC STUDIO',
    description: '选择模板，放入素材，把内容整理与格式交给 AI。',
  },
  '/agent-app/doc-studio/templates': {
    eyebrow: 'DOC TEMPLATES',
    description: '上传即用，让不同业务的文档都有标准可循。',
  },
  'account-settings': {
    eyebrow: 'IDENTITY & ACCESS',
    description: 'MCP 接入凭据与使用记录。',
  },
};

export function pageDescOf(route: RouteLocationNormalizedLoaded): {
  eyebrow: string;
  description: string;
} {
  const name = String(route.name ?? '');
  return PAGE_DESC[name] ?? PAGE_DESC[route.path] ?? { eyebrow: '', description: '' };
}

/**
 * 页头覆盖配置：按路由名映射（动态菜单路由的 meta 来自数据库，改不动，故在壳层覆盖）。
 * - title：覆盖布局壳大标题（如教学页用 slogan）
 * - hideDemoLabel：隐藏标题栏右上「演示数据」标签
 * - headerActions：在标题栏右侧开启自定义挂载点 #ay-page-header-actions（如统计信息）
 * - hideHeader：整块隐藏标题栏（如详情页）
 */
export const PAGE_HEADER: Record<
  string,
  { title?: string; hideDemoLabel?: boolean; headerActions?: boolean; hideHeader?: boolean }
> = {
  // 教学列表页（动态菜单路由，name 即 path）
  '/agent-app/teaching': {
    title: '让每一堂课的教学改进有据可依',
    hideDemoLabel: true,
    headerActions: true,
  },
  // 动态菜单路由（name 即 path）：文档生成与模板中心由后端菜单注入
  '/agent-app/doc-studio': {
    title: '从零散素材，到规范文档',
    hideDemoLabel: true,
    headerActions: true,
  },
  '/agent-app/doc-studio/templates': {
    title: '让好模板，成为团队的标准',
    hideDemoLabel: true,
    headerActions: true,
  },
  'agent-app-doc-studio-create': {
    hideHeader: true,
  },
  'agent-app-doc-studio-detail': {
    hideHeader: true,
  },
  // 教学详情页（静态路由）：不展示大标题栏
  'agent-app-teaching-detail': {
    hideHeader: true,
  },
  // 能力列表页（静态路由）：标题栏由页内「返回数据源」+ 表格标题承担，隐藏大标题栏
  'system-capability-list': {
    hideHeader: true,
  },
    // 药房药品管理：页头由页面自渲染（PageHeading 含导入按钮），shell 层不重复渲染
  '/agent-app/pharmacy-drug-manager': {
    hideHeader: true,
  },
};

export function pageHeaderOf(route: RouteLocationNormalizedLoaded): {
  title: string;
  hideDemoLabel: boolean;
  headerActions: boolean;
  hideHeader: boolean;
} {
  const name = String(route.name ?? '');
  const conf = PAGE_HEADER[name] ?? {};
  return {
    title: conf.title || FILE_TITLES[route.path] || '',
    hideDemoLabel: conf.hideDemoLabel === true,
    headerActions: conf.headerActions === true,
    hideHeader: conf.hideHeader === true,
  };
}

/**
 * 这些路由由页面自己渲染页头（标题 + 主操作同行），Shell 不再重复渲染。
 *
 * 走页面自渲染而不是 Teleport：页面被 Transition/KeepAlive 包裹时，
 * Teleport 的目标节点在路由切换中会被替换，按钮会消失且组件更新被中断。
 */
export const PAGE_HEADING_OWNERS = new Set(['/agent-app/pharmacy-drug-manager']);

export function ownsPageHeading(path: string): boolean {
  return PAGE_HEADING_OWNERS.has(path);
}
