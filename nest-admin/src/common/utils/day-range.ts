import { BadRequestException } from '@nestjs/common'

/** 业务时区固定为北京时间：列表展示与「按日筛选」必须同一口径，否则会出现看到某天却筛不出来 */
const BIZ_OFFSET = '+08:00'

export interface DayRangeBounds {
  /** 起始日 00:00（北京时间）对应的绝对时间；未传起始日时为 undefined */
  start?: Date
  /** 结束日次日 00:00（北京时间），用于「< 上界」的半开区间；未传结束日时为 undefined */
  endExclusive?: Date
}

/**
 * 把 YYYY-MM-DD 的日期区间换算成绝对时间边界（含首尾两天、按北京时间切日）。
 * 返回半开区间 [start, endExclusive)，避免 23:59:59.999 的毫秒精度问题。
 */
export function dayRangeBounds(startDate?: string, endDate?: string): DayRangeBounds {
  const bounds: DayRangeBounds = {}
  if (startDate) {
    bounds.start = new Date(`${startDate}T00:00:00${BIZ_OFFSET}`)
  }
  if (endDate) {
    const next = new Date(`${endDate}T00:00:00${BIZ_OFFSET}`)
    next.setUTCDate(next.getUTCDate() + 1)
    bounds.endExclusive = next
  }
  return bounds
}

/** 日期区间合法性：只做「起止不能颠倒」这一条，格式由 DTO 校验负责 */
export function assertDayRange(startDate?: string, endDate?: string): void {
  if (startDate && endDate && startDate > endDate) {
    throw new BadRequestException('开始日期不能晚于结束日期')
  }
}
