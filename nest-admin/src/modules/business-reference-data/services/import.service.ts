import type { Queue } from 'bull'
import { createHash, randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { InjectQueue } from '@nestjs/bull'
import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'

import { EntityManager, Repository, DataSource as TypeOrmDataSource } from 'typeorm'
import { MinioService } from '~/modules/netdisk/storage/minio.service'
import { CHANGE_ACTION, IMPORT_MODE, MAX_FILE_BYTES, ROW_ORIGIN } from '../business-reference-data.constant'

import { ReferenceColumnEntity } from '../entities/reference-column.entity'

import { ReferenceRowEntity } from '../entities/reference-row.entity'
import { ReferenceTableEntity } from '../entities/reference-table.entity'
import { AppendConflict, diffByFingerprint, ExistingRow, findAppendConflicts, fingerprintOfColumns, IncomingRow, pickCells } from '../lib/diff'
import { archiveRows } from '../lib/row-history'
import { normalizeKey, ParsedSheet, parseWorkbook } from '../lib/workbook'
import { reserveRowOrd, writeTransaction } from '../lib/write-lease'
import { DS_OBJECT_CLEANUP } from './object-cleanup.processor'
import { ReferenceTableService } from './reference-table.service'
import { ReferenceTagService } from './tag.service'

export interface ImportFile {
  buffer: Buffer
  fileName: string
  mimetype: string
}

export interface ImportOptions extends ImportFile {
  sheetName?: string
  dryRun: boolean
  remark?: string
  operatorId: number
  /** 重导入时是否把增量数据（手工新增 / 追加）保留到当前表，默认 true */
  includeIncremental?: boolean
  /** 首次导入时取消的列（表头文本）：这些列不建列结构，也不写入行数据 */
  excludeColumns?: string[]
}

export interface CreateSourceMeta {
  name?: string
  description?: string
  tags?: string[]
}

/** 文件列与现有列的映射结果 */
interface ColumnMapping {
  cellKey: string
  index: number
}

const ROW_CHUNK = 500
/** 追加预览最多回传的冲突行数（总数见 summary.duplicated） */
const APPEND_CONFLICT_PREVIEW = 20

@Injectable()
export class ReferenceImportService {
  private readonly logger = new Logger(ReferenceImportService.name)

  constructor(
    @InjectRepository(ReferenceTableEntity) private readonly sources: Repository<ReferenceTableEntity>,
    @InjectRepository(ReferenceColumnEntity) private readonly columns: Repository<ReferenceColumnEntity>,
    @InjectRepository(ReferenceRowEntity) private readonly rows: Repository<ReferenceRowEntity>,
    private readonly dataSource: TypeOrmDataSource,
    private readonly sourceService: ReferenceTableService,
    private readonly tagService: ReferenceTagService,
    private readonly minio: MinioService,
    @InjectQueue(DS_OBJECT_CLEANUP) private readonly cleanup: Queue<{ objectKey: string }>,
  ) {}

  /** 首次导入：一个文件创建一张基础数据表（可按用户取消的列裁剪表头与行数据） */
  async importNew(meta: CreateSourceMeta, options: ImportOptions) {
    const raw = parseWorkbook(options.buffer, options.fileName, options.sheetName)
    if (!options.dryRun && raw.sheetNames.length > 1 && !options.sheetName)
      throw new BadRequestException('文件有多个工作表，请先选择要导入的工作表')
    const checksum = sha256(options.buffer)
    const fileName = options.fileName || '未命名.xlsx'
    const name = (meta.name?.trim() || fileName.replace(/\.[^.]+$/, '') || '未命名基础数据表').slice(0, 100)
    const excludedKeys = new Set((options.excludeColumns ?? []).map(label => normalizeKey(label)).filter(Boolean))
    const fileColumns = raw.columns.map(column => column.label)
    const excludedColumns = raw.columns.filter(column => excludedKeys.has(column.labelKey)).map(column => column.label)

    // 全部取消时不能建表：预览回错误（前端已拦，这里是绕过前端的兜底）
    if (fileColumns.length && excludedColumns.length === fileColumns.length) {
      const message = '至少保留一列，不能把识别到的列全部取消'
      if (!options.dryRun)
        throw new BadRequestException(message)
      return {
        dryRun: true,
        valid: false,
        errors: [{ row: 1, reason: message }],
        sheetNames: raw.sheetNames,
        name,
        checksum,
        duplicateFile: await this.sources.existsBy({ checksum, deleted: false }),
        sheetName: raw.sheetName,
        columnCount: 0,
        rowCount: 0,
        columns: [],
        fileColumns,
        excludedColumns,
        warnings: raw.warnings,
      }
    }

    const parsed = applyExcludedColumns(raw, excludedKeys)
    if (!options.dryRun && parsed.errors.length)
      throw new BadRequestException(`导入失败：第 ${parsed.errors[0].row} 行 ${parsed.errors[0].column || ''} ${parsed.errors[0].reason}`)

    const incomingRows = buildIncoming(parsed, parsed.columns.map(column => ({
      cellKey: String(column.ord),
      index: column.ord,
    })))

    if (options.dryRun) {
      const duplicateFile = await this.sources.existsBy({ checksum, deleted: false })
      const duplicates = findAppendConflicts([], incomingRows)
      const errors = [...parsed.errors, ...duplicates.map(c => ({ row: c.index, reason: `文件内重复：${c.sample}` }))]
      return {
        dryRun: true,
        valid: !errors.length,
        errors,
        sheetNames: parsed.sheetNames,
        name,
        checksum,
        duplicateFile,
        sheetName: parsed.sheetName,
        columnCount: parsed.columns.length,
        rowCount: parsed.rows.length,
        columns: parsed.columns.map(column => column.label),
        /** 文件里的全部列（含已取消），供前端渲染可点击的列标签 */
        fileColumns,
        excludedColumns,
        warnings: parsed.warnings,
      }
    }

    await this.assertNameAvailable(name)

    const sourceId = randomUUID()
    const objectKey = `datasource/${sourceId}/import/${randomUUID()}${extname(fileName).toLowerCase() || '.xlsx'}`

    const columnRecords = parsed.columns.map(column => ({
      sourceId,
      label: column.label,
      labelKey: column.labelKey,
      aliases: [] as string[],
      ord: column.ord,
      active: true,
      present: true,
      createBy: options.operatorId,
    }))

    const duplicateSummary = diffByFingerprint([], incomingRows).summary
    if (duplicateSummary.duplicateInFile)
      throw new BadRequestException(duplicateMessage(duplicateSummary.duplicateSamples))

    try {
      // 原文件先落对象存储：失败就不建源，避免出现"有数据无原始文件"的记录
      await this.minio.put(objectKey, options.buffer, options.buffer.length, {
        contentType: options.mimetype || 'application/octet-stream',
        userMetadata: { 'ds-source': sourceId, 'ds-import': 'create' },
        ifNoneMatch: '*',
      })

      await writeTransaction(this.dataSource, async (manager) => {
        await manager.insert(ReferenceTableEntity, {
          id: sourceId,
          name,
          description: meta.description?.trim() ?? '',
          tags: meta.tags ?? [],
          rowCount: parsed.rows.length,
          nextRowOrd: parsed.rows.length,
          columnCount: columnRecords.length,
          fileName,
          fileSize: options.buffer.length,
          fileMime: options.mimetype ?? '',
          objectKey,
          checksum,
          importedAt: new Date(),
          createBy: options.operatorId,
          updateBy: options.operatorId,
        })
        await manager.insert(ReferenceColumnEntity, columnRecords)

        await insertRows(manager, {
          sourceId,
          rows: incomingRows.map((row, index) => ({
            cells: row.cells,
            origin: ROW_ORIGIN.FILE,
            manualColumns: [],
            ord: index,
          })),
          operatorId: options.operatorId,
        })

        await this.sourceService.recountStats(sourceId, manager)
        await this.tagService.touch(meta.tags ?? [], manager)
      })
    }
    catch (error) {
      await this.removeRolledBackObject(objectKey)
      throw error
    }

    await this.sourceService.writeLog({
      sourceId,
      action: CHANGE_ACTION.IMPORT,
      after: { rows: parsed.rows.length, columns: columnRecords.length, fileName, remark: options.remark ?? '' },
      operatorId: options.operatorId,
    })

    return this.sourceService.detail(sourceId)
  }

  /**
   * 重新导入：以上传文件在同一事务中替换当前行。
   *
   * 列结构必须与现有基础数据表完全一致（按归一化列名比对），否则拒绝并提示新建基础数据表。
   * 行按内容指纹比对：一致的算"重复"，对不上的算"新增"，上一版有而文件没有的算"删除"。
   * 文件行以重导入文件为准，人工修改统计为 manualOverwritten。
   */
  async reimport(sourceId: string, options: ImportOptions) {
    return options.dryRun
      ? this.reimportLocked(sourceId, options)
      : this.sourceService.withWriteLock(sourceId, () => this.reimportLocked(sourceId, options))
  }

  // 返回值有两种形态：列结构不一致的预览，或常规预览/提交结果
  private async reimportLocked(sourceId: string, options: ImportOptions): Promise<any> {
    const source = await this.sourceService.getOrFail(sourceId)
    const { parsed, checksum, fileName, mapping, existingColumns, currentRows, compareCellKeys, columnMismatch }
      = await this.prepare(sourceId, options)
    if (columnMismatch) {
      return this.columnMismatchPreview({
        mode: IMPORT_MODE.REIMPORT,
        sourceId,
        parsed,
        existingColumns,
        fileName,
        fileSize: options.buffer.length,
        checksum,
        duplicateFile: !!checksum && checksum === source.checksum,
      })
    }
    const currentCellKeys = new Set(compareCellKeys)

    const incoming: IncomingRow[] = buildIncoming(parsed, mapping)
    const existing: ExistingRow[] = currentRows.map(row => ({
      id: row.id,
      ord: row.ord,
      cells: pickCells(row.cells ?? {}, compareCellKeys),
      manualColumns: (row.manualColumns ?? []).filter(id => currentCellKeys.has(id)),
    }))
    const { summary } = diffByFingerprint(existing, incoming)

    if (!options.dryRun && summary.duplicateInFile)
      throw new BadRequestException(duplicateMessage(summary.duplicateSamples))

    // 增量数据（手工新增 / 追加文件带入的行）按用户选择决定是否保留。
    const incrementalRows = currentRows.filter(row => row.origin === ROW_ORIGIN.MANUAL || row.origin === ROW_ORIGIN.APPEND)
    const bringIncremental = options.includeIncremental !== false
    const seen = new Set(incoming.map(row => fingerprintOfColumns(row.cells, compareCellKeys)))
    const carriedRows = bringIncremental
      ? incrementalRows.filter((row) => {
          const key = fingerprintOfColumns(row.cells ?? {}, compareCellKeys)
          if (seen.has(key))
            return false
          seen.add(key)
          return true
        })
      : []
    const summaryWithIncremental = {
      ...summary,
      incrementalAvailable: incrementalRows.length,
      incrementalBring: carriedRows.length,
    }

    if (options.dryRun) {
      return {
        dryRun: true,
        mode: IMPORT_MODE.REIMPORT,
        sheetNames: parsed.sheetNames,
        valid: !parsed.errors.length && !summary.duplicateInFile,
        errors: [...parsed.errors, ...findAppendConflicts([], incoming).map(c => ({ row: c.index, reason: `文件内重复：${c.sample}` }))],
        sourceId,
        fileName,
        fileSize: options.buffer.length,
        checksum,
        duplicateFile: !!checksum && checksum === source.checksum,
        sheetName: parsed.sheetName,
        rowCount: incoming.length,
        columnCount: mapping.length,
        summary: summaryWithIncremental,
        warnings: parsed.warnings,
      }
    }

    const objectKey = `datasource/${sourceId}/import/${randomUUID()}${extname(fileName).toLowerCase() || '.xlsx'}`
    let historyBatchId: string | null = null

    try {
      await this.minio.put(objectKey, options.buffer, options.buffer.length, {
        contentType: options.mimetype || 'application/octet-stream',
        userMetadata: { 'ds-source': sourceId, 'ds-import': 'replace' },
        ifNoneMatch: '*',
      })

      await writeTransaction(this.dataSource, async (manager) => {
        const startOrd = await reserveRowOrd(manager, sourceId, incoming.length + carriedRows.length)
        const archived = await archiveRows(manager, sourceId, 'reimport', options.operatorId)
        historyBatchId = archived.batchId
        await insertRows(manager, {
          sourceId,
          rows: [
            ...incoming.map((row, index) => ({
              cells: row.cells,
              origin: ROW_ORIGIN.FILE,
              manualColumns: [],
              ord: startOrd + index,
            })),
            ...carriedRows.map((row, index) => ({
              cells: row.cells ?? {},
              origin: row.origin || ROW_ORIGIN.MANUAL,
              manualColumns: row.manualColumns ?? [],
              ord: startOrd + incoming.length + index,
            })),
          ],
          operatorId: options.operatorId,
        })

        await manager.update(ReferenceTableEntity, { id: sourceId }, {
          fileName,
          fileSize: options.buffer.length,
          fileMime: options.mimetype ?? '',
          objectKey,
          checksum,
          importedAt: new Date(),
          updateBy: options.operatorId,
        })
        await this.sourceService.recountStats(sourceId, manager)
      })
    }
    catch (error) {
      await this.removeRolledBackObject(objectKey)
      throw error
    }

    await this.sourceService.writeLog({
      sourceId,
      action: CHANGE_ACTION.REIMPORT,
      before: { rows: currentRows.length },
      after: { rows: incoming.length + carriedRows.length, fileName, historyBatchId, remark: options.remark ?? '', summary: summaryWithIncremental },
      operatorId: options.operatorId,
    })

    return {
      dryRun: false,
      mode: IMPORT_MODE.REIMPORT,
      sourceId,
      rowCount: incoming.length + carriedRows.length,
      columnCount: mapping.length,
      historyBatchId,
      summary: summaryWithIncremental,
    }
  }

  /**
   * 追加数据：只增不改，直接写入当前表。
   *
   * 新行不得与当前表已有行的整行内容重复，文件内部也不允许重复；
   * 指纹只比较有效列（列被删除后残留的历史键、无效列不参与），否则键集合不同会漏判。
   * 预览阶段如实返回冲突行，由前端提示并禁止确认；提交阶段再次校验并拒绝。
   */
  async append(sourceId: string, options: ImportOptions) {
    return options.dryRun
      ? this.appendLocked(sourceId, options)
      : this.sourceService.withWriteLock(sourceId, () => this.appendLocked(sourceId, options))
  }

  private async appendLocked(sourceId: string, options: ImportOptions) {
    const source = await this.sourceService.getOrFail(sourceId)
    const { parsed, checksum, fileName, mapping, existingColumns, currentRows, compareCellKeys, columnMismatch }
      = await this.prepare(sourceId, options)
    if (columnMismatch) {
      return this.columnMismatchPreview({
        mode: 'append',
        sourceId,
        parsed,
        existingColumns,
        fileName,
        fileSize: options.buffer.length,
        checksum,
        duplicateFile: !!checksum && checksum === source.checksum,
      })
    }

    const incoming: IncomingRow[] = buildIncoming(parsed, mapping)
    const existing: ExistingRow[] = currentRows.map(row => ({
      id: row.id,
      ord: row.ord,
      cells: pickCells(row.cells ?? {}, compareCellKeys),
      manualColumns: row.manualColumns ?? [],
    }))

    const conflicts = findAppendConflicts(existing, incoming)
    const conflictDetail = appendConflictMessage(conflicts)

    const summary = {
      existing: existing.length,
      duplicated: conflicts.length,
      added: incoming.length - conflicts.length,
      removed: 0,
      manualOverwritten: 0,
      duplicateInFile: conflicts.filter(item => item.reason === 'file').length,
      duplicateSamples: [],
    }

    if (options.dryRun) {
      return {
        dryRun: true,
        mode: 'append',
        sheetNames: parsed.sheetNames,
        valid: !parsed.errors.length && !conflicts.length,
        errors: [...parsed.errors, ...conflicts.map(c => ({ row: c.index, reason: c.reason === 'existing' ? '与已有数据重复' : `文件内重复：${c.sample}` }))],
        sourceId,
        fileName,
        fileSize: options.buffer.length,
        checksum,
        duplicateFile: !!checksum && checksum === source.checksum,
        sheetName: parsed.sheetName,
        rowCount: incoming.length,
        columnCount: mapping.length,
        summary,
        /** 与现有数据或文件内其他行重复的行（最多 20 条，总数见 summary.duplicated） */
        conflicts: conflicts.slice(0, APPEND_CONFLICT_PREVIEW),
        warnings: parsed.warnings,
      }
    }

    if (conflicts.length)
      throw new BadRequestException(`待追加的数据与现有数据重复：${conflictDetail}，请修改后再上传`)

    const objectKey = `datasource/${sourceId}/append/${randomUUID()}${extname(fileName).toLowerCase() || '.xlsx'}`

    try {
      await this.minio.put(objectKey, options.buffer, options.buffer.length, {
        contentType: options.mimetype || 'application/octet-stream',
        userMetadata: { 'ds-source': sourceId, 'ds-append': '1' },
        ifNoneMatch: '*',
      })

      // 追加直接写进当前表，排在已有行之后
      let rowCount = existing.length + incoming.length

      await writeTransaction(this.dataSource, async (manager) => {
        const startOrd = await reserveRowOrd(manager, sourceId, incoming.length)
        await insertRows(manager, {
          sourceId,
          rows: incoming.map((row, index) => ({
            cells: row.cells,
            origin: ROW_ORIGIN.APPEND,
            manualColumns: [],
            ord: startOrd + index,
          })),
          operatorId: options.operatorId,
        })

        await manager.update(ReferenceTableEntity, { id: sourceId }, { updateBy: options.operatorId })
        rowCount = (await this.sourceService.recountStats(sourceId, manager)).rowCount
        await this.sourceService.writeRecoveryLog(manager, {
          sourceId,
          action: CHANGE_ACTION.APPEND,
          before: { rows: existing.length },
          after: { rows: rowCount, fileName, objectKey, checksum, added: incoming.length },
          operatorId: options.operatorId,
        })
      })

      return {
        dryRun: false,
        mode: 'append',
        sourceId,
        rowCount,
        columnCount: mapping.length,
        added: incoming.length,
        summary,
      }
    }
    catch (error) {
      await this.removeRolledBackObject(objectKey)
      throw error
    }
  }

  private async removeRolledBackObject(objectKey: string) {
    try {
      await this.minio.remove(objectKey)
    }
    catch {
      this.logger.warn(`基础数据表回滚对象删除失败，登记重试 key=${objectKey}`)
      try {
        await this.cleanup.add({ objectKey }, { jobId: objectKey })
      }
      catch (error) {
        this.logger.error(`基础数据表对象清理任务登记失败，需要人工重试 key=${objectKey}`, error)
      }
    }
  }

  /** 解析文件、校验列结构、装载当前表（重导入与追加共用） */
  private async prepare(
    sourceId: string,
    options: ImportOptions,
  ): Promise<{
      parsed: ParsedSheet
      checksum: string
      fileName: string
      mapping: ColumnMapping[]
      existingColumns: ReferenceColumnEntity[]
      currentRows: ReferenceRowEntity[]
      /** 参与行指纹比对的列：当前有效列（极端情况无有效列时退回全部列） */
      compareCellKeys: string[]
      /** 列结构不一致的提示；非空表示 mapping 为空，不能继续做行指纹比对 */
      columnMismatch: string
    }> {
    const parsed = parseWorkbook(options.buffer, options.fileName, options.sheetName)
    if (!options.dryRun && parsed.sheetNames.length > 1 && !options.sheetName)
      throw new BadRequestException('文件有多个工作表，请先选择要导入的工作表')
    if (!options.dryRun && parsed.errors.length)
      throw new BadRequestException(`导入失败：第 ${parsed.errors[0].row} 行 ${parsed.errors[0].column || ''} ${parsed.errors[0].reason}`)
    const checksum = sha256(options.buffer)
    const fileName = options.fileName || '未命名.xlsx'

    const [existingColumns, currentRows] = await Promise.all([
      this.columns.find({ where: { sourceId, deleted: false }, order: { ord: 'ASC' } }),
      this.rows.find({ where: { sourceId, deleted: false }, order: { ord: 'ASC' } }),
    ])

    let mapping: ColumnMapping[] = []
    let columnMismatch = ''
    try {
      if (!existingColumns.length)
        throw new BadRequestException('该基础数据表没有列结构，请用「导入数据表」上传含表头的文件新建一张基础数据表')
      mapping = this.assertSameColumns(parsed, existingColumns)
    }
    catch (error) {
      if (!options.dryRun)
        throw error
      columnMismatch = (error as Error).message
      // 放在错误列表最前：列结构不一致是根因，不能被后续校验错误淹没
      parsed.errors.unshift({ row: 1, reason: columnMismatch })
    }
    const compareCellKeys = existingColumns.map(column => String(column.ord))
    return { parsed, checksum, fileName, mapping, existingColumns, currentRows, compareCellKeys, columnMismatch }
  }

  /**
   * 列结构不一致时的预览。
   *
   * mapping 为空时每行的 cells 都是空对象，继续算指纹会把每一行都报成
   * "与第 N 行重复（空行）"，真正的原因反而被淹没。这里只回列结构这一条错误，
   * 并带上文件列与当前表列，前端据此提供"用该文件新建基础数据表"的入口。
   */
  private columnMismatchPreview(input: {
    mode: string
    sourceId: string
    parsed: ParsedSheet
    existingColumns: ReferenceColumnEntity[]
    fileName: string
    fileSize: number
    checksum: string
    duplicateFile: boolean
  }) {
    return {
      dryRun: true,
      mode: input.mode,
      /** 标记列结构不一致：前端据此显示"用该文件新建基础数据表" */
      columnMismatch: true,
      valid: false,
      errors: input.parsed.errors,
      sourceId: input.sourceId,
      fileName: input.fileName,
      fileSize: input.fileSize,
      checksum: input.checksum,
      duplicateFile: input.duplicateFile,
      sheetName: input.parsed.sheetName,
      sheetNames: input.parsed.sheetNames,
      rowCount: input.parsed.rows.length,
      columnCount: input.parsed.columns.length,
      fileColumns: input.parsed.columns.map(column => column.label),
      tableColumns: input.existingColumns.map(column => column.label),
      summary: null,
      conflicts: [],
      warnings: input.parsed.warnings,
    }
  }

  /**
   * 列结构一致性：文件列名（归一化后）必须与现有列完全一致。
   *
   * 结构变了就不该往这张表里灌数据，直接拒绝并引导去新建基础数据表。
   */
  private assertSameColumns(parsed: ParsedSheet, existingColumns: ReferenceColumnEntity[]): ColumnMapping[] {
    const existingByKey = new Map<string, ReferenceColumnEntity>()
    for (const column of existingColumns)
      existingByKey.set(column.labelKey, column)

    const fileKeys = new Set(parsed.columns.map(column => column.labelKey))
    const missing = existingColumns.filter(column => !fileKeys.has(column.labelKey))
    const unknown = parsed.columns.filter(column => !existingByKey.has(column.labelKey))

    if (missing.length || unknown.length) {
      const parts: string[] = []
      if (missing.length)
        parts.push(`缺少「${missing.map(column => column.label).join('、')}」`)
      if (unknown.length)
        parts.push(`多出「${unknown.map(column => column.label).join('、')}」`)
      throw new BadRequestException(
        `列结构与当前基础数据表不一致：${parts.join('，')}。请把文件表头改成与该表一致后重新导入，或用「导入数据表」把当前文件建成一张新的基础数据表`,
      )
    }

    return parsed.columns.map((column) => {
      const hit = existingByKey.get(column.labelKey) as ReferenceColumnEntity
      return { cellKey: String(hit.ord), index: column.ord }
    })
  }

  private async assertNameAvailable(name: string) {
    const exists = await this.sources.createQueryBuilder('s')
      .where('s.deleted = false')
      .andWhere('s.name = :name', { name })
      .getExists()
    if (exists)
      throw new BadRequestException(`基础数据表名称「${name}」已存在，请改名后重新导入`)
  }
}

/**
 * 首次导入时按用户取消的列裁剪表头与数据行。
 *
 * - 列按原顺序保留，ord 从 0 重新编号；
 * - 每行同步裁掉被取消列的单元格；
 * - 裁剪后整行为空的行按空行跳过，否则会与其它空行撞成「文件内重复」；
 * - 被取消列的超长单元格错误一并丢弃，不再阻止导入。
 */
function applyExcludedColumns(parsed: ParsedSheet, excluded: Set<string>): ParsedSheet {
  if (!excluded.size)
    return parsed
  const keepIndexes: number[] = []
  parsed.columns.forEach((column, index) => {
    if (!excluded.has(column.labelKey))
      keepIndexes.push(index)
  })
  if (!keepIndexes.length)
    throw new BadRequestException('至少保留一列，不能把识别到的列全部取消')

  const columns = keepIndexes.map((index, ord) => ({ ...parsed.columns[index], ord }))
  const rows: string[][] = []
  const rowNumbers: number[] = []
  parsed.rows.forEach((values, index) => {
    const cells = keepIndexes.map(columnIndex => values[columnIndex] ?? '')
    if (cells.every(cell => !cell.trim()))
      return
    rows.push(cells)
    rowNumbers.push(parsed.rowNumbers[index])
  })
  const errors = parsed.errors.filter(error => !error.column || !excluded.has(normalizeKey(error.column)))
  return { ...parsed, columns, rows, rowNumbers, errors }
}

/** 按文件列顺序把单元格映射成以表内列序号为键的行 */
function buildIncoming(parsed: ParsedSheet, mapping: ColumnMapping[]): IncomingRow[] {
  return parsed.rows.map((values, index) => {
    const cells: Record<string, string> = {}
    for (const item of mapping)
      cells[item.cellKey] = values[item.index] ?? ''
    return { cells, rowNumber: parsed.rowNumbers[index] }
  })
}

/** 批量插入行：按批提交，避免单条 SQL 过大 */
async function insertRows(manager: EntityManager, input: {
  sourceId: string
  rows: Array<{
    cells: Record<string, string>
    origin: string
    manualColumns: string[]
    ord: number
  }>
  operatorId: number
}) {
  for (let index = 0; index < input.rows.length; index += ROW_CHUNK) {
    const chunk = input.rows.slice(index, index + ROW_CHUNK)
    await manager.insert(ReferenceRowEntity, chunk.map(row => ({
      sourceId: input.sourceId,
      ord: row.ord,
      cells: row.cells,
      origin: row.origin,
      manualColumns: row.manualColumns,
      createBy: input.operatorId,
      updateBy: input.operatorId,
    })))
  }
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function duplicateMessage(samples: Array<{ index: number, duplicateOf: number, sample: string }>): string {
  if (!samples.length)
    return '文件内存在内容完全相同的行，无法区分，请修改后再上传'
  const detail = samples.map(item => `第 ${item.index} 行与第 ${item.duplicateOf} 行（${item.sample}）`).join('；')
  return `文件内存在内容完全相同的行，无法区分：${detail}，请修改后再上传`
}

/** 追加冲突的错误提示：最多列 5 条，其余用总数带过，避免报错信息过长 */
function appendConflictMessage(conflicts: AppendConflict[]): string {
  if (!conflicts.length)
    return ''
  const detail = conflicts
    .slice(0, 5)
    .map(item => `第 ${item.index} 行（${item.sample}）`)
    .join('；')
  const suffix = conflicts.length > 5 ? ` 等 ${conflicts.length} 行` : ''
  return `${detail}${suffix}`
}

export { MAX_FILE_BYTES }
