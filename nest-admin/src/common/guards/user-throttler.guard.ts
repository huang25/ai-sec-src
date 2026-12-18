import { Injectable } from '@nestjs/common'
import { ThrottlerGuard } from '@nestjs/throttler'

/**
 * 限流计数维度：登录后按用户，未登录按 IP。
 *
 * ThrottlerGuard 默认只按 IP 计数（req.ips[0] / req.ip）。办公网里多人共用一个出口 IP，
 * 几百次/分钟的额度是整个办公室一起消耗的，正常翻页、切换菜单就会偶发 429
 * （前端提示 "too many requests"）。JwtAuthGuard 在本 Guard 之前执行，
 * request.user 已经就绪，所以登录态改用 uid 作为计数键；
 * 登录、验证码等未登录请求仍按 IP，保留对匿名爆破的限制。
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const uid = req?.user?.uid
    if (uid !== undefined && uid !== null && uid !== '')
      return `user:${uid}`

    const ip = Array.isArray(req?.ips) && req.ips.length ? req.ips[0] : req?.ip
    return `ip:${ip ?? 'unknown'}`
  }
}
