import { UserThrottlerGuard } from './user-throttler.guard'

import 'reflect-metadata'

describe('userThrottlerGuard', () => {
  /** getTracker 只依赖请求对象，options/storage/reflector 传空实现即可 */
  const tracker = (req: Record<string, any>) =>
    (new UserThrottlerGuard([{ limit: 600, ttl: 60000 }], {} as any, {} as any) as any).getTracker(req)

  it('登录后按用户计数：同一出口 IP 的不同用户互不影响', async () => {
    await expect(tracker({ user: { uid: 7 }, ips: [], ip: '10.0.0.1' })).resolves.toBe('user:7')
    await expect(tracker({ user: { uid: 8 }, ips: [], ip: '10.0.0.1' })).resolves.toBe('user:8')
  })

  it('未登录回退到 IP 计数', async () => {
    await expect(tracker({ ips: [], ip: '10.0.0.1' })).resolves.toBe('ip:10.0.0.1')
  })

  it('代理链优先取第一个 IP', async () => {
    await expect(tracker({ ips: ['1.2.3.4', '10.0.0.1'], ip: '10.0.0.1' })).resolves.toBe('ip:1.2.3.4')
  })

  it('取不到 IP 时用固定键兜底，避免生成 undefined 键', async () => {
    await expect(tracker({})).resolves.toBe('ip:unknown')
  })
})
