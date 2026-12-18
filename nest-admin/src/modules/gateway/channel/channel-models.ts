import { BusinessException } from '~/common/exceptions/biz.exception'
import { NewapiEndpoint } from '../gateway.constant'
import { NewapiClientService } from '../lib/newapi-client.service'

/** Fetch every channel, including installations where the engine caps page size. */
export async function allGatewayChannels(client: NewapiClientService): Promise<any[]> {
  const channels = new Map<number, any>()
  for (let page = 1; page <= 1000; page++) {
    const data = await client.get<any>(NewapiEndpoint.channelList, { p: page, page_size: 100 })
    if (!Array.isArray(data?.items))
      throw new BusinessException('5002:渠道列表格式不正确')
    const before = channels.size
    for (const channel of data.items) channels.set(Number(channel.id), channel)
    const total = Number(data.total)
    if (Number.isFinite(total) && total >= 0) {
      if (channels.size >= total)
        return [...channels.values()]
    }
    else if (data.items.length < 100) {
      return [...channels.values()]
    }
    if (channels.size === before)
      throw new BusinessException('5002:渠道分页未能读取完整列表，请重试')
  }
  throw new BusinessException('5002:渠道数量超过单次对账上限')
}

/** One publication drives both new-api routing names and the platform catalog. */
export function channelPublication(models: string | string[], rawMapping?: unknown, previousMappingNames: string[] = []) {
  let parsed: unknown = rawMapping || {}
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    }
    catch {
      throw new BusinessException('5002:模型映射必须是有效的 JSON 对象')
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new BusinessException('5002:模型映射必须是请求名到上游名的对象')

  const mapping: Record<string, string> = Object.create(null)
  for (const [key, value] of Object.entries(parsed)) {
    const name = key.trim()
    if (!name || typeof value !== 'string' || !value.trim() || /[,，\s]/.test(name) || /[,，\s]/.test(value.trim()))
      throw new BusinessException('5002:映射两端必须填写完整的模型名，且不能包含逗号或空白字符')
    if (Object.hasOwn(mapping, name))
      throw new BusinessException('5002:映射请求名不能重复')
    mapping[name] = value.trim()
  }

  const resolve = (name: string): string => {
    const seen = new Set<string>()
    let current = name
    while (Object.hasOwn(mapping, current) && mapping[current] !== current) {
      if (seen.has(current))
        throw new BusinessException('5002:模型映射不能形成循环')
      seen.add(current)
      current = mapping[current]
    }
    return current
  }
  for (const name of Object.keys(mapping)) resolve(name)

  const targets = new Set(Object.entries(mapping).filter(([name, upstream]) => name !== upstream).map(([, upstream]) => upstream))
  const roots = Object.keys(mapping).filter(name => !targets.has(name))
  const selected = (Array.isArray(models) ? models : String(models ?? '').split(/[,，\n]/)).map(name => name.trim()).filter(Boolean).filter(name => !previousMappingNames.includes(name) || Object.hasOwn(mapping, name))
  // A discovered upstream B is replaced by A. A named mapping (including B→B)
  // is an explicit publication; internal chain nodes are not published implicitly.
  const names = [...new Set([...selected.filter(name => !targets.has(name) || Object.hasOwn(mapping, name)), ...roots])]
  if (names.some(name => /[,，\s]/.test(name)))
    throw new BusinessException('5002:模型名称不能包含逗号或空白字符')

  const testModel = (name?: string): string => {
    if (!name?.trim())
      return ''
    const requested = name.trim()
    if (names.includes(requested))
      return requested
    const replacement = names.find(candidate => resolve(candidate) === resolve(requested))
    if (replacement)
      return replacement
    throw new BusinessException('5002:测试模型必须属于当前发布的模型清单')
  }
  return { names, mapping, resolve, testModel }
}
