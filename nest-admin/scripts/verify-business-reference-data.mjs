/**
 * 业务基础数据模块接口自测脚本（对着运行中的后端跑）。
 *
 * 覆盖：登录 → 导入 → 列表/详情 → 有效列 → 行编辑/删除 → 重导入（指纹口径）
 *      → 追加数据（重复拦截、列结构不一致拦截）→ 删除 → 验证历史路由退出 → 清理。
 *
 * 用法（后端已启动，且本机可直连 127.0.0.1）：
 *   DS_USER=<验收账号> DS_PASSWORD=<验收密码> DS_TOKEN=<GW_SERVICE_TOKENS 里 b-user 的值> \
 *   node nest-admin/scripts/verify-business-reference-data.mjs
 *
 * 环境变量：API_BASE（默认 http://127.0.0.1:7001/api）、DS_USER、DS_PASSWORD、
 *          DS_CALLER（默认 b-user）、DS_TOKEN（内部接口令牌，缺省时跳过内部用例）。
 */

import assert from 'node:assert/strict'

import { Client } from 'pg'
import XLSX from 'xlsx'

const API = process.env.API_BASE || 'http://127.0.0.1:7001/api'
const USER = process.env.DS_USER
const PASSWORD = process.env.DS_PASSWORD
const SERVICE_CALLER = process.env.DS_CALLER || 'b-user'
const SERVICE_TOKEN = process.env.DS_TOKEN || ''

if (!USER || !PASSWORD || !process.env.PGHOST || !process.env.PGDATABASE || !process.env.PGUSER)
  throw new Error('请提供独立验收账号，并确认 PGHOST、PGDATABASE、PGUSER 指向测试库')

const DB = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
}

let token = ''
let passed = 0
const createdSourceIds = []

function log(name, extra) {
  passed += 1
  console.log(`  ✓ ${name}${extra ? ` (${extra})` : ''}`)
}

function section(title) {
  console.log(`\n## ${title}`)
}

async function call(method, path, { body, headers, form } = {}) {
  const finalHeaders = { ...(headers || {}) }
  if (token)
    finalHeaders.Authorization = `Bearer ${token}`
  let payload
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  if (form)
    payload = form

  const response = await fetch(`${API}${path}`, { method, headers: finalHeaders, body: payload })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  }
  catch {
    json = { raw: text }
  }
  return { status: response.status, json, data: json?.data ?? json }
}

async function expectOk(method, path, options) {
  const result = await call(method, path, options)
  assert.ok(result.status >= 200 && result.status < 300, `${method} ${path} 期望 2xx，实际 ${result.status}: ${JSON.stringify(result.json)?.slice(0, 400)}`)
  return result.data
}

async function expectStatus(method, path, status, options) {
  const result = await call(method, path, options)
  assert.equal(result.status, status, `${method} ${path} 期望 ${status}，实际 ${result.status}: ${JSON.stringify(result.json)?.slice(0, 300)}`)
  return result.json
}

function buildFile(matrix, sheetName = 'Sheet1') {
  const sheet = XLSX.utils.aoa_to_sheet(matrix)
  const book = { SheetNames: [sheetName], Sheets: { [sheetName]: sheet } }
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })
}

function fileForm(buffer, fileName) {
  const form = new FormData()
  form.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName)
  return form
}

const HEADER = ['药品名称', '规格', '批准文号']

async function main() {
  section('0. 登录')
  const login = await call('POST', '/auth/login', { body: { username: USER, password: PASSWORD } })
  assert.equal(login.status, 201, `登录失败：${JSON.stringify(login.json)}`)
  token = login.data.token
  log('管理员登录')

  section('1. 导入新基础数据表')
  const v1File = buildFile([
    HEADER,
    ['阿莫西林胶囊', '0.25g', 'H00000001'],
    ['布洛芬缓释胶囊', '0.3g', 'H00000002'],
    ['维生素C片', '100mg', 'H00000003'],
  ])
  const created = await expectOk('POST', '/system/business-reference-data/import', {
    form: fileForm(v1File, `验收台账-${Date.now()}.xlsx`),
  })
  createdSourceIds.push(created.id)
  assert.equal(created.versionNo, undefined)
  assert.equal(created.rowCount, 3)
  log('导入生成当前数据', `列 ${created.columnCount} / 行 ${created.rowCount}`)

  section('2. 列表与详情')
  const list = await expectOk('GET', '/system/business-reference-data?page=1&pageSize=5')
  assert.ok(list.items.some(item => item.id === created.id))
  assert.equal(list.items.find(item => item.id === created.id).status, undefined, '列表不再返回下架状态')
  log('列表返回基础数据表', `共 ${list.total} 个`)

  const detail = await expectOk('GET', `/system/business-reference-data/${created.id}`)
  assert.equal(detail.columns.length, 3)
  assert.equal(detail.businessKeyColumnId, undefined, '业务键已下线')
  log('详情返回列定义')

  section('3. 有效列开关')
  const hiddenColumn = detail.columns.find(column => column.label === '批准文号')
  const columnsAfter = await expectOk('PATCH', `/system/business-reference-data/${created.id}/columns/${hiddenColumn.id}`, { body: { active: false } })
  const inactive = columnsAfter.find(column => column.id === hiddenColumn.id)
  assert.equal(inactive.active, false)
  assert.equal(columnsAfter[columnsAfter.length - 1].id, hiddenColumn.id, '无效列排在最后')
  log('取消有效列后排序靠后')

  const rowPage = await expectOk('GET', `/system/business-reference-data/${created.id}/rows?page=1&pageSize=10`)
  assert.equal(rowPage.items.length, 3)
  const firstRow = rowPage.items[0]
  assert.equal(firstRow.status, undefined, '行不再有下架状态')
  log('行列表可读')

  section('4. 单元格编辑与软删除')
  const nameColumn = detail.columns.find(column => column.label === '药品名称')
  await expectOk('PATCH', `/system/business-reference-data/${created.id}/rows/${firstRow.id}`, {
    body: { changes: { [nameColumn.id]: '阿莫西林胶囊(改)' } },
  })
  log('单元格修改落库')

  const targetRow = rowPage.items[1]
  const removed = await expectOk('DELETE', `/system/business-reference-data/${created.id}/rows/${targetRow.id}`)
  assert.equal(removed.deleted, true)
  const rowsAfterDelete = await expectOk('GET', `/system/business-reference-data/${created.id}/rows?page=1&pageSize=10`)
  assert.equal(rowsAfterDelete.items.length, 2, '软删除后管理侧不再返回')
  log('行软删除，管理侧过滤')

  section('5. 重新导入（指纹口径）')
  const v2File = buildFile([
    HEADER,
    ['阿莫西林胶囊(改)', '0.25g', 'H00000001'],
    ['维生素C片', '100mg', 'H00000003'],
    ['新药品', '5mg', 'H00000004'],
  ])
  const preview = await expectOk('POST', `/system/business-reference-data/${created.id}/import?dryRun=true`, {
    form: fileForm(v2File, '台账v2.xlsx'),
  })
  assert.equal(preview.summary.existing, 2, '原有行数按当前表计')
  assert.equal(preview.summary.duplicated, 2, '两行指纹一致')
  assert.equal(preview.summary.added, 1)
  assert.equal(preview.summary.removed, 0)
  log('重导入预览按指纹统计', `原有 ${preview.summary.existing} / 重复 ${preview.summary.duplicated} / 新增 ${preview.summary.added}`)

  const applied = await expectOk('POST', `/system/business-reference-data/${created.id}/import?dryRun=false`, {
    form: fileForm(v2File, '台账v2.xlsx'),
  })
  assert.equal(applied.versionNo, undefined)
  log('重导入生成 v2')

  section('6. 追加数据')
  const appendV2 = buildFile([
    HEADER,
    ['追加药品A', '1mg', 'H00000009'],
    ['追加药品B', '2mg', 'H00000010'],
  ])
  const appendPreview = await expectOk('POST', `/system/business-reference-data/${created.id}/append?dryRun=true`, {
    form: fileForm(appendV2, '追加.xlsx'),
  })
  assert.equal(appendPreview.summary.added, 2)
  log('追加预览统计')

  const appendApplied = await expectOk('POST', `/system/business-reference-data/${created.id}/append?dryRun=false`, {
    form: fileForm(appendV2, '追加.xlsx'),
  })
  assert.equal(appendApplied.added, 2)
  assert.equal(appendApplied.rowCount, 5)
  log('追加 2 行')

  const dupFile = buildFile([HEADER, ['追加药品A', '1mg', 'H00000009']])
  const dupResult = await call('POST', `/system/business-reference-data/${created.id}/append?dryRun=true`, {
    form: fileForm(dupFile, '重复追加.xlsx'),
  })
  assert.equal(dupResult.status, 400, '与现有数据重复的追加应被拒绝')
  log('追加重复数据被拒绝')

  const changedColumns = buildFile([
    ['药品名称', '规格', '生产企业'],
    ['随便', '1mg', '某厂'],
  ])
  const columnMismatch = await call('POST', `/system/business-reference-data/${created.id}/append?dryRun=true`, {
    form: fileForm(changedColumns, '列不一致.xlsx'),
  })
  assert.equal(columnMismatch.status, 400, '列结构不一致应被拒绝')
  assert.match(String(columnMismatch.json?.message ?? ''), /列结构/)
  log('列结构不一致被拒绝')

  section('7. 内部接口：AI 口径与历史联动')
  if (SERVICE_TOKEN) {
    const internalHeaders = { 'x-service-caller': SERVICE_CALLER, 'x-service-token': SERVICE_TOKEN }
    const internalSource = await expectOk('GET', `/system/business-reference-data/internal/sources/${created.id}`, { headers: internalHeaders })
    assert.equal(internalSource.columns.length, 2, '内部接口只返回有效列')
    log('内部接口只返回有效列')

    const filterBody = { filters: [{ columnId: internalSource.columns[0].id, value: '阿莫西林胶囊(改)' }] }
    const filtered = await expectOk('POST', `/system/business-reference-data/internal/sources/${created.id}/rows/query`, {
      body: filterBody,
      headers: internalHeaders,
    })
    assert.equal(filtered.items.length, 1, '按列值过滤应命中一条')
    log('按列值过滤查询')

    await expectStatus('GET', `/system/business-reference-data/internal/history/rows/${targetRow.id}`, 404, { headers: internalHeaders })
    await expectStatus('POST', '/system/business-reference-data/internal/references', 404, { headers: internalHeaders, body: { sourceId: created.id } })
    log('历史联动读取已删除行')
  }
  else {
    console.log('  - 跳过（未提供 DS_TOKEN）')
  }

  section('8. 删除基础数据表')
  const deleted = await expectOk('DELETE', `/system/business-reference-data/${created.id}`)
  assert.equal(deleted.deleted, true)
  const listAfter = await expectOk('GET', '/system/business-reference-data?page=1&pageSize=5')
  assert.equal(listAfter.items.some(item => item.id === created.id), false)
  await expectStatus('GET', `/system/business-reference-data/${created.id}`, 404)
  log('软删除后管理侧不可见，详情 404')

  console.log(`\n全部通过：${passed} 项`)
}

async function cleanup() {
  if (!createdSourceIds.length)
    return
  const client = new Client(DB)
  await client.connect()
  try {
    for (const id of createdSourceIds) {
      await client.query('delete from business_reference_data_change_log where source_id = $1', [id])
      await client.query('delete from business_reference_data_row_history where source_id = $1', [id])
      await client.query('delete from business_reference_data_row where source_id = $1', [id])
      await client.query('delete from business_reference_data_column where source_id = $1', [id])
      await client.query('delete from business_reference_data_source where id = $1', [id])
    }
  }
  finally {
    await client.end()
  }
}

main()
  .catch((error) => {
    console.error(`\n✗ 失败：${error.message}`)
    process.exitCode = 1
  })
  .finally(async () => {
    await cleanup().catch(error => console.error(`清理失败（可手工删除）：${error.message}`))
  })
