import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosRequestConfig, Method } from 'axios'

import Redis from 'ioredis'

import { InjectRedis } from '~/common/decorators/inject-redis.decorator'
import { BusinessException } from '~/common/exceptions/biz.exception'
import { ConfigKeyPaths, IGatewayConfig, ISecurityConfig } from '~/config'
import { ErrorEnum } from '~/constants/error-code.constant'

/** 代登录凭证（超管或模型账户） */
export interface NewapiUserCredential {
  username: string
  password: string
}

interface NewapiSession {
  /** 登录响应的 access_token（Bearer） */
  accessToken: string
  /** 归属用户 id（New-Api-User 头） */
  userId: number
  /** 过期时间（unix 秒） */
  expiresAt: number
  /** Absolute refresh-session expiry, copied from new-api's session response. */
  sessionExpiresAt: number
  /**
   * 登录/续期时下发的轮换 refresh cookie（new_api_refresh=<sid>.<secret>）。
   * 用 POST /api/user/auth/refresh 免登录续期：同会话换新 access token，零新增会话，
   * 避免 nest 进程反复重登堆积 new-api 会话（409 AUTH_SESSION_LIMIT）。
   */
  refreshCookie?: string
}

const SESSION_REDIS_PREFIX = 'gateway:newapi:session:v1:'
const SESSION_LOCK_TTL_MS = 30_000
const SESSION_LOCK_WAIT_MS = 20_000
const SESSION_REDIS_FALLBACK_TTL_SECONDS = 30 * 24 * 60 * 60
const RELEASE_LOCK_SCRIPT = 'if redis.call(\'get\', KEYS[1]) == ARGV[1] then return redis.call(\'del\', KEYS[1]) else return 0 end'

function credentialIdentity(baseUrl: string, cred: NewapiUserCredential): string {
  return `${baseUrl.replace(/\/+$/, '')}\0${cred.username}\0${cred.password}`
}

function sessionKey(secret: string, baseUrl: string, cred: NewapiUserCredential): string {
  const identity = credentialIdentity(baseUrl, cred)
  return `${SESSION_REDIS_PREFIX}${createHmac('sha256', secret).update(`key\0${identity}`).digest('hex')}`
}

function encryptionKey(secret: string, baseUrl: string, cred: NewapiUserCredential): Buffer {
  const identity = credentialIdentity(baseUrl, cred)
  return createHmac('sha256', secret).update(`encryption\0${identity}`).digest()
}

function hasUsableAccessToken(session: NewapiSession | null, now: number, marginSeconds: number): session is NewapiSession {
  return !!session && (!session.expiresAt || session.expiresAt > now + marginSeconds)
}

/** 从 Set-Cookie 提取 new_api_refresh 的 name=value 片段（每次续期服务端会轮换下发新值） */
function extractRefreshCookie(headers: any): string | undefined {
  const raw = headers?.['set-cookie']
  if (!raw)
    return undefined
  const list = Array.isArray(raw) ? raw : [raw]
  for (const line of list) {
    const m = /^new_api_refresh=([^;]+)/.exec(String(line))
    if (m && m[1])
      return `new_api_refresh=${m[1]}`
  }
  return undefined
}

/**
 * new-api 管理 API 客户端（详设 4.4）
 *
 * 鉴权统一：账密 POST /api/user/login 换 access_token → Bearer + New-Api-User 调管理 API；
 * 会话按 new-api 地址和登录凭证共享缓存于 Redis，401/临期自动续期。
 * new-api = 网关引擎，nest 侧用户/渠道/模型等一对一经此客户端同步。
 *
 * 超时：管理 API 10s；GET 网络类错误重试 1 次，写操作不自动重试（幂等由调用方保证）。
 * 错误归一化：网络/超时 → GW-5021；success=false → 透传 new-api message（GW-5002）。
 */
@Injectable()
export class NewapiClientService {
  private readonly logger = new Logger(NewapiClientService.name)

  constructor(
    private readonly configService: ConfigService<ConfigKeyPaths>,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  private get cfg() {
    return this.configService.get<IGatewayConfig>('gateway')!.newapi
  }

  private get sessionCacheSecret(): string {
    const secret = this.configService.get<ISecurityConfig>('security')?.jwtSecret
    if (!secret)
      throw new BusinessException('5002:JWT_SECRET is required to share new-api sessions through Redis')
    return secret
  }

  /** 超管凭证（来自环境变量） */
  get adminCredential(): NewapiUserCredential {
    const { adminUsername, adminPassword } = this.cfg
    if (!adminUsername || !adminPassword)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_CONFIG_MISSING)
    return { username: adminUsername, password: adminPassword }
  }

  private encodeSession(cred: NewapiUserCredential, session: NewapiSession): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(this.sessionCacheSecret, this.cfg.baseUrl, cred), iv)
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()])
    return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`
  }

  private decodeSession(cred: NewapiUserCredential, value: string | null): NewapiSession | null {
    if (!value)
      return null
    const key = encryptionKey(this.sessionCacheSecret, this.cfg.baseUrl, cred)
    try {
      const [version, ivText, tagText, ciphertextText] = value.split('.')
      if (version !== 'v1' || !ivText || !tagText || !ciphertextText)
        return null
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivText, 'base64url'),
      )
      decipher.setAuthTag(Buffer.from(tagText, 'base64url'))
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(ciphertextText, 'base64url')),
        decipher.final(),
      ]).toString('utf8')
      const session = JSON.parse(plaintext) as NewapiSession
      if (!session.accessToken || !Number.isFinite(session.userId) || !Number.isFinite(session.expiresAt))
        return null
      return session
    }
    catch {
      return null
    }
  }

  private async readSession(cred: NewapiUserCredential): Promise<NewapiSession | null> {
    const key = sessionKey(this.sessionCacheSecret, this.cfg.baseUrl, cred)
    const value = await this.redis.get(key)
    const session = this.decodeSession(cred, value)
    if (value && !session)
      await this.redis.del(key)
    return session
  }

  private async writeSession(cred: NewapiUserCredential, session: NewapiSession): Promise<void> {
    const now = Math.floor(Date.now() / 1000)
    const configuredExpiry = Number(session.sessionExpiresAt)
    const expiresAt = configuredExpiry > now
      ? configuredExpiry
      : configuredExpiry > 0
        ? now + 1
        : now + SESSION_REDIS_FALLBACK_TTL_SECONDS
    const ttl = Math.max(1, Math.min(SESSION_REDIS_FALLBACK_TTL_SECONDS, expiresAt - now))
    await this.redis.set(sessionKey(this.sessionCacheSecret, this.cfg.baseUrl, cred), this.encodeSession(cred, session), 'EX', ttl)
  }

  /** Serialize login/refresh across Nest instances and re-read after acquiring the lock. */
  private async withSessionLock<T>(cred: NewapiUserCredential, work: () => Promise<T>): Promise<T> {
    const base = sessionKey(this.sessionCacheSecret, this.cfg.baseUrl, cred)
    const lockKey = `${base}:lock`
    const owner = randomUUID()
    const lockTtlMs = Math.max(SESSION_LOCK_TTL_MS, this.cfg.timeout * 2 + 5_000)
    const deadline = Date.now() + Math.max(SESSION_LOCK_WAIT_MS, lockTtlMs + 5_000)
    while (Date.now() < deadline) {
      if (await this.redis.set(lockKey, owner, 'PX', lockTtlMs, 'NX') === 'OK') {
        try {
          return await work()
        }
        finally {
          await this.redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, owner).catch((error: any) => {
            this.logger.warn(`newapi session lock release failed: ${error.message}`)
          })
        }
      }
      await new Promise(resolve => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)))
    }
    throw new BusinessException('5002:new-api 会话协调超时，请重试')
  }

  private async currentOrFresh(cred: NewapiUserCredential): Promise<NewapiSession> {
    const current = await this.readSession(cred)
    const now = Math.floor(Date.now() / 1000)
    if (hasUsableAccessToken(current, now, 60))
      return current
    if (current) {
      const refreshed = await this.refresh(cred, current)
      if (refreshed)
        return refreshed
    }
    return this.login(cred)
  }

  private async recoverUnauthorized(cred: NewapiUserCredential, rejected: NewapiSession): Promise<NewapiSession> {
    return this.withSessionLock(cred, async () => {
      const current = await this.readSession(cred)
      const now = Math.floor(Date.now() / 1000)
      // Another process already refreshed/replaced the rejected bearer token.
      if (current && current.accessToken !== rejected.accessToken && hasUsableAccessToken(current, now, 5))
        return current
      if (current) {
        const refreshed = await this.refresh(cred, current)
        if (refreshed)
          return refreshed
      }
      return this.login(cred)
    })
  }

  /** 登录换 access_token */
  private async login(cred: NewapiUserCredential): Promise<NewapiSession> {
    const { baseUrl, timeout } = this.cfg
    let resp
    try {
      resp = await axios.post(
        `${baseUrl}/api/user/login`,
        { username: cred.username, password: cred.password },
        { timeout, proxy: false },
      )
    }
    catch (e: any) {
      this.logger.error(`newapi login (${cred.username}) unreachable: ${e.message}`)
      throw new BusinessException(ErrorEnum.GW_NEWAPI_UNAVAILABLE)
    }
    const body = resp.data
    if (!body?.success)
      throw new BusinessException(`5002:${body?.message || `new-api 登录失败（${cred.username}）`}`)
    const data = body.data ?? {}
    if (!data.access_token)
      throw new BusinessException('5002:new-api 登录响应缺少 access_token')
    const session: NewapiSession = {
      accessToken: data.access_token,
      userId: data.user?.id ?? 0,
      expiresAt: Number(data.access_expires_at ?? 0),
      sessionExpiresAt: Number(data.session?.expires_at ?? 0),
      refreshCookie: extractRefreshCookie(resp.headers),
    }
    await this.writeSession(cred, session)
    return session
  }

  /**
   * 用 refresh cookie 免登录续期（POST /api/user/auth/refresh，轮换制）。
   * 成功：同会话换新 access token，不产生新会话；
   * 失败（失效/被撤销/并发轮换竞态 409）：返回 null，由调用方退回账密登录。
   */
  private async refresh(cred: NewapiUserCredential, session: NewapiSession): Promise<NewapiSession | null> {
    if (!session.refreshCookie)
      return null
    const { baseUrl, timeout } = this.cfg
    let resp
    try {
      resp = await axios.post(`${baseUrl}/api/user/auth/refresh`, undefined, {
        timeout,
        proxy: false,
        headers: { Cookie: session.refreshCookie },
        validateStatus: () => true,
      } as AxiosRequestConfig)
    }
    catch (e: any) {
      this.logger.warn(`newapi refresh (${cred.username}) unreachable: ${e.message}`)
      return null
    }
    const body = resp.data
    if (resp.status !== 200 || !body?.success || !body.data?.access_token) {
      this.logger.warn(`newapi refresh (${cred.username}) rejected: http ${resp.status} ${body?.code ?? ''}, re-login`)
      return null
    }
    const next: NewapiSession = {
      accessToken: body.data.access_token,
      userId: body.data.user?.id ?? session.userId,
      expiresAt: Number(body.data.access_expires_at ?? 0),
      sessionExpiresAt: Number(body.data.session?.expires_at ?? session.sessionExpiresAt ?? 0),
      // 轮换：未下发新 cookie 时保留旧值（下轮自愈）
      refreshCookie: extractRefreshCookie(resp.headers) ?? session.refreshCookie,
    }
    await this.writeSession(cred, next)
    return next
  }

  /** 取有效会话：临期/过期优先 refresh 续期（零新会话），失效退回账密登录 */
  private async getSession(cred: NewapiUserCredential): Promise<NewapiSession> {
    const session = await this.readSession(cred)
    const now = Math.floor(Date.now() / 1000)
    if (hasUsableAccessToken(session, now, 60))
      return session
    return this.withSessionLock(cred, () => this.currentOrFresh(cred))
  }

  /** 判定响应体：成功返回原始 body，失败抛业务异常（供 raw/非 raw 共用） */
  private unwrap<T = any>(resp: { status: number, data: any }): T {
    const body = resp.data
    // 会话过期/access token 失效
    if (resp.status === 401)
      throw Object.assign(new Error('new-api unauthorized'), { __unauthorized: true })
    // new-api 统一响应体 { success, message, data }
    if (body && typeof body === 'object' && 'success' in body) {
      if (!body.success) {
        // 刣安全验证类错误码附在异常上，供 withAdminProof 重试判定
        const err = new BusinessException(`5002:${body.message || 'new-api 接口调用失败'}`) as any
        if (typeof body.code === 'string' && body.code.startsWith('SECURITY_PROOF_'))
          err.__proofCode = body.code
        throw err
      }
      return body as T
    }
    return body as T
  }

  /** 以指定身份请求（超管或模型账户），返回剥壳后的 data */
  async requestAs<T = any>(cred: NewapiUserCredential, method: Method, url: string, data?: any, params?: any): Promise<T> {
    const body = await this.requestAsRaw<T>(cred, method, url, data, params)
    return (body && typeof body === 'object' && 'success' in (body as any) && 'data' in (body as any))
      ? ((body as any).data as T)
      : (body as T)
  }

  /**
   * 以指定身份请求，返回原始响应体（含 success/message/time 等顶级字段，如渠道测试 time）
   * @param cred 凭证（超管或模型账户）
   * @param method HTTP 方法
   * @param url 请求路径
   * @param data 请求体
   * @param params 查询参数
   * @param extraHeaders 额外请求头（如 X-Security-Proof）
   */
  async requestAsRaw<T = any>(cred: NewapiUserCredential, method: Method, url: string, data?: any, params?: any, extraHeaders?: Record<string, string>, timeoutMs?: number): Promise<T> {
    const { baseUrl, timeout: defaultTimeout } = this.cfg
    const timeout = timeoutMs ?? defaultTimeout

    const attempt = async (session: NewapiSession): Promise<T> => {
      const resp = await axios.request<any>({
        baseURL: baseUrl,
        timeout,
        method,
        url,
        data,
        params,
        headers: {
          'Authorization': `Bearer ${session.accessToken}`,
          'New-Api-User': String(session.userId),
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        // 内网直连：禁用代理（避免 http_proxy 环境变量把内网请求送进 v2rayN 等代理返回 503）
        proxy: false,
        // 统一按状态码手动判定，避免 axios 直接 throw 丢失 body
        validateStatus: () => true,
      } as AxiosRequestConfig)
      try {
        return this.unwrap<T>(resp)
      }
      catch (e: any) {
        // 非 401 的 http 错误统一转译
        if (!e.__unauthorized && !(e instanceof BusinessException)) {
          if (resp.status >= 400) {
            const msg = typeof resp.data === 'object' ? JSON.stringify(resp.data) : String(resp.data ?? '')
            throw new BusinessException(`5002:new-api http ${resp.status} ${msg.slice(0, 120)}`)
          }
        }
        throw e
      }
    }

    let usedSession: NewapiSession | undefined
    try {
      usedSession = await this.getSession(cred)
      return await attempt(usedSession)
    }
    catch (e: any) {
      // 401：优先 refresh 续期（同会话零新增），失败再重新登录
      if (e.__unauthorized) {
        this.logger.warn(`newapi session expired (${cred.username} ${url}), re-login`)
        const rejected = usedSession ?? await this.getSession(cred)
        return await attempt(await this.recoverUnauthorized(cred, rejected))
      }
      // 网络类错误：GET 幂等重试一次
      const isNetworkError = e.code === 'ECONNREFUSED' || e.code === 'ETIMEDOUT'
        || e.message?.includes('timeout') || e.message?.includes('Network Error')
      if (isNetworkError && method.toUpperCase() === 'GET') {
        this.logger.warn(`newapi GET ${url} network error, retry once: ${e.message}`)
        try {
          return await attempt(await this.getSession(cred))
        }
        catch (e2: any) {
          this.throwNormalized(e2, url)
        }
      }
      this.throwNormalized(e, url)
    }
  }

  private throwNormalized(e: any, url: string): never {
    if (e instanceof BusinessException)
      throw e
    if (e.response) {
      const msg = e.response.data?.message || e.response.statusText
      this.logger.warn(`newapi ${url} http ${e.response.status}: ${msg}`)
      throw new BusinessException(`5002:${msg || 'new-api 接口调用失败'}`)
    }
    this.logger.error(`newapi ${url} unavailable: ${e.message}`)
    throw new BusinessException(ErrorEnum.GW_NEWAPI_UNAVAILABLE)
  }

  // ---------------- 超管快捷方法（用户/渠道/模型等同步） ----------------

  async request<T = any>(method: Method, url: string, data?: any, params?: any): Promise<T> {
    return this.requestAs<T>(this.adminCredential, method, url, data, params)
  }

  get<T = any>(url: string, params?: any) {
    return this.request<T>('GET', url, undefined, params)
  }

  post<T = any>(url: string, data?: any, params?: any) {
    return this.request<T>('POST', url, data, params)
  }

  put<T = any>(url: string, data?: any, params?: any) {
    return this.request<T>('PUT', url, data, params)
  }

  patch<T = any>(url: string, data?: any, params?: any) {
    return this.request<T>('PATCH', url, data, params)
  }

  delete<T = any>(url: string, params?: any) {
    return this.request<T>('DELETE', url, undefined, params)
  }

  /** 原始响应体（含 success/message/time 等顶级字段，如渠道测试 time）；timeoutMs 可放宽超时（深测等长请求） */
  getRaw<T = any>(url: string, params?: any, timeoutMs?: number): Promise<T> {
    return this.requestAsRaw<T>(this.adminCredential, 'GET', url, undefined, params, undefined, timeoutMs)
  }

  /**
   * 匿名探活（GET /api/status，new-api 公开端点，无需登录）。
   * 自检用；除本方法外，一切与 new-api 的交互都必须经 requestAs（登录换 token）。
   */
  async statusProbe(): Promise<boolean> {
    try {
      const resp = await axios.get(`${this.cfg.baseUrl}/api/status`, { timeout: 5000, proxy: false })
      return resp.status === 200
    }
    catch (e: any) {
      this.logger.warn(`newapi status probe failed: ${e.message}`)
      return false
    }
  }

  // ---------------- 以模型账户身份请求（token 自服务） ----------------

  getAs<T = any>(cred: NewapiUserCredential, url: string, params?: any) {
    return this.requestAs<T>(cred, 'GET', url, undefined, params)
  }

  postAs<T = any>(cred: NewapiUserCredential, url: string, data?: any, params?: any) {
    return this.requestAs<T>(cred, 'POST', url, data, params)
  }

  putAs<T = any>(cred: NewapiUserCredential, url: string, data?: any, params?: any) {
    return this.requestAs<T>(cred, 'PUT', url, data, params)
  }

  deleteAs<T = any>(cred: NewapiUserCredential, url: string, params?: any) {
    return this.requestAs<T>(cred, 'DELETE', url, undefined, params)
  }

  // ---------------- 安全证明（SECURITY_PROOF 自动化，源码确认） ----------------

  /**
   * 签发安全证明（密码方式）。
   *
   * 源码依据（service/security_verification.go + controller/secure_verification.go）：
   * - POST /api/verify {method:"password", scope, context, password} → {proof_token, expires_at}
   * - proof 仅 60s 有效（SecurityProofTTL）、单次消费、绑定登录会话（SessionID）与操作上下文哈希
   * - 默认 PASSWORD_LOGIN_ENCRYPTION_ENABLED=false，明文密码可直接验证
   */
  private async issueSecurityProof(scope: string, context: Record<string, any>): Promise<{ token: string, expiresAt: number }> {
    const cred = this.adminCredential
    const data = await this.requestAs<any>(cred, 'POST', '/api/verify', {
      method: 'password',
      scope,
      context,
      password: cred.password,
    })
    if (!data?.proof_token)
      throw new BusinessException('5002:new-api 安全验证签发失败')
    return { token: data.proof_token, expiresAt: Number(data.expires_at ?? 0) }
  }

  /**
   * 执行需二次验证的敏感操作：签发 proof → 携带 X-Security-Proof 头执行。
   *
   * 适应 proof 失效的两类场景自动重试一次：
   * 1) 会话在签发与执行之间过期重登（proof 绑定旧会话 → SECURITY_PROOF_INVALID）
   * 2) 极端时序下 proof 过期（SECURITY_PROOF_EXPIRED）
   */
  async withAdminProof<T = any>(
    scope: string,
    context: Record<string, any>,
    execute: (headers: Record<string, string>) => Promise<T>,
  ): Promise<T> {
    const attempt = async (): Promise<T> => {
      const proof = await this.issueSecurityProof(scope, context)
      return await execute({ 'X-Security-Proof': proof.token })
    }
    try {
      return await attempt()
    }
    catch (e: any) {
      const retriable = e?.__proofCode === 'SECURITY_PROOF_INVALID'
        || e?.__proofCode === 'SECURITY_PROOF_EXPIRED'
        || e?.__unauthorized
      if (retriable) {
        this.logger.warn(`newapi proof retry (${scope} ${JSON.stringify(context)}): ${e?.__proofCode ?? 'unauthorized'}`)
        // 不强制作废会话：由 getSession 判断（有效复用/临期 refresh 续期/失效自动重登）后重签 proof 再试
        return await attempt()
      }
      throw e
    }
  }

  /**
   * 管理用户启停/升降角色（需 proof，scope=admin.user.manage）。
   * 注意：add_quota 等额度操作不在 proof 范围（adminUserManageActions 仅 4 项），走 manageQuota。
   */
  async manageUser(id: number, action: 'enable' | 'disable' | 'promote' | 'demote'): Promise<any> {
    return this.withAdminProof('admin.user.manage', { user_id: id, action }, headers =>
      this.requestAsRaw<any>(this.adminCredential, 'POST', '/api/user/manage', { id, action }, undefined, headers))
  }

  /** 删除用户（需 proof，scope=admin.user.delete） */
  async deleteUserWithProof(id: number): Promise<any> {
    return this.withAdminProof('admin.user.delete', { user_id: id }, headers =>
      this.requestAsRaw<any>(this.adminCredential, 'DELETE', `/api/user/${id}`, undefined, undefined, headers))
  }

  /** 创建管理员级用户（需 proof，scope=admin.user.create；普通用户 role<admin 无需 proof） */
  async createAdminUserWithProof(payload: { username: string, password: string, display_name: string, role: number }): Promise<any> {
    return this.withAdminProof('admin.user.create', { role: payload.role }, headers =>
      this.requestAsRaw<any>(this.adminCredential, 'POST', '/api/user/', payload, undefined, headers))
  }
}
