import { validate } from 'class-validator'
import { OperationLogQueryDto } from './log.dto'

describe('operationLog optional date filter', () => {
  it('allows querying all dates without a time filter', async () => {
    const errors = await validate(new OperationLogQueryDto())
    expect(errors.filter(error => error.property === 'time')).toEqual([])
  })

  it('validates the range when dates are supplied', async () => {
    for (const time of [['2026-11-01 00:00:00'], ['bad', 'date'], ['2026-11-02', '2026-11-01']]) {
      const dto = Object.assign(new OperationLogQueryDto(), { time })
      expect((await validate(dto)).some(error => error.property === 'time')).toBe(true)
    }
    const dto = Object.assign(new OperationLogQueryDto(), { time: ['2026-11-01 00:00:00', '2026-11-16 23:59:59'] })
    expect((await validate(dto)).filter(error => error.property === 'time')).toEqual([])
  })
})
