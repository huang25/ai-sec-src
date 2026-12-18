import { Reflector } from '@nestjs/core'

import { PERMISSION_KEY } from '~/modules/auth/auth.constant'
import { NetdiskReviewController } from './netdisk-review.controller'
import { reviewPermissions } from './netdisk-review.permissions'

describe('netdiskReviewController access metadata', () => {
  it.each(['list', 'pendingCount', 'preview'] as const)('allows personal access or review management for %s', (method) => {
    const reflector = new Reflector()
    expect(reflector.getAllAndOverride(PERMISSION_KEY, [NetdiskReviewController.prototype[method], NetdiskReviewController])).toEqual({ any: [reviewPermissions.LIST, reviewPermissions.MANAGE] })
  })

  it.each(['approve', 'reject'] as const)('requires review management for %s even with personal page access', (method) => {
    const reflector = new Reflector()
    expect(reflector.getAllAndOverride(PERMISSION_KEY, [NetdiskReviewController.prototype[method], NetdiskReviewController])).toBe(reviewPermissions.MANAGE)
  })
})
