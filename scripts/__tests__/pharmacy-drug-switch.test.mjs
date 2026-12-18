// 资料管理「切换药品」下拉选项的单测。
// 关键点：队列不一定包含当前药品（队列有上限、或该药品已流转到别的节点），
// 没有兜底时 Semi Select 找不到 label，触发区会直接显示药品 UUID。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const stateUrl = pathToFileURL(path.join(root, 'web-2/src/views/agent-app/pharmacy-drug-manager/pharmacy/pharmacy-state.mjs')).href
const { drugSwitchOptions, importDuplicateSummary } = await import(stateUrl)

const drug = (id, name) => ({ id, name })

test('当前药品不在队列里时补到选项最前，显示名字而不是 UUID', () => {
  const queue = [drug('a', '阿莫西林胶囊'), drug('b', '盐酸苯海拉明片')]
  const options = drugSwitchOptions(queue, drug('c', '感冒灵颗粒'))
  assert.deepEqual(options[0], { label: '感冒灵颗粒', value: 'c' })
  assert.equal(options.length, 3)
})

test('当前药品已在队列里时不重复插入', () => {
  const queue = [drug('a', '阿莫西林胶囊'), drug('b', '盐酸苯海拉明片')]
  const options = drugSwitchOptions(queue, drug('b', '盐酸苯海拉明片'))
  assert.deepEqual(options, [
    { label: '阿莫西林胶囊', value: 'a' },
    { label: '盐酸苯海拉明片', value: 'b' },
  ])
})

test('队列为空时也能只靠当前药品渲染出名字', () => {
  assert.deepEqual(drugSwitchOptions([], drug('b', '盐酸苯海拉明片')), [
    { label: '盐酸苯海拉明片', value: 'b' },
  ])
})

test('没有当前药品时原样返回队列选项', () => {
  const queue = [drug('a', '阿莫西林胶囊')]
  assert.deepEqual(drugSwitchOptions(queue, null), [{ label: '阿莫西林胶囊', value: 'a' }])
  assert.deepEqual(drugSwitchOptions(null, null), [])
})

test('同名不同厂商靠 label 区分，输入厂商能被搜到', () => {
  const queue = [
    { id: 'a', name: '碳酸镧咀嚼片', manufacturer: '湖南某制药有限公司' },
    { id: 'b', name: '碳酸镧咀嚼片', manufacturer: '江苏某制药有限公司' },
  ]
  const options = drugSwitchOptions(queue, null)
  assert.deepEqual(options.map(option => option.label), [
    '碳酸镧咀嚼片 · 湖南某制药有限公司',
    '碳酸镧咀嚼片 · 江苏某制药有限公司',
  ])
  assert.deepEqual(options.map(option => option.value), ['a', 'b'])
})

test('没有厂商时只显示名称，不留下空的间隔号', () => {
  const options = drugSwitchOptions([{ id: 'a', name: '阿莫西林胶囊' }], null)
  assert.deepEqual(options, [{ label: '阿莫西林胶囊', value: 'a' }])
})

test('当前药品兜底项同样带厂商', () => {
  const options = drugSwitchOptions([], { id: 'c', name: '碳酸镧咀嚼片', manufacturer: '湖南某制药有限公司' })
  assert.deepEqual(options, [{ label: '碳酸镧咀嚼片 · 湖南某制药有限公司', value: 'c' }])
})

test('导入查重摘要：3 个以内全列出', () => {
  assert.equal(importDuplicateSummary(['a.pdf', 'b.pdf']), 'a.pdf、b.pdf')
  assert.equal(importDuplicateSummary([]), '')
})

test('导入查重摘要：超过 3 个用「等 N 个」收尾', () => {
  const names = ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf', 'e.pdf']
  assert.equal(importDuplicateSummary(names), 'a.pdf、b.pdf、c.pdf 等 5 个')
})
