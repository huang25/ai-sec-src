/**
 * 表单 Schema 运行时单测：node --test compile-schema.test.mjs
 * 覆盖：schema 校验、静态/远程选项、联动收窄与值清理、可见性裁剪、
 *       SchemaForm 编译、draft.json 映射与 OCR 文本归一。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- web-2 未接入 vitest，本文件用 node --test 运行
import { test } from 'node:test'
import {
  documentFromDraft,
  loadRemoteOptions,
  normalizeValue,
  resolveForm,
  toSchemaForm,
  validateSchema,
} from './compile-schema.mjs'

const schema = JSON.parse(readFileSync(new URL('./form-schema.json', import.meta.url), 'utf8'))

const fieldOf = (resolved, code) => resolved.fields.find(item => item.code === code)
const optionValues = state => state.options.map(item => item.value)
const schemaField = code => schema.fields.find(item => item.code === code)

test('form-schema.json 通过 schema 校验', () => {
  assert.deepEqual(validateSchema(schema).errors, [])
})

test('校验能拦截重复 code、非法 type 与依赖成环', () => {
  const duplicated = structuredClone(schema)
  duplicated.fields.push({ ...duplicated.fields[0] })
  assert.ok(validateSchema(duplicated).errors.some(error => error.includes('重复')))

  const illegalType = structuredClone(schema)
  illegalType.fields[0].type = 'textarea'
  assert.ok(validateSchema(illegalType).errors.some(error => error.includes('type 非法')))

  const cyclic = structuredClone(schema)
  cyclic.linkages.push({
    id: 'cyclic-rule',
    when: { field: 'drugCategory', operator: 'eq', value: 'A' },
    then: [{ target: 'productName', effect: 'props', patch: {} }],
  })
  assert.ok(validateSchema(cyclic).errors.some(error => error.includes('成环')))
})

test('静态选项直接可渲染，远程字段未加载时用 fallback 并标记 pending', () => {
  const resolved = resolveForm(schema, {})
  assert.deepEqual(optionValues(fieldOf(resolved, 'dosageForm')), ['胶囊剂', '片剂', '颗粒剂', '缓释胶囊', '注射剂'])
  assert.equal(fieldOf(resolved, 'drugCategory').type, 'radio')

  const storage = fieldOf(resolved, 'storage')
  assert.equal(storage.pending, true)
  assert.equal(storage.options.length, 4)
  assert.deepEqual(resolved.pendingRemote, ['storage'])

  const loaded = resolveForm(schema, {}, { remoteOptions: { storage: [{ label: '冷藏库', value: 'cold' }] } })
  assert.deepEqual(loaded.pendingRemote, [])
  assert.deepEqual(optionValues(fieldOf(loaded, 'storage')), ['cold'])
})

test('商品名称为 A 时药品分类只能选 B、C，其余情况恢复全集', () => {
  const narrowed = resolveForm(schema, { productName: 'A' })
  assert.deepEqual(optionValues(fieldOf(narrowed, 'drugCategory')), ['B', 'C'])

  const full = resolveForm(schema, { productName: '可尔生' })
  assert.deepEqual(optionValues(fieldOf(full, 'drugCategory')), ['A', 'B', 'C', 'D'])
})

test('选项收窄后失效值按策略清空，并记录被哪条规则清掉', () => {
  const cleared = resolveForm(schema, { productName: 'A', drugCategory: 'D' })
  assert.equal(cleared.values.drugCategory, null)
  const notice = cleared.notices.find(item => item.code === 'drugCategory')
  assert.equal(notice.type, 'cleared')
  assert.ok(notice.rules.includes('product-name-a-restrict-category'))

  const kept = resolveForm(schema, { productName: 'A', drugCategory: 'D' }, { policy: { invalidValue: 'keep' } })
  assert.equal(kept.values.drugCategory, 'D')
})

test('处方药联动批准文号必填，特殊管理药品反向锁定开关', () => {
  assert.equal(fieldOf(resolveForm(schema, { prescription: true }), 'approvalNo').required, true)
  assert.equal(fieldOf(resolveForm(schema, { prescription: false }), 'approvalNo').required, false)

  const special = resolveForm(schema, { specialCategories: ['麻醉药品'] })
  assert.equal(special.values.prescription, true)
  assert.equal(fieldOf(special, 'prescription').disabled, true)
  assert.equal(fieldOf(special, 'approvalNo').required, true)
})

test('条形码为空时追溯码小码仍可见、值不被清空（两种码制互不门控）', () => {
  const noBarcode = resolveForm(schema, { traceCode: 'T-1' })
  const field = fieldOf(noBarcode, 'traceCode')
  assert.equal(field.label, '追溯码小码')
  assert.equal(field.visible, true)
  assert.equal(noBarcode.values.traceCode, 'T-1')

  const withBarcode = resolveForm(schema, { barcode: '6901234567890', traceCode: 'T-1' })
  assert.equal(fieldOf(withBarcode, 'traceCode').visible, true)
  assert.equal(withBarcode.values.traceCode, 'T-1')
})

/** 剂型这类「值是平台编码」的字段：候选集只有码，中文字来自 draft 的 value_label */
const platformCodeSchema = (withLabel = true) => ({
  fields: [
    {
      code: 'dosageForm',
      label: '剂型',
      type: 'select',
      group: 'basic',
      options: { source: 'static', items: [{ label: '片剂', value: '0301' }] },
      ...(withLabel ? { valueLabel: '乳膏剂' } : {}),
    },
  ],
  linkages: [],
})

test('剂型值是平台编码时按 value_label 展示中文，提交值仍是编码', () => {
  const resolved = resolveForm(platformCodeSchema(), { dosageForm: '0342' })
  const field = fieldOf(resolved, 'dosageForm')
  assert.equal(resolved.values.dosageForm, '0342')
  assert.deepEqual(field.options.map(option => option.value), ['0301', '0342'])
  assert.equal(field.options.at(-1).label, '乳膏剂')
})

test('没有 value_label 时不补选项，非法值仍按策略清空（保持现状）', () => {
  const resolved = resolveForm(platformCodeSchema(false), { dosageForm: '0342' })
  assert.equal(resolved.values.dosageForm, null)
  assert.deepEqual(fieldOf(resolved, 'dosageForm').options.map(option => option.value), ['0301'])
})

test('远程选项按模板变量请求、按 path/labelKey 映射并复用缓存', async () => {
  const calls = []
  const fetcher = async (url, request) => {
    calls.push({ url, request })
    return { code: 0, data: [{ label: '阴凉库', value: 'cool' }, { label: '冷藏库', value: 'cold' }] }
  }
  const cache = new Map()
  const values = { drugCategory: 'B', dosageForm: '胶囊剂' }

  const options = await loadRemoteOptions({ schema, values, fetcher, cache })
  assert.deepEqual(options.storage.map(item => item.value), ['cool', 'cold'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/pharmacy/options/storage')
  assert.deepEqual(calls[0].request.params, { category: 'B', dosageForm: '胶囊剂' })

  const again = await loadRemoteOptions({ schema, values, fetcher, cache })
  assert.equal(calls.length, 1)
  assert.deepEqual(again.storage.map(item => item.value), ['cool', 'cold'])

  const narrowed = resolveForm(schema, { ...values, storage: 'room' }, { remoteOptions: options })
  assert.equal(narrowed.values.storage, null)
})

test('OCR 文本归一：有效期取数字、处方药取布尔、多选取数组', () => {
  assert.equal(normalizeValue(schemaField('shelfLife'), '24 个月'), 24)
  assert.equal(normalizeValue(schemaField('prescription'), '是'), true)
  assert.deepEqual(normalizeValue(schemaField('specialCategories'), '麻醉药品、精神药品'), ['麻醉药品', '精神药品'])
  assert.deepEqual(normalizeValue(schemaField('specialCategories'), null), [])
})

test('draft 抽取结果映射为值 + 溯源，未匹配标题进入 unmapped', () => {
  const draft = {
    schema: 'draft.v1',
    fields: [
      { field: '通用名称', value: '感冒灵胶囊', page: 1, bbox_norm: [0.1, 0.2, 0.3, 0.4], method: 'value', from_spec_page: true, status: 'ok' },
      { field: '有效期', value: '24 个月', page: 2, bbox_norm: null, method: 'manual_augment', from_spec_page: true, status: 'ok' },
      { field: '贮藏', value: null, page: null, bbox_norm: null, method: null, from_spec_page: false, status: 'missing' },
      { field: '未知字段', value: 'x', page: 1, bbox_norm: null, method: null, from_spec_page: false, status: 'ok' },
    ],
  }
  const doc = documentFromDraft(draft, schema)
  assert.equal(doc.values.genericName, '感冒灵胶囊')
  assert.equal(doc.values.shelfLife, 24)
  assert.equal(doc.meta.genericName.source, 'ocr')
  assert.equal(doc.meta.storage.source, 'empty')
  assert.deepEqual(doc.ocr.genericName.bbox_norm, [0.1, 0.2, 0.3, 0.4])
  assert.equal(doc.ocr.genericName.method, 'value')
  assert.deepEqual(doc.unmapped, ['未知字段'])
})

test('draft.json 的 23 个中文标题全部能映射到字段', () => {
  const titles = [
    '通用名称',
    '商品名称',
    '英文名称',
    '汉语拼音',
    '规格',
    '包装',
    '生产企业',
    '上市许可持有人',
    '注册地址',
    '生产地址',
    '电话号码',
    '批准文号',
    '有效期',
    '贮藏',
    '执行标准',
    '功能主治',
    '用法用量',
    '不良反应',
    '禁忌',
    '注意事项',
    '条形码',
    '追溯码',
    '剂型',
  ]
  const draft = {
    fields: titles.map(field => ({
      field,
      value: null,
      page: null,
      bbox_norm: null,
      method: null,
      from_spec_page: false,
      status: 'missing',
    })),
  }
  const doc = documentFromDraft(draft, schema)
  assert.deepEqual(doc.unmapped, [])
  assert.equal(Object.keys(doc.ocr).length, titles.length)
})

test('编译到 SchemaForm：六种类型映射到对应组件，私有标记不透传', () => {
  const resolved = resolveForm(schema, {})
  const compiled = toSchemaForm(resolved)
  const componentOf = code => compiled.find(item => item.field === code).component

  assert.equal(componentOf('genericName'), 'Input')
  assert.equal(componentOf('indications'), 'InputTextArea')
  assert.equal(componentOf('shelfLife'), 'InputNumber')
  assert.equal(componentOf('drugCategory'), 'RadioGroup')
  assert.equal(componentOf('specialCategories'), 'CheckboxGroup')
  assert.equal(componentOf('dosageForm'), 'Select')
  assert.equal(componentOf('prescription'), 'Switch')

  const traceCode = compiled.find(item => item.field === 'traceCode')
  assert.equal(traceCode.vShow(), true)

  const category = compiled.find(item => item.field === 'drugCategory')
  assert.equal(category.required, true)
  assert.deepEqual(category.componentProps.options.map(item => item.value), ['A', 'B', 'C', 'D'])

  const indications = compiled.find(item => item.field === 'indications')
  assert.equal('textarea' in indications.componentProps, false)
  assert.equal(indications.componentProps.rows, 4)
})
