import { validate } from 'class-validator'
import { ListDocDocumentsDto } from './doc-studio.dto'

describe('listDocDocumentsDto status filter', () => {
  it('accepts comma-separated aggregated statuses used by the frontend', async () => {
    const statuses = [
      'needs_input,failed,validation_failed,interrupted',
      'queued,running,recovering',
      'done',
      'needs_input',
      'interrupted,failed,validation_failed',
      'cancelled',
    ]
    for (const status of statuses) {
      const dto = Object.assign(new ListDocDocumentsDto(), { status })
      expect((await validate(dto)).filter(error => error.property === 'status')).toEqual([])
    }
  })

  it('rejects unknown status values and malformed combinations', async () => {
    const statuses = ['active', 'needs_input,', 'needs_input,,failed', ',done']
    for (const status of statuses) {
      const dto = Object.assign(new ListDocDocumentsDto(), { status })
      expect((await validate(dto)).some(error => error.property === 'status')).toBe(true)
    }
  })
})
