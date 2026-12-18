/**
 * 首营资料表单 Schema 运行时（纯函数，无 Vue 依赖）。
 *
 * 职责：
 *   1. validateSchema      —— schema 合法性（类型、选项、引用、依赖成环）
 *   2. resolveForm         —— 联动求值：可见 / 禁用 / 必填 / 选项 / 值，输出快照
 *   3. loadRemoteOptions   —— 远程选项加载（模板变量注入 + 缓存），注入后交给 resolveForm
 *   4. toSchemaForm        —— 编译成 web-2 现有 SchemaForm 的 FormSchema[]
 *   5. documentFromDraft   —— draft.json 抽取结果 → 表单值 + 溯源元数据
 *
 * 设计说明见 docs/药房药品管理-表单Schema设计-V0.1.md。
 */

export const SCHEMA_ID = 'form.v1'
export const FIELD_TYPES = ['input', 'inputNumber', 'radio', 'checkbox', 'select', 'switch']

const OPTION_TYPES = ['radio', 'checkbox', 'select']
const EFFECTS = ['options', 'visible', 'disabled', 'required', 'value', 'clear', 'props', 'validate']
const COMPONENTS = {
  input: 'Input',
  inputNumber: 'InputNumber',
  radio: 'RadioGroup',
  checkbox: 'CheckboxGroup',
  select: 'Select',
  switch: 'Switch',
}
const TEMPLATE_RE = /\$\{(values|ctx)\.([\w.]+)\}/g

/** 收敛上限：联动链最长 4 段，超过视为规则互相拉扯。 */
const MAX_PASSES = 4

// ---- 基础工具 -----------------------------------------------------------

function byOrder(a, b) {
  return (a.order ?? 0) - (b.order ?? 0)
}

function sameValue(a, b) {
  return a === b || (Number.isNaN(a) && Number.isNaN(b))
}

function toArray(value) {
  if (Array.isArray(value)) {
    return value
  }
  if (value === undefined || value === null || value === '') {
    return []
  }
  return String(value).split(/[、,，;；\s]+/).filter(Boolean)
}

function toNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  const matched = String(value ?? '').match(/-?\d+(?:\.\d+)?/)
  return matched ? Number(matched[0]) : null
}

function toBoolean(value) {
  if (typeof value === 'boolean') {
    return value
  }
  return ['1', 'true', 'yes', 'y', '是', '有'].includes(String(value ?? '').trim().toLowerCase())
}

function isEmptyValue(value) {
  if (Array.isArray(value)) {
    return value.length === 0
  }
  if (typeof value === 'string') {
    return value.trim() === ''
  }
  return value === undefined || value === null
}

function pickPath(target, path) {
  if (!path) {
    return target
  }
  return path.split('.').reduce((acc, key) => (acc === undefined || acc === null ? acc : acc[key]), target)
}

function fillObject(target, values, ctx) {
  if (!target || typeof target !== 'object') {
    return target
  }
  const result = {}
  for (const [key, value] of Object.entries(target)) {
    if (typeof value === 'string') {
      result[key] = fillTemplate(value, values, ctx)
    }
    else if (value && typeof value === 'object') {
      result[key] = fillObject(value, values, ctx)
    }
    else {
      result[key] = value
    }
  }
  return result
}

/** 把 `${values.xxx}` / `${ctx.tenantId}` 替换成当前值，供远程 options 的 url/params 使用。 */
export function fillTemplate(template, values = {}, ctx = {}) {
  if (typeof template !== 'string') {
    return template
  }
  return template.replace(TEMPLATE_RE, (_match, scope, path) => {
    const source = scope === 'ctx' ? ctx : values
    const found = pickPath(source, path)
    return found === undefined || found === null ? '' : String(found)
  })
}

// ---- 取值归一 -----------------------------------------------------------

/** 隐藏字段 / clear 效果的「空值」：多选为 []，开关为 false，其余为 null。 */
export function emptyValue(field) {
  if (field.type === 'checkbox') {
    return []
  }
  if (field.type === 'switch') {
    return false
  }
  return null
}

/**
 * 按字段类型把原始值（OCR 文本、接口字符串、用户输入）归一成该类型的值。
 * OCR 常见形态：有效期 "24 个月" → 24；处方药 "是" → true；多选 "A、B" → ['A','B']。
 */
export function normalizeValue(field, raw) {
  if (raw === undefined || raw === null || raw === '') {
    return field.type === 'switch' ? false : emptyValue(field)
  }

  switch (field.type) {
    case 'checkbox':
      return toArray(raw)
    case 'switch':
      return toBoolean(raw)
    case 'inputNumber':
      return toNumber(raw)
    default:
      return raw
  }
}

// ---- 条件求值 -----------------------------------------------------------

function conditionFields(condition, acc = []) {
  if (!condition) {
    return acc
  }
  if (Array.isArray(condition.all)) {
    condition.all.forEach(item => conditionFields(item, acc))
  }
  else if (Array.isArray(condition.any)) {
    condition.any.forEach(item => conditionFields(item, acc))
  }
  else if (condition.not) {
    conditionFields(condition.not, acc)
  }
  else if (condition.field) {
    acc.push(condition.field)
  }
  return acc
}

function matchOperator(operator, actual, expected) {
  const expectedList = toArray(expected)
  switch (operator) {
    case 'eq':
      return sameValue(actual, expected)
    case 'ne':
      return !sameValue(actual, expected)
    case 'in':
      return toArray(actual).some(item => expectedList.some(target => sameValue(item, target)))
    case 'notIn':
      return !toArray(actual).some(item => expectedList.some(target => sameValue(item, target)))
    case 'empty':
      return isEmptyValue(actual)
    case 'notEmpty':
      return !isEmptyValue(actual)
    case 'gt':
      return Number(actual) > Number(expected)
    case 'gte':
      return Number(actual) >= Number(expected)
    case 'lt':
      return Number(actual) < Number(expected)
    case 'lte':
      return Number(actual) <= Number(expected)
    case 'between':
      return Array.isArray(expected) && expected.length === 2
        && Number(actual) >= Number(expected[0]) && Number(actual) <= Number(expected[1])
    case 'like':
      return String(actual ?? '').includes(String(expected ?? ''))
    default:
      return false
  }
}

/** 条件树：{ field, operator, value } 叶子，或 { all | any | not } 组合。 */
export function matchCondition(condition, values = {}) {
  if (!condition) {
    return true
  }
  if (Array.isArray(condition.all)) {
    return condition.all.every(item => matchCondition(item, values))
  }
  if (Array.isArray(condition.any)) {
    return condition.any.some(item => matchCondition(item, values))
  }
  if (condition.not) {
    return !matchCondition(condition.not, values)
  }
  return matchOperator(condition.operator || 'eq', values[condition.field], condition.value)
}

// ---- 联动求值 -----------------------------------------------------------

function baseOptionItems(field, remoteOptions) {
  const options = field.options
  if (!options) {
    return null
  }
  if (options.source === 'remote') {
    const loaded = remoteOptions[field.code]
    return { items: loaded || options.fallback || [], pending: !loaded }
  }
  return { items: options.items || [], pending: false }
}

function applyOptionEffect(state, effect) {
  const values = toArray(effect.values)
  switch (effect.mode) {
    case 'reset':
      state.options = (state.baseItems || []).map(item => ({ ...item }))
      state.pending = state.basePending
      break
    case 'replace':
      state.options = (effect.items || []).map(item => ({ ...item }))
      state.pending = false
      break
    case 'remote':
      state.remote = effect.remote || null
      state.options = []
      state.pending = true
      break
    case 'include':
      state.options = (state.options || []).filter(item => values.some(value => sameValue(value, item.value)))
      break
    case 'exclude':
      state.options = (state.options || []).filter(item => !values.some(value => sameValue(value, item.value)))
      break
    default:
      break
  }
}

function applyEffects(effects, rule, states, work) {
  for (const effect of effects || []) {
    const state = states.get(effect.target)
    if (!state) {
      continue
    }
    switch (effect.effect) {
      case 'visible':
        state.visible = !!effect.value
        break
      case 'disabled':
        state.disabled = !!effect.value
        break
      case 'required':
        state.required = !!effect.value
        break
      case 'value':
        work[effect.target] = effect.value
        state.value = effect.value
        break
      case 'clear':
        work[effect.target] = emptyValue({ type: state.type })
        state.value = work[effect.target]
        break
      case 'props':
        state.props = { ...state.props, ...(effect.patch || {}) }
        break
      case 'validate':
        state.rules = [...state.rules, ...(effect.rules || [])]
        break
      case 'options':
        applyOptionEffect(state, effect)
        break
      default:
        break
    }
    if (rule.id && !state.by.includes(rule.id)) {
      state.by.push(rule.id)
    }
  }
}

/**
 * 平台编码字段（剂型 0342 这类）：候选集里没有当前值、但字段带了中文名（draft 的 value_label）时，
 * 补一条「中文名 + 原值」的选项——页面按中文展示，提交值仍是编码。
 * 补不上就保持原样（回退显示裸编码），不猜、不改值。
 */
function withValueLabel(state, valueLabel) {
  if (!valueLabel || state.value === null || state.value === undefined || state.value === '')
    return
  if (!state.options || !state.options.length)
    return
  if (state.options.some(item => sameValue(item.value, state.value)))
    return
  state.options = [...state.options, { label: String(valueLabel), value: state.value }]
}

function computePass(schema, values, remoteOptions) {
  const fields = (schema.fields || []).slice().sort(byOrder)
  const states = new Map()
  const work = { ...values }

  for (const field of fields) {
    const base = baseOptionItems(field, remoteOptions)
    const state = {
      code: field.code,
      label: field.label,
      type: field.type,
      group: field.group,
      order: field.order ?? 0,
      span: field.span ?? 12,
      help: field.help,
      placeholder: field.placeholder,
      value: work[field.code],
      visible: true,
      disabled: !!field.readonly,
      required: !!field.required,
      props: { ...(field.props || {}) },
      rules: [...(field.rules || [])],
      options: base ? base.items : null,
      baseItems: base ? base.items : null,
      basePending: base ? base.pending : false,
      pending: base ? base.pending : false,
      remote: field.options?.source === 'remote' ? field.options.remote || null : null,
      by: [],
    }
    withValueLabel(state, field.valueLabel)
    states.set(field.code, state)
  }

  const linkages = (schema.linkages || []).slice().sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
  for (const rule of linkages) {
    const hit = matchCondition(rule.when, work)
    applyEffects(hit ? rule.then : rule.otherwise, rule, states, work)
  }

  return { states, work }
}

function note(notices, state, type) {
  const key = `${state.code}:${type}`
  if (notices.has(key)) {
    return
  }
  notices.set(key, { code: state.code, label: state.label, type, rules: [...state.by] })
}

function reconcile(states, values, policy, notices) {
  const next = { ...values }

  for (const state of states.values()) {
    const field = { type: state.type }
    if (!state.visible) {
      if (policy.pruneHidden) {
        next[state.code] = emptyValue(field)
        note(notices, state, 'hidden')
      }
      continue
    }
    // 远程选项尚未返回时不做清空，避免把用户已填值冲掉
    if (!state.options || state.pending) {
      continue
    }

    const allowed = state.options.map(item => item.value)
    if (state.type === 'checkbox') {
      const current = toArray(next[state.code])
      const kept = current.filter(item => allowed.some(value => sameValue(value, item)))
      if (kept.length !== current.length) {
        note(notices, state, 'narrowed')
      }
      next[state.code] = kept
      continue
    }

    const value = next[state.code]
    if (value === null || value === undefined || allowed.some(item => sameValue(item, value))) {
      continue
    }

    if (policy.invalidValue === 'clear') {
      next[state.code] = emptyValue(field)
      note(notices, state, 'cleared')
    }
    else if (policy.invalidValue === 'error') {
      note(notices, state, 'invalid')
    }
    else {
      note(notices, state, 'kept')
    }
  }

  return next
}

/**
 * 求值一次表单：返回字段快照（可见性/禁用/必填/选项/校验）、联动收敛后的值与被清空项。
 *
 * @param {object} schema 表单定义
 * @param {Record<string, any>} values 当前值
 * @param {{ remoteOptions?: Record<string, any[]>, policy?: object }} [options]
 */
export function resolveForm(schema, values = {}, options = {}) {
  const remoteOptions = options.remoteOptions || {}
  const policy = {
    invalidValue: 'clear',
    pruneHidden: true,
    ...(schema.valuePolicy || {}),
    ...(options.policy || {}),
  }
  const fields = (schema.fields || []).slice().sort(byOrder)
  const notices = new Map()

  let work = {}
  for (const field of fields) {
    work[field.code] = normalizeValue(field, values[field.code] === undefined ? field.defaultValue : values[field.code])
  }

  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const { states, work: forced } = computePass(schema, work, remoteOptions)
    const next = reconcile(states, forced, policy, notices)
    const stable = JSON.stringify(next) === JSON.stringify(work)
    work = next
    if (stable) {
      break
    }
  }

  const { states } = computePass(schema, work, remoteOptions)
  const snapshot = [...states.values()].sort((a, b) => a.order - b.order)

  return {
    fields: snapshot,
    values: work,
    notices: [...notices.values()],
    pendingRemote: snapshot.filter(state => state.pending && state.remote).map(state => state.code),
  }
}

// ---- 远程选项 -----------------------------------------------------------

function normalizeOptionList(list, remote = {}) {
  if (!Array.isArray(list)) {
    return []
  }
  const labelKey = remote.labelKey || 'label'
  const valueKey = remote.valueKey || 'value'
  return list.map((item) => {
    const option = {
      label: String(item?.[labelKey] ?? item?.label ?? item?.[valueKey] ?? ''),
      value: item?.[valueKey] ?? item?.value,
    }
    if (item?.disabled) {
      option.disabled = true
    }
    if (remote.childrenKey && Array.isArray(item?.[remote.childrenKey])) {
      option.children = normalizeOptionList(item[remote.childrenKey], remote)
    }
    return option
  })
}

/**
 * 加载所有远程选项字段。fetcher 由调用方注入（前端可包一层 axios，测试里可传假实现）。
 *
 * @param {{ schema: object, values?: object, fetcher: Function, ctx?: object, cache?: Map }} input
 */
export async function loadRemoteOptions(input) {
  const { schema, values = {}, fetcher, ctx = {}, cache = new Map() } = input
  if (typeof fetcher !== 'function') {
    throw new TypeError('loadRemoteOptions 需要传入 fetcher(url, { method, params, body })')
  }

  const result = {}
  const jobs = []

  for (const field of schema.fields || []) {
    const options = field.options
    if (options?.source !== 'remote' || !options.remote) {
      continue
    }
    const cacheKey = fillTemplate(options.cacheKey || field.code, values, ctx) || field.code
    if (cache.has(cacheKey)) {
      result[field.code] = cache.get(cacheKey)
      continue
    }
    const request = {
      method: options.remote.method || 'GET',
      params: fillObject(options.remote.params, values, ctx),
      body: fillObject(options.remote.body, values, ctx),
    }
    jobs.push((async () => {
      const payload = await fetcher(options.remote.url, request)
      const picked = pickPath(payload, options.remote.path)
      // 接口为分页结构（{ items, total }）时取 items，path 写 data / data.items 均可命中列表
      const list = Array.isArray(picked) ? picked : Array.isArray(picked?.items) ? picked.items : picked
      const items = normalizeOptionList(list, options.remote)
      cache.set(cacheKey, items)
      result[field.code] = items
    })())
  }

  await Promise.all(jobs)
  return result
}

// ---- 编译到 SchemaForm --------------------------------------------------

function pickComponent(state) {
  if (state.type !== 'input') {
    return COMPONENTS[state.type] || 'Input'
  }
  if (state.props.textarea) {
    return 'InputTextArea'
  }
  if (state.props.password) {
    return 'InputPassword'
  }
  return COMPONENTS.input
}

/**
 * 把 resolveForm 的快照编译成 web-2 SchemaForm 的 FormSchema[]。
 * vShow / dynamicDisabled 是快照闭包：值变化后重新 resolveForm + 重新编译即可。
 */
export function toSchemaForm(resolved) {
  return (resolved.fields || []).map((state) => {
    const { textarea: _textarea, password: _password, ...rest } = state.props
    const componentProps = { ...rest }
    if (state.placeholder) {
      componentProps.placeholder = state.placeholder
    }
    if (state.options) {
      componentProps.options = state.options.map(item => ({
        label: item.label,
        value: item.value,
        disabled: !!item.disabled,
      }))
    }
    return {
      field: state.code,
      label: state.label,
      component: pickComponent(state),
      defaultValue: state.value,
      componentProps,
      required: state.required,
      rules: state.rules,
      helpMessage: state.help,
      vShow: () => state.visible,
      dynamicDisabled: () => state.disabled,
      colProps: { span: state.span },
    }
  })
}

// ---- draft.json 映射 ----------------------------------------------------

/**
 * 把 draft.json（ocr 抽取结果）映射成表单文档：值、溯源元数据、OCR 证据。
 * 字段匹配顺序：label / code / ocr.aliases，都匹配不到计入 unmapped。
 */
export function documentFromDraft(draft, schema) {
  const fields = (schema.fields || []).slice().sort(byOrder)
  const aliasMap = new Map()
  for (const field of fields) {
    const names = [field.label, field.code, ...(field.ocr?.aliases || [])].filter(Boolean)
    for (const name of names) {
      if (!aliasMap.has(name)) {
        aliasMap.set(name, field)
      }
    }
  }

  const values = {}
  const meta = {}
  const ocr = {}
  for (const field of fields) {
    values[field.code] = normalizeValue(field, field.defaultValue)
    meta[field.code] = { source: 'empty', edited: false }
  }

  const unmapped = []
  for (const entry of draft?.fields || []) {
    const field = aliasMap.get(entry.field)
    if (!field) {
      unmapped.push(entry.field)
      continue
    }
    const empty = entry.value === undefined || entry.value === null || entry.value === ''
    values[field.code] = normalizeValue(field, entry.value)
    meta[field.code] = { source: empty ? 'empty' : 'ocr', edited: false }
    ocr[field.code] = {
      field: entry.field,
      page: entry.page ?? null,
      bbox_norm: entry.bbox_norm ?? null,
      method: entry.method ?? null,
      from_spec_page: !!entry.from_spec_page,
      status: entry.status || 'missing',
    }
  }

  return {
    schemaKey: schema.key,
    schemaVersion: schema.version,
    values,
    meta,
    ocr,
    unmapped,
  }
}

// ---- schema 校验 --------------------------------------------------------

function addEdge(edges, from, to) {
  if (!edges.has(from)) {
    edges.set(from, new Set())
  }
  edges.get(from).add(to)
}

function findCycle(edges) {
  const visiting = new Set()
  const visited = new Set()

  function walk(node, trail) {
    if (visiting.has(node)) {
      return [...trail, node]
    }
    if (visited.has(node)) {
      return null
    }
    visiting.add(node)
    for (const next of edges.get(node) || []) {
      const cycle = walk(next, [...trail, node])
      if (cycle) {
        return cycle
      }
    }
    visiting.delete(node)
    visited.add(node)
    return null
  }

  for (const node of edges.keys()) {
    const cycle = walk(node, [])
    if (cycle) {
      return cycle
    }
  }
  return null
}

/** 返回 { ok, errors }；errors 非空时不应渲染表单。 */
export function validateSchema(schema) {
  if (!schema || typeof schema !== 'object') {
    return { ok: false, errors: ['schema 不是对象'] }
  }

  const errors = []
  if (schema.schema !== SCHEMA_ID) {
    errors.push(`schema 标识应为 ${SCHEMA_ID}，实际为 ${schema.schema}`)
  }

  const fields = Array.isArray(schema.fields) ? schema.fields : []
  if (!fields.length) {
    errors.push('fields 不能为空')
  }

  const codes = new Set()
  for (const field of fields) {
    if (!field.code) {
      errors.push('存在缺少 code 的字段')
      continue
    }
    if (codes.has(field.code)) {
      errors.push(`字段 code 重复: ${field.code}`)
    }
    codes.add(field.code)
  }

  const groupCodes = new Set((schema.groups || []).map(group => group.code))
  const edges = new Map()

  for (const field of fields) {
    if (!field.code) {
      continue
    }
    if (!FIELD_TYPES.includes(field.type)) {
      errors.push(`字段 ${field.code} 的 type 非法: ${field.type}`)
    }
    if (field.group && groupCodes.size && !groupCodes.has(field.group)) {
      errors.push(`字段 ${field.code} 的 group 未定义: ${field.group}`)
    }

    const options = field.options
    if (OPTION_TYPES.includes(field.type)) {
      if (!options) {
        errors.push(`字段 ${field.code} 缺少 options`)
      }
      else if (options.source === 'remote' && !options.remote?.url) {
        errors.push(`字段 ${field.code} 的远程 options 缺少 url`)
      }
      else if (options.source !== 'remote' && !Array.isArray(options.items)) {
        errors.push(`字段 ${field.code} 的静态 options 缺少 items`)
      }
    }

    for (const dep of field.deps || []) {
      if (!codes.has(dep)) {
        errors.push(`字段 ${field.code} 依赖了不存在的字段: ${dep}`)
      }
      else {
        addEdge(edges, field.code, dep)
      }
    }
  }

  const ruleIds = new Set()
  for (const rule of schema.linkages || []) {
    if (!rule.id) {
      errors.push('存在缺少 id 的联动规则')
    }
    else if (ruleIds.has(rule.id)) {
      errors.push(`联动规则 id 重复: ${rule.id}`)
    }
    ruleIds.add(rule.id)

    const sources = conditionFields(rule.when)
    for (const source of sources) {
      if (!codes.has(source)) {
        errors.push(`规则 ${rule.id} 引用了不存在的字段: ${source}`)
      }
    }

    for (const effect of [...(rule.then || []), ...(rule.otherwise || [])]) {
      if (!EFFECTS.includes(effect.effect)) {
        errors.push(`规则 ${rule.id} 的 effect 非法: ${effect.effect}`)
      }
      if (!codes.has(effect.target)) {
        errors.push(`规则 ${rule.id} 的 target 不存在: ${effect.target}`)
        continue
      }
      if (effect.effect === 'options' && ['include', 'exclude'].includes(effect.mode)) {
        const target = fields.find(item => item.code === effect.target)
        const baseValues = (target?.options?.items || target?.options?.fallback || []).map(item => item.value)
        for (const value of toArray(effect.values)) {
          if (baseValues.length && !baseValues.some(item => sameValue(item, value))) {
            errors.push(`规则 ${rule.id} 的选项值不在 ${effect.target} 的基础选项内: ${value}`)
          }
        }
      }
      for (const source of sources) {
        addEdge(edges, effect.target, source)
      }
    }
  }

  const cycle = findCycle(edges)
  if (cycle) {
    errors.push(`字段依赖成环: ${cycle.join(' -> ')}`)
  }

  return { ok: errors.length === 0, errors }
}
