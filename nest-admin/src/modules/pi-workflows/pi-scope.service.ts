import { Injectable, NotFoundException } from '@nestjs/common'
import { UserService } from '~/modules/user/user.service'

export interface PiScope {
  tenantId: string
  userId: number
}

@Injectable()
export class PiScopeService {
  constructor(private readonly users: UserService) {}

  async resolve(userId: number): Promise<PiScope> {
    if (!(await this.users.findUserById(userId)))
      throw new NotFoundException('平台用户不存在或已停用')
    return { tenantId: `user:${userId}`, userId }
  }
}
