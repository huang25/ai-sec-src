import type { EntityManager } from 'typeorm'
import { randomUUID } from 'node:crypto'

export type RowHistoryReason = 'delete' | 'reimport' | 'restore'

export interface ArchivedRow {
  id: string
  rowId: string
  ord: number
  cells: Record<string, string>
  manualColumns: string[]
  origin: string
  archivedAt: Date
  archivedBy: number
  reason: RowHistoryReason
  batchId: string
}

export const archivedRowFields = `id, row_id AS "rowId", ord, cells, manual_columns AS "manualColumns",
  origin, archived_at AS "archivedAt", archived_by AS "archivedBy", reason, batch_id AS "batchId"`

/** 在调用方的源写事务中归档被移出当前表的原行。 */
export async function archiveRows(
  manager: EntityManager,
  sourceId: string,
  reason: RowHistoryReason,
  operatorId: number,
  ids?: string[],
) {
  const batchId = randomUUID()
  const [moved] = await manager.query(`
    WITH removed AS (
      DELETE FROM business_reference_data_row
      WHERE source_id = $1 AND NOT deleted AND ($5::bigint[] IS NULL OR id = ANY($5::bigint[]))
      RETURNING id, source_id, ord, cells, origin, manual_columns, create_by, update_by, created_at, updated_at
    ), archived AS (
      INSERT INTO business_reference_data_row_history
        (source_id, row_id, ord, cells, origin, manual_columns, create_by, update_by, created_at,
         updated_at, archived_by, reason, batch_id)
      SELECT source_id, id, ord, cells, origin, manual_columns, create_by, update_by, created_at,
        updated_at, $2, $3, $4
      FROM removed RETURNING id
    )
    SELECT count(*)::int AS count FROM archived
  `, [sourceId, operatorId, reason, batchId, ids ?? null])
  return { batchId: moved.count ? batchId : null, count: moved.count as number }
}
