import 'fastify'

declare module 'fastify' {
  interface FastifyRequest {
    user?: IAuthUser
    accessToken: string
  }
}

declare module 'nestjs-cls' {
  interface ClsStore {
    /** 当前请求操作的 ID */
    operateId: number
    /** 请求者 IP（操作日志自动采集） */
    ip: string
    /** 请求者 User-Agent（操作日志自动采集） */
    ua: string
  }
}
