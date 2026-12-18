import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { PiWorkflowService } from './pi-workflow.service'

@Injectable()
export class PiStreamGuard implements CanActivate {
  constructor(private readonly service: PiWorkflowService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest()
    const cursor = request.headers['last-event-id']
    if (cursor !== undefined && (typeof cursor !== 'string' || !/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor))))
      throw new BadRequestException('事件游标不合法')
    await this.service.getRun(request.params.id, request.user.uid)
    return true
  }
}
