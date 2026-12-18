import { request } from '@/utils/request';

export interface PiSecret {
  id: number;
  code: string;
  name: string;
  kind: 'bearer' | 'header' | 'basic';
  fingerprint: string;
  status: string;
  updatedAt: string;
}

/** 管理列表通用分页返回形状 */
export interface PiPage<T> {
  items: T[];
  totalItems: number;
  page: number;
  pageSize: number;
}

export interface PiSkill {
  id: number;
  code: string;
  name: string;
  description: string;
  /** 只有详情接口返回 SKILL.md 正文 */
  content?: string;
  /** 文件清单；正文在对象存储 skills/{租户}/{code}/ 下，接口不返回 */
  files: { path: string; size: number }[];
  /** 技能脚本需要的出网域名；空数组表示不出网 */
  egressAllowlist: string[];
  contentHash: string;
  status: string;
  updatedAt: string;
}

export interface PiMcpToolInfo {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface PiMcpServer {
  id: number;
  code: string;
  name: string;
  description: string;
  /** stdio / sse / http，由 config.type 派生 */
  type: string;
  /** 连接配置，凭据明文 */
  config: Record<string, unknown>;
  /** 允许的工具名，精确匹配；空数组表示不限制 */
  allowedTools: string[];
  /** 出网域名名单；空数组表示不允许出网 */
  egressAllowlist: string[];
  configVersion: number;
  configHash: string;
  status: string;
  updatedAt: string;
}

export type PiExtParamLocation = 'path' | 'query' | 'body';
export type PiExtParamType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array';

/** 动作参数：决定取哪个入参、放到请求的哪一段 */
export interface PiExtActionParam {
  name: string;
  in: PiExtParamLocation;
  type: PiExtParamType;
  required?: boolean;
  description?: string;
}

export interface PiExtAction {
  code: string;
  name?: string;
  /** 下发给模型的动作说明 */
  description?: string;
  kind: 'read' | 'write';
  method?: string;
  path?: string;
  mcpTool?: string;
  inputSchema?: Record<string, unknown>;
  params?: PiExtActionParam[];
  /** 动作级静态请求头，覆盖系统级同名头 */
  headers?: Record<string, string>;
  /** 请求体编码，仅对带 body 的方法生效 */
  contentType?: 'json' | 'form';
  timeoutMs?: number;
  enabled?: boolean;
}

export interface PiExtSystem {
  id: number;
  code: string;
  name: string;
  description: string;
  callMode: string;
  /** { callMode, baseUrl, mcpEndpoint, mcpTransport, timeoutMs, allowedTools, headers, actions }，凭据明文 */
  config: Record<string, unknown>;
  egressAllowlist: string[];
  configVersion: number;
  configHash: string;
  status: string;
  updatedAt: string;
}

export interface PiCapabilities {
  builtinTools: { code: string; label: string; risk: string }[];
  skills: { code: string; name: string; description: string; contentHash: string }[];
  mcpServers: {
    code: string;
    name: string;
    type: string;
    allowedTools: string[];
    toolCount: number;
  }[];
  externalSystems: {
    code: string;
    name: string;
    callMode: string;
    /** http | sse，仅 MCP 模式有意义 */
    mcpTransport: string;
    /** MCP 整选的工具白名单，空数组表示不限制 */
    allowedTools: string[];
    /** MCP 模式只能整选，由运行期发现工具 */
    dynamic: boolean;
    actions: { code: string; name: string; kind: string; description: string }[];
  }[];
}

/**
 * 上传技能压缩包。包内必须含 SKILL.md（根目录或单层目录下），
 * code 不传时由 SKILL.md 的 name 或文件名推导，同名直接覆盖。
 */
export function uploadPiSkill(file: File, code?: string) {
  const formData = new FormData();
  formData.append('file', file);
  return request<PiSkill & { created: boolean }>('/api/pi-catalog/skills/upload', {
    method: 'POST',
    data: formData,
    requestType: 'form',
    params: code ? { code } : undefined,
  });
}

export function createPiCatalogApi(send = request) {
  const root = '/api/pi-catalog';
  const get = <T>(path: string, params?: Record<string, unknown>) =>
    send<T>(`${root}${path}`, { method: 'GET', params });
  const post = <T>(path: string, data?: unknown) =>
    send<T>(`${root}${path}`, { method: 'POST', data });
  const patch = <T>(path: string, data?: unknown) =>
    send<T>(`${root}${path}`, { method: 'PATCH', data });
  const del = <T>(path: string) => send<T>(`${root}${path}`, { method: 'DELETE' });

  return {
    capabilities: () => get<PiCapabilities>('/capabilities'),

    skillPage: (page: number, pageSize: number, keyword?: string) =>
      get<PiPage<PiSkill>>('/skills', { page, pageSize, ...(keyword ? { keyword } : {}) }),
    mcpServerPage: (page: number, pageSize: number, keyword?: string) =>
      get<PiPage<PiMcpServer>>('/mcp-servers', { page, pageSize, ...(keyword ? { keyword } : {}) }),
    extSystemPage: (page: number, pageSize: number, keyword?: string) =>
      get<PiPage<PiExtSystem>>('/ext-systems', { page, pageSize, ...(keyword ? { keyword } : {}) }),

    secrets: () => get<PiSecret[]>('/secrets'),
    createSecret: (data: { code: string; name: string; kind: string; value: string }) =>
      post<PiSecret>('/secrets', data),
    updateSecret: (
      id: number,
      data: { name?: string; kind?: string; value?: string; status?: string },
    ) => patch<PiSecret>(`/secrets/${id}`, data),
    deleteSecret: (id: number) => del<void>(`/secrets/${id}`),

    skills: () => get<PiSkill[]>('/skills'),
    skillDetail: (id: number) => get<PiSkill>(`/skills/${id}`),
    updateSkill: (id: number, data: Record<string, unknown>) => patch<PiSkill>(`/skills/${id}`, data),
    deleteSkill: (id: number) => del<void>(`/skills/${id}`),

    mcpServers: () => get<PiMcpServer[]>('/mcp-servers'),
    mcpServerDetail: (id: number) => get<PiMcpServer>(`/mcp-servers/${id}`),
    createMcpServer: (data: Record<string, unknown>) => post<PiMcpServer>('/mcp-servers', data),
    updateMcpServer: (id: number, data: Record<string, unknown>) =>
      patch<PiMcpServer>(`/mcp-servers/${id}`, data),
    deleteMcpServer: (id: number) => del<void>(`/mcp-servers/${id}`),
    /** 探测已保存服务的工具（结果不落库） */
    probeMcpServer: (id: number) =>
      post<{ type: string; tools: PiMcpToolInfo[] }>(`/mcp-servers/${id}/probe`),
    /** 按草稿 config 探测工具，保存前预览 */
    probeMcpDraft: (config: Record<string, unknown>) =>
      post<{ type: string; tools: PiMcpToolInfo[] }>('/mcp-servers/probe', { config }),

    extSystems: () => get<PiExtSystem[]>('/ext-systems'),
    extSystemDetail: (id: number) => get<PiExtSystem>(`/ext-systems/${id}`),
    createExtSystem: (data: Record<string, unknown>) => post<PiExtSystem>('/ext-systems', data),
    updateExtSystem: (id: number, data: Record<string, unknown>) =>
      patch<PiExtSystem>(`/ext-systems/${id}`, data),
    deleteExtSystem: (id: number) => del<void>(`/ext-systems/${id}`),
    probeExtSystem: (id: number) =>
      post<{ mcpTransport?: string; actions: PiExtAction[] }>(`/ext-systems/${id}/probe`),
    testExtSystem: (id: number) =>
      post<{ ok: boolean; callMode?: string; mcpTransport?: string; toolCount?: number; status?: number }>(
        `/ext-systems/${id}/test`,
      ),
  };
}

export const piCatalogApi = createPiCatalogApi();
