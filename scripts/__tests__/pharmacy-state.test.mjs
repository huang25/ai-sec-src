// 药品导入前端筛选（pharmacy-state.mjs）的纯函数单测。
// 不走 pharmacy-web2.test.mjs 的 Vue 加载链：那条链路当前撞 ant-design 假实现，
// 与这里要验的判定逻辑无关。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const stateUrl = pathToFileURL(path.join(root, 'web-2/src/views/agent-app/pharmacy-drug-manager/pharmacy/pharmacy-state.mjs')).href
const { acceptFiles, IMPORT_FILE_LIMIT, IMPORT_TOTAL_LIMIT, materialsDrugOf, tabCountPatch } = await import(stateUrl)

const pdf = (name, size = 1024) => ({ name, size })

test('文件数上限与后端一致：超出的进拒绝列表，前 50 个保留', () => {
  assert.equal(IMPORT_FILE_LIMIT, 50)
  const files = Array.from({ length: IMPORT_FILE_LIMIT + 2 }, (_, index) => pdf(`p-${index}.pdf`))
  const { accepted, rejected } = acceptFiles(files)
  assert.equal(accepted.length, IMPORT_FILE_LIMIT)
  assert.equal(rejected.length, 2)
  assert.equal(rejected[0].reason, `单次最多导入 ${IMPORT_FILE_LIMIT} 个文件，请分批导入`)
})

test('文件数刚好等于上限时全部放行', () => {
  const files = Array.from({ length: IMPORT_FILE_LIMIT }, (_, index) => pdf(`p-${index}.pdf`))
  const { accepted, rejected } = acceptFiles(files)
  assert.equal(accepted.length, IMPORT_FILE_LIMIT)
  assert.deepEqual(rejected, [])
})

test('被拒绝的文件不占文件数名额，也不计入总量', () => {
  const files = [
    { name: '图片.jpg', size: 1024 },
    ...Array.from({ length: IMPORT_FILE_LIMIT }, (_, index) => pdf(`p-${index}.pdf`)),
  ]
  const { accepted, rejected } = acceptFiles(files)
  assert.equal(accepted.length, IMPORT_FILE_LIMIT)
  assert.equal(rejected.length, 1)
  assert.equal(rejected[0].reason, '仅支持 PDF 文件')
})

test('原有的类型、单文件大小、总量判定不受影响', () => {
  assert.equal(acceptFiles([pdf('a.txt')]).rejected[0].reason, '仅支持 PDF 文件')
  assert.equal(acceptFiles([{ name: 'a.pdf', size: 0 }]).rejected[0].reason, '文件为空')
  assert.equal(acceptFiles([pdf('a.pdf', 21 * 1024 * 1024)]).rejected[0].reason, '单文件上限 20 MB')
  // 25 × 20 MB 刚好等于总量上限；第 26 个才触发总量拒绝（文件数 26 < 50，不会先撞数量上限）
  const overflow = acceptFiles(Array.from({ length: 26 }, (_, index) => pdf(`p-${index}.pdf`, 20 * 1024 * 1024)))
  assert.equal(overflow.accepted.length, Math.floor(IMPORT_TOTAL_LIMIT / (20 * 1024 * 1024)))
  assert.equal(overflow.rejected.length, 1)
  assert.equal(overflow.rejected[0].reason, '单次总量上限 500 MB，请分批导入')
})

// 回归：资料队列只装「待核对」口径的药品，已入库/已流转的药品不在队列里。
// 只查队列会让这些行的「资料管理」点开无反应，所以点进来的行必须优先。
test('资料管理：点进来的行即使不在队列里也能打开', () => {
  const stored = { id: 'stored-1', name: '已入库药品', status: '已识别' }
  const queued = { id: 'pending-1', name: '待核对药品', status: '已识别' }
  assert.deepEqual(materialsDrugOf(stored, [queued], 'stored-1'), stored)
  assert.deepEqual(materialsDrugOf(null, [queued], 'pending-1'), queued)
  assert.equal(materialsDrugOf(null, [queued], 'stored-1'), null)
  // 关闭资料页后 drugId 为空，此时不应回落到队列里的第一个
  assert.equal(materialsDrugOf(null, [queued], ''), null)
  assert.equal(materialsDrugOf(undefined, undefined, 'pending-1'), null)
})

// 回归：角标只在「无筛选」时用列表 total 校正。带筛选的 total 是筛选后的条数，
// 拿它回写会把角标算小（例如搜索 0 条却把角标改成 0）。
test('角标回写：无筛选时用列表总数校正当前 TAB', () => {
  assert.deepEqual(tabCountPatch('reviewed', { keyword: '', status: 'all', node: 'all' }, 3), { reviewed: 3 })
  // 只有过滤字段缺省（或为空白搜索词）时也算无筛选
  assert.deepEqual(tabCountPatch('pending', { keyword: '   ' }, 0), { pending: 0 })
  assert.deepEqual(tabCountPatch('pending', {}, 17), { pending: 17 })
  // 只回写传入的 TAB，其它角标由调用方保留
  assert.deepEqual(Object.keys(tabCountPatch('pending', {}, 17)), ['pending'])
})

test('角标回写：带搜索/状态/节点筛选或 total 异常时不回写', () => {
  assert.equal(tabCountPatch('reviewed', { keyword: 'jjj', status: 'all', node: 'all' }, 0), null)
  assert.equal(tabCountPatch('pending', { status: '识别失败' }, 2), null)
  assert.equal(tabCountPatch('toStore', { node: 'goods' }, 5), null)
  assert.equal(tabCountPatch('', {}, 3), null)
  assert.equal(tabCountPatch(null, {}, 3), null)
  assert.equal(tabCountPatch('pending', {}, undefined), null)
  assert.equal(tabCountPatch('pending', {}, -1), null)
})

