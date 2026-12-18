import { SetMetadata } from '@nestjs/common'

/**
 * 覆盖全局 TimeoutInterceptor 的超时时间（毫秒）。
 *
 * 默认全局上限由 `app.module.ts` 里的 `new TimeoutInterceptor(15 * 1000)` 决定，
 * 对「内部机器接口」（runtime 对控制面）往往不够：这类接口要实时连远端 MCP、
 * 读写对象存储，耗时本来就有长尾。没有覆盖时它们会被静默掐成 408。
 */
export const TIMEOUT_METADATA = 'common:timeout'

export const Timeout = (ms: number) => SetMetadata(TIMEOUT_METADATA, ms)
