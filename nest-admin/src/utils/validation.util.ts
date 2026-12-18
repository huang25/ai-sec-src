/**
 * 校验消息中文化兜底。
 *
 * DTO 上显式写了 message 的字段用自己的文案；没写的字段会落到 class-validator
 * 的英文默认消息（如 `username must be longer than or equal to 4 characters`），
 * 这里按约束类型 + 字段名统一转成中文，避免逐个 DTO 补 message 时遗漏。
 */

const FIELD_LABELS: Record<string, string> = {
  username: '用户名',
  password: '密码',
  oldPassword: '旧密码',
  newPassword: '新密码',
  captchaId: '验证码标识',
  verifyCode: '验证码',
  accessToken: '临时令牌',
  roleIds: '角色',
  deptId: '归属大区',
  nickname: '昵称',
  email: '邮箱',
  phone: '手机号',
  qq: 'QQ 号',
  remark: '备注',
  status: '状态',
  avatar: '头像',
  page: '页码',
  pageSize: '每页条数',
  field: '排序字段',
  order: '排序方向',
  name: '名称',
  description: '说明',
  title: '标题',
  type: '类型',
  value: '值',
  key: '键名',
  code: '编码',
  path: '路径',
  config: '连接配置',
  allowedTools: '允许工具',
  egressAllowlist: '出网名单',
  configVersion: '配置版本',
  callMode: '调用方式',
  baseUrl: '服务地址',
  mcpEndpoint: 'MCP 地址',
  mcpTransport: '传输方式',
  timeoutMs: '超时时间',
  definition: '工作流定义',
  systemPrompt: '系统提示词',
  task: '任务内容',
  workflow: '工作流',
  idempotency_key: '幂等键',
  resource_ids: '输入文件',
  allow_output_export: '输出导出开关',
  sandbox: '沙箱配置',
  skills: '技能',
  tools: '内置工具',
  mcpServers: 'MCP 服务',
  externalSystems: '外部系统',
  mounts: '挂载',
  icon: '图标',
  parentId: '上级',
  id: 'ID',
  ids: 'ID 列表',
  file: '文件',
  account: '账号',
  width: '宽度',
  height: '高度',
  lang: '语言',
}

const ENGLISH_DEFAULT = /must |should not /i

function labelOf(property: string) {
  const key = property.split('.').pop() || property
  return FIELD_LABELS[key] || key
}

export function localizeValidationMessage(rule: string, raw: string, property: string): string {
  if (!ENGLISH_DEFAULT.test(raw))
    return raw

  const label = labelOf(property)
  const number = (pattern: RegExp) => raw.match(pattern)?.[1] || ''

  switch (rule) {
    case 'isString':
      return `${label}必须是字符串`
    case 'isNotEmpty':
    case 'isDefined':
      return `${label}不能为空`
    case 'isInt':
      return `${label}必须是整数`
    case 'isNumber':
      return `${label}必须是数字`
    case 'isBoolean':
      return `${label}必须是布尔值`
    case 'isArray':
      return `${label}必须是数组`
    case 'arrayNotEmpty':
      return `${label}不能为空`
    case 'arrayMinSize':
      return `${label}至少需要 ${number(/at least (\d+)/)} 项`
    case 'arrayMaxSize':
      return `${label}最多 ${number(/no more than (\d+)/)} 项`
    case 'minLength':
      return `${label}长度不能少于 ${number(/equal to (\d+)/)} 个字符`
    case 'maxLength':
      return `${label}长度不能超过 ${number(/equal to (\d+)/)} 个字符`
    case 'isLength':
    case 'length': {
      const min = number(/longer than or equal to (\d+)/)
      const max = number(/shorter than or equal to (\d+)/)
      if (min !== '' && max !== '')
        return `${label}长度需为 ${min}–${max} 个字符`
      if (max !== '')
        return `${label}长度不能超过 ${max} 个字符`
      if (min !== '')
        return `${label}长度不能少于 ${min} 个字符`
      return `${label}长度不符合要求`
    }
    case 'matches':
    case 'isEmail':
    case 'isMobilePhone':
    case 'isUUID':
      return `${label}格式不正确`
    case 'isEnum':
    case 'isIn':
      return `${label}取值不合法`
    case 'min':
      return `${label}不能小于 ${number(/not be less than (-?\d+)/)}`
    case 'max':
      return `${label}不能大于 ${number(/not be greater than (-?\d+)/)}`
    case 'isPositive':
      return `${label}必须是正数`
    case 'isUrl':
      return `${label}必须是合法的链接`
    case 'isDate':
    case 'isISO8601':
      return `${label}必须是合法日期`
    case 'isObject':
      return `${label}必须是对象`
    default:
      return raw
  }
}
