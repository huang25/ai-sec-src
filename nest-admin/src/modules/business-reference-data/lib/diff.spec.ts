import { diffByFingerprint, ExistingRow, findAppendConflicts, fingerprintOfColumns, IncomingRow, pickCells } from './diff'

function existingRow(id: string, name: string, spec = '0.25g', manualColumns: string[] = []): ExistingRow {
  return {
    id,
    ord: 0,
    cells: { c1: name, c2: spec },
    manualColumns,
  }
}

function incomingRow(name: string, spec = '0.25g'): IncomingRow {
  return { cells: { c1: name, c2: spec } }
}

describe('diffByFingerprint', () => {
  it('指纹一致算重复，指纹不同算新增，上一版多余的算删除', () => {
    const existing = [existingRow('r1', '阿莫西林'), existingRow('r2', '头孢')]
    const rows = [incomingRow('阿莫西林'), incomingRow('布洛芬')]

    const { summary, matched } = diffByFingerprint(existing, rows)

    expect(summary.existing).toBe(2)
    expect(summary.duplicated).toBe(1)
    expect(summary.added).toBe(1)
    expect(summary.removed).toBe(1)
    expect(matched).toEqual([{ incomingIndex: 0, existingId: 'r1' }])
  })

  it('规格改动会导致指纹不匹配，按移除 + 新增统计', () => {
    const existing = [existingRow('r1', '阿莫西林', '0.25g', ['c2'])]
    const rows = [incomingRow('阿莫西林', '0.5g')]

    const { summary } = diffByFingerprint(existing, rows)

    expect(summary.duplicated).toBe(0)
    expect(summary.added).toBe(1)
    expect(summary.removed).toBe(1)
    expect(summary.manualOverwritten).toBe(1)
  })

  it('文件内内容完全相同的行会被统计出来', () => {
    const rows = [incomingRow('阿莫西林'), incomingRow('阿莫西林')]

    const { summary } = diffByFingerprint([], rows)

    expect(summary.duplicateInFile).toBe(1)
    expect(summary.duplicateSamples[0]).toEqual({ index: 2, duplicateOf: 1, sample: '阿莫西林' })
  })

  it('重复行一对一消耗，不会复用同一条旧记录', () => {
    const existing = [existingRow('r1', '阿莫西林')]
    const rows = [incomingRow('阿莫西林'), incomingRow('阿莫西林')]

    const { summary, matched } = diffByFingerprint(existing, rows)

    expect(matched).toHaveLength(1)
    expect(summary.added).toBe(1)
  })
})

describe('findAppendConflicts', () => {
  it('与现有数据重复的追加行会被拦下', () => {
    const existing = [existingRow('r1', '阿莫西林')]
    const conflicts = findAppendConflicts(existing, [incomingRow('阿莫西林')])

    expect(conflicts).toEqual([{ index: 1, sample: '阿莫西林', reason: 'existing' }])
  })

  it('追加文件内部重复同样拦下', () => {
    const conflicts = findAppendConflicts([], [incomingRow('布洛芬'), incomingRow('布洛芬')])

    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].index).toBe(2)
    expect(conflicts[0].reason).toBe('file')
    expect(conflicts[0].sample).toContain('第 1 行')
  })

  it('全新数据不产生冲突', () => {
    expect(findAppendConflicts([existingRow('r1', '阿莫西林')], [incomingRow('布洛芬')])).toEqual([])
  })

  it('冲突全部返回，不因展示条数上限而漏计', () => {
    const existing = [existingRow('r1', '阿莫西林')]
    const incoming = Array.from({ length: 8 }, () => incomingRow('阿莫西林'))

    expect(findAppendConflicts(existing, incoming)).toHaveLength(8)
  })
})

describe('pickCells / fingerprintOfColumns', () => {
  it('只保留指定列，缺失列为空串', () => {
    expect(pickCells({ c1: 'a', old: 'x' }, ['c1', 'c2'])).toEqual({ c1: 'a', c2: '' })
  })

  it('历史软删列不影响指纹，当前无效列参与比较', () => {
    const compareColumns = ['c1', 'c2', 'inactive']
    const dirty = { c1: '阿莫西林', c2: '0.25g', gone: '历史残留', inactive: '备注' }
    const clean = { c1: '阿莫西林', c2: '0.25g', inactive: '备注' }

    expect(fingerprintOfColumns(dirty, compareColumns)).toBe(fingerprintOfColumns(clean, compareColumns))
    expect(fingerprintOfColumns(dirty, compareColumns)).not.toBe(fingerprintOfColumns({ ...clean, inactive: '另一条备注' }, compareColumns))
  })

  it('当前列内容不同则指纹不同', () => {
    const left = fingerprintOfColumns({ c1: '阿莫西林', c2: '0.25g' }, ['c1', 'c2'])
    const right = fingerprintOfColumns({ c1: '阿莫西林', c2: '0.5g' }, ['c1', 'c2'])
    expect(left).not.toBe(right)
  })

  it('单元格内包含分隔字符时仍能区分列值', () => {
    const left = fingerprintOfColumns({ a: 'x\u0001b=y', b: 'z' }, ['a', 'b'])
    const right = fingerprintOfColumns({ a: 'x', b: 'y\u0001b=z' }, ['a', 'b'])
    expect(left).not.toBe(right)
  })
})

it('重复定位使用原文件行号，不受空行过滤影响', () => {
  const incoming = [{ cells: { c: 'a' }, rowNumber: 3 }, { cells: { c: 'a' }, rowNumber: 9 }]
  expect(diffByFingerprint([], incoming).summary.duplicateSamples[0]).toMatchObject({ index: 9, duplicateOf: 3 })
  expect(findAppendConflicts([], incoming)[0]).toMatchObject({ index: 9, reason: 'file' })
  expect(findAppendConflicts([], incoming)[0].sample).toContain('第 3 行')
})
