import type { DataSource, EntityManager } from 'typeorm'
import { AsyncLocalStorage } from 'node:async_hooks'
import { BadRequestException } from '@nestjs/common'

export const writeLease = new AsyncLocalStorage<{ id: string, owner: Date }>()

/** 同一事务校验租约并锁住源记录，直到本次业务写入提交。 */
export function writeTransaction<T>(db: DataSource, write: (manager: EntityManager) => Promise<T>) {
  const lease = writeLease.getStore()
  return db.transaction(async (manager) => {
    if (lease) {
      const rows = await manager.query('SELECT id FROM business_reference_data_source WHERE id = $1 AND import_lock_at = $2 FOR UPDATE', [lease.id, lease.owner])
      if (!rows.length)
        throw new BadRequestException('写入已被其他操作接管，请刷新后重试')
    }
    return write(manager)
  })
}

/** 调用方在同一事务中预留并插入新行，删除行无需改动此计数。 */
export async function reserveRowOrd(manager: EntityManager, sourceId: string, count: number): Promise<number> {
  const [reservation] = await manager.query(`
    WITH reserved AS (
      UPDATE business_reference_data_source
      SET next_row_ord = next_row_ord + $2::integer
      WHERE id = $1
      RETURNING next_row_ord
    )
    SELECT next_row_ord - $2::integer AS start FROM reserved
  `, [sourceId, count])
  return reservation.start
}
