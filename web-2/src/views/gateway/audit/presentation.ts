import type { GwAuditRecord } from '@/api/backend/api/gateway';

const quotaFields = new Set(['quota', 'usedQuota', 'used_quota', 'quotaLimit', 'quota_limit', 'value', 'before', 'after', 'initialQuota']);
const labels: Record<string, string> = {
  name: '名称', displayName: '显示名称', fingerprint: '密钥标识', status: '状态',
  isDefault: '默认密钥', unlimited: '不限额度', quota: '剩余额度', usedQuota: '已用额度', used_quota: '已用额度',
  quotaLimit: '额度上限', quota_limit: '额度上限', value: '调整额度', before: '调整前额度', after: '调整后额度',
  initialQuota: '初始额度', mode: '调整方式', readBackFailed: '余额回读失败',
  expiredAt: '到期时间', expiresAt: '到期时间', allowIps: 'IP 白名单', modelScope: '授权模型',
  price: '模型计价', input_yuan: '输入单价（元/百万 tokens）', output_yuan: '输出单价（元/百万 tokens）',
  expr: '计价表达式', synced_at: '同步时间', grants: '模型授权', subjectType: '授权对象类型',
  subjectName: '授权对象', modelName: '模型名称', note: '备注', channelIds: '关联渠道', upstreamMap: '上游模型映射',
  models: '模型列表', modelMapping: '模型映射', baseUrl: '服务地址', type: '类型', group: '分组', priority: '优先级',
  weight: '权重', testModel: '测试模型', hasRemark: '存在备注', credentialChanged: '认证信息已变更', remarkChanged: '备注已变更',
  capabilities: '模型能力', vendor: '提供方', description: '说明', contextWindow: '上下文长度',
  userAgent: '浏览器信息',
};
const values: Record<string, string> = {
  add: '增加额度', subtract: '减少额度', override: '余额设为', active: '生效中', enabled: '已启用',
  disabled: '已停用', expired: '已过期', exhausted: '额度耗尽', revoked: '已撤销', draft: '草稿',
  pending: '待初始化', initialized: '已就绪', failed: '失败', USER: '用户', ROLE: '角色',
};
export const targetTypeLabel = (type: string) => ({ account: '账户', user: '用户', role: '角色', key: '密钥', model: '模型', channel: '渠道', grant: '模型授权', authorization: '模型授权' })[type] || type;

export function quotaYuan(value: unknown): string {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '未记录';
  return `${Number((Number(value) / 500000).toFixed(6))} 元`;
}

export function auditSummary(row: GwAuditRecord): string {
  if (row.category === 'quota' && row.action === 'adjust') {
    const { mode, value } = row.afterData ?? {};
    if (['add', 'subtract', 'override'].includes(String(mode)) && value != null)
      return `${row.targetUserName || row.targetName || '用户'}：${values[String(mode)]} ${quotaYuan(value)}`;
    return (row.summary || '').replace(/\b(add|subtract|override)\s+(\d+)\b/g, (_, mode, value) => `${values[mode]} ${quotaYuan(value)}`);
  }
  if (row.category === 'quota' && row.action === 'init') {
    const amount = row.afterData?.value ?? row.summary?.match(/初始额度\s+(\d+)$/)?.[1];
    if (amount != null) return `账户初始化时发放初始额度 ${quotaYuan(amount)}`;
  }
  return (row.summary || '—').replace(/对 Key「(.*?)」执行 (create|update|rotate|enable|disable|revoke|set-quota)\b/g,
    (_, name, action) => `${({ create: '创建', update: '修改', rotate: '换发', enable: '启用', disable: '停用', revoke: '撤销', 'set-quota': '调整额度' })[action]}密钥「${name}」`)
    .replace(/（用户 (\d+)）/g, row.targetUserName ? `（${row.targetUserName}）` : '');
}

/** 仅翻译展示副本，保留后端原始审计字段。模型名、映射及任意备注不翻译。 */
export function auditSnapshot(value: unknown, category: string, channelNames: Record<string, string> = {}): string {
  const walk = (item: unknown, key = ''): unknown => {
    if (item == null) return '未设置';
    if (typeof item === 'number' && quotaFields.has(key) && (category === 'quota' || !['value', 'before', 'after'].includes(key))) return quotaYuan(item);
    if (typeof item === 'number' && key === 'contextWindow') return `${Number((item / 1000000).toFixed(6))}M tokens`;
    if (key === 'status' && typeof item === 'number' && category === 'channel') return ({ 1: '已启用', 2: '手动停用', 3: '自动停用' })[item] || item;
    if (typeof item === 'boolean') return item ? '是' : '否';
    if (typeof item === 'string') {
      if (['status', 'mode', 'subjectType'].includes(key)) return values[item] || item;
      if (item === '[redacted]') return '已脱敏';
      if (item === '[nested data omitted]') return '深层数据已省略';
      return item;
    }
    if (key === 'channelIds' && Array.isArray(item)) return item.map(id => channelNames[String(id)] || '未记录渠道名称');
    if (Array.isArray(item)) return item.map(nested => walk(nested));
    if (typeof item === 'object') {
      if (key === 'upstreamMap') return Object.entries(item).map(([id, model]) => ({ 渠道: channelNames[id] || '未记录渠道名称', 上游模型: model }));
      if (key === 'modelMapping') return item;
      const internalId = /^(?:id|(?:user|newapi_?user|platform_?user|operator|target_?user|subject|model|channel|token|key|account|role|grant)_?ids?)$/i;
      return Object.fromEntries(Object.entries(item).filter(([field]) => field !== 'channelNames' && (field === 'channelIds' || !internalId.test(field))).map(([field, nested]) => [labels[field] || field, walk(nested, field)]));
    }
    return item;
  };
  return value == null ? '无' : JSON.stringify(walk(value), null, 2);
}
