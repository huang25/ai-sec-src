import type { ValueTransformer } from 'typeorm'

/**
 * PG bigint 列与 JS number 互转。
 * pg 驱动将 bigint 以字符串返回（如 quota 字段），TypeORM 不自动转换。
 */
export const bigintToNumber: ValueTransformer = {
  to(value?: number | null) {
    return value
  },
  from(value?: string | null) {
    if (value == null)
      return value
    return Number(value)
  },
}
