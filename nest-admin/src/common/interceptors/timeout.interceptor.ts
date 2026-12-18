import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common'
import { Observable, throwError, TimeoutError } from 'rxjs'
import { catchError, timeout } from 'rxjs/operators'

import { TIMEOUT_METADATA } from '../decorators/timeout.decorator'

@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly time: number = 10000) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    // 单个路由可以用 @Timeout(ms) 覆盖全局上限，避免长尾内部接口被统一掐断
    const override = Reflect.getMetadata(TIMEOUT_METADATA, context.getHandler()) as number | undefined
    const limit = typeof override === 'number' && override > 0 ? override : this.time
    return next.handle().pipe(
      timeout(limit),
      catchError((err) => {
        if (err instanceof TimeoutError)
          return throwError(() => new RequestTimeoutException('请求超时'))

        return throwError(() => err)
      }),
    )
  }
}
