import { hashCells } from './business-key'

/** 一行数据的单元格快照（键为 columnId） */
export interface CellsMap {
  [columnId: string]: string
}

/** 上一版已有的行 */
export interface ExistingRow {
  id: string
  ord: number
  cells: CellsMap
  /** 被人工改过的列；用于统计"人工修改被覆盖"的行数 */
  manualColumns?: string[]
}

/** 本次上传文件解析出的行 */
export interface IncomingRow {
  rowNumber?: number
  cells: CellsMap
}

export interface DiffSummary {
  /** 上一版行数 */
  existing: number
  /** 与上一版指纹完全一致（重复）的行数 */
  duplicated: number
  /** 指纹在上一版找不到的行数 */
  added: number
  /** 上一版有、本次文件没有的行数 */
  removed: number
  /** 上一版被人工改过、本次指纹未命中的行数（内容会被文件覆盖） */
  manualOverwritten: number
  /** 文件内部内容完全相同的行数（> 0 视为非法文件） */
  duplicateInFile: number
  /** 文件内重复行的示例，最多 5 条 */
  duplicateSamples: DuplicateSample[]
}

export interface DuplicateSample {
  /** 重复行在文件中的序号（从 1 开始，含表头偏移前的数据行号） */
  index: number
  /** 与它重复的前一条数据行号 */
  duplicateOf: number
  /** 便于用户定位的样例值 */
  sample: string
}

/** 追加数据时与现有数据冲突的行 */
export interface AppendConflict {
  /** 冲突行在文件中的数据行号（从 1 开始） */
  index: number
  sample: string
  /** existing=与当前表已有行重复；file=与本文件内的其他行重复 */
  reason: 'existing' | 'file'
}

export interface DiffResult {
  summary: DiffSummary
  /** 指纹命中上一版的行：incomingIndex 从 0 开始 */
  matched: Array<{ incomingIndex: number, existingId: string }>
}

const MAX_DUPLICATE_SAMPLES = 5

/**
 * 按指定列裁剪单元格快照。
 *
 * 旧行可能保留历史软删列的值。裁剪到当前表结构并填补空值后，
 * 新旧行可以按同一组列比较。
 */
export function pickCells(cells: CellsMap, columnIds: string[]): CellsMap {
  const picked: CellsMap = {}
  for (const columnId of columnIds)
    picked[columnId] = cells?.[columnId] ?? ''
  return picked
}

/** 行指纹：与列顺序无关，只由列 id 与取值决定 */
export function fingerprintOf(cells: CellsMap): string {
  return hashCells(cells ?? {})
}

/** 按当前表结构计算整行内容指纹 */
export function fingerprintOfColumns(cells: CellsMap, columnIds: string[]): string {
  return fingerprintOf(pickCells(cells, columnIds))
}

/** 取一个非空单元格作为提示样例 */
function sampleOf(cells: CellsMap): string {
  for (const value of Object.values(cells ?? {})) {
    const text = String(value ?? '').trim()
    if (text)
      return text.slice(0, 40)
  }
  return '（空行）'
}

/**
 * 按内容指纹比对：判断重复、新增、消失，并统计人工修改会被覆盖的行数。
 *
 * 纯函数，不碰数据库：便于单测覆盖"文件内重复 / 一对一匹配 / 人工修改统计"。
 */
export function diffByFingerprint(existing: ExistingRow[], incoming: IncomingRow[]): DiffResult {
  const firstByFingerprint = new Map<string, number>()
  const duplicateSamples: DuplicateSample[] = []
  let duplicateInFile = 0

  incoming.forEach((row, index) => {
    const fingerprint = fingerprintOf(row.cells)
    const first = firstByFingerprint.get(fingerprint)
    if (first === undefined) {
      firstByFingerprint.set(fingerprint, index)
      return
    }
    duplicateInFile += 1
    if (duplicateSamples.length < MAX_DUPLICATE_SAMPLES)
      duplicateSamples.push({ index: row.rowNumber ?? index + 1, duplicateOf: incoming[first].rowNumber ?? first + 1, sample: sampleOf(row.cells) })
  })

  const existingByFingerprint = new Map<string, ExistingRow[]>()
  for (const row of existing) {
    const fingerprint = fingerprintOf(row.cells)
    const bucket = existingByFingerprint.get(fingerprint)
    if (bucket)
      bucket.push(row)
    else
      existingByFingerprint.set(fingerprint, [row])
  }

  const matchedExistingIds = new Set<string>()
  const matched: Array<{ incomingIndex: number, existingId: string }> = []
  let added = 0

  incoming.forEach((row, index) => {
    const fingerprint = fingerprintOf(row.cells)
    const bucket = existingByFingerprint.get(fingerprint)
    const hit = bucket?.find(item => !matchedExistingIds.has(item.id))
    if (!hit) {
      added += 1
      return
    }
    matchedExistingIds.add(hit.id)
    matched.push({ incomingIndex: index, existingId: hit.id })
  })

  const manualOverwritten = existing.filter(row =>
    !matchedExistingIds.has(row.id) && (row.manualColumns?.length ?? 0) > 0,
  ).length

  return {
    matched,
    summary: {
      existing: existing.length,
      duplicated: matched.length,
      added,
      removed: existing.length - matched.length,
      manualOverwritten,
      duplicateInFile,
      duplicateSamples,
    },
  }
}

/**
 * 追加数据的前置校验：新行不能与现有数据指纹重复，文件内部也不能重复。
 *
 * 返回全部冲突（不截断），调用方据此提示"第 N 行与现有数据重复"并拒绝整次追加；
 * 需要限制展示条数时由调用方自行截断，避免统计值与展示条数不一致。
 */
export function findAppendConflicts(existing: ExistingRow[], incoming: IncomingRow[]): AppendConflict[] {
  const existingFingerprints = new Set(existing.map(row => fingerprintOf(row.cells)))
  const seen = new Map<string, number>()
  const conflicts: AppendConflict[] = []

  incoming.forEach((row, index) => {
    const fingerprint = fingerprintOf(row.cells)
    const first = seen.get(fingerprint)
    if (existingFingerprints.has(fingerprint)) {
      conflicts.push({ index: row.rowNumber ?? index + 1, sample: sampleOf(row.cells), reason: 'existing' })
      if (first === undefined)
        seen.set(fingerprint, index)
      return
    }
    if (first !== undefined) {
      conflicts.push({ index: row.rowNumber ?? index + 1, sample: `与第 ${incoming[first].rowNumber ?? first + 1} 行重复：${sampleOf(row.cells)}`, reason: 'file' })
      return
    }
    seen.set(fingerprint, index)
  })

  return conflicts
}
