import axios from 'axios'

import { NewapiClientService } from './newapi-client.service'

class SharedRedisMock {
  readonly values = new Map<string, string>()

  async get(key: string) {
    return this.values.get(key) ?? null
  }

  async set(key: string, value: string, ...args: any[]) {
    if (args.includes('NX') && this.values.has(key))
      return null
    this.values.set(key, value)
    return 'OK'
  }

  async del(key: string) {
    return this.values.delete(key) ? 1 : 0
  }

  async eval(_script: string, _keyCount: number, key: string, owner: string) {
    if (this.values.get(key) !== owner)
      return 0
    this.values.delete(key)
    return 1
  }
}

const credentials = { username: 'gateway-admin', password: 'gateway-password' }
const baseUrl = 'http://new-api.test'

function makeResponse(status: number, data: any, headers: Record<string, any> = {}) {
  return { status, data, headers } as any
}

function loginResponse(token: string, expiresInSeconds = 3600, refresh = 'refresh-1') {
  const now = Math.floor(Date.now() / 1000)
  return makeResponse(200, {
    success: true,
    data: {
      access_token: token,
      access_expires_at: now + expiresInSeconds,
      session: { expires_at: now + 86_400 },
      user: { id: 17 },
    },
  }, { 'set-cookie': [`new_api_refresh=${refresh}; Path=/; HttpOnly`] })
}

describe('newapiClientService Redis session sharing', () => {
  let redis: SharedRedisMock
  let services: NewapiClientService[]
  let login: jest.SpyInstance
  let request: jest.SpyInstance

  beforeEach(() => {
    redis = new SharedRedisMock()
    const configService = {
      get: (key: string) => {
        if (key === 'gateway') {
          return {
            newapi: {
              baseUrl,
              timeout: 1000,
              adminUsername: credentials.username,
              adminPassword: credentials.password,
            },
          }
        }
        if (key === 'security')
          return { jwtSecret: 'test-jwt-secret-with-sufficient-entropy' }
        return undefined
      },
    }
    services = Array.from({ length: 2 }, () => new NewapiClientService(configService as any, redis as any))
    login = jest.spyOn(axios, 'post')
    request = jest.spyOn(axios, 'request')
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('shares one encrypted login session across concurrent service instances', async () => {
    let loginCount = 0
    login.mockImplementation(async (url: any) => {
      if (String(url).endsWith('/api/user/login')) {
        loginCount++
        return loginResponse('access-secret')
      }
      throw new Error(`Unexpected POST ${url}`)
    })
    request.mockImplementation(async () => makeResponse(200, { success: true, data: { ok: true } }))

    await Promise.all(Array.from({ length: 12 }, (_, i) =>
      services[i % services.length].get(`/api/test/${i}`)))

    expect(loginCount).toBe(1)
    const cachedValue = [...redis.values.values()].find(value => value.startsWith('v1.'))
    expect(cachedValue).toBeDefined()
    expect(cachedValue).not.toContain('access-secret')
    expect(cachedValue).not.toContain('refresh-1')
    expect([...redis.values.keys()].some(key => key.includes(credentials.password))).toBe(false)
  })

  it('reuses a cached token when new-api does not return an access expiry', async () => {
    let loginCount = 0
    let refreshCount = 0
    login.mockImplementation(async (url: any) => {
      if (String(url).endsWith('/api/user/login')) {
        loginCount++
        const now = Math.floor(Date.now() / 1000)
        return makeResponse(200, {
          success: true,
          data: { access_token: 'access-without-expiry', session: { expires_at: now + 86_400 }, user: { id: 17 } },
        }, { 'set-cookie': ['new_api_refresh=refresh-1; Path=/; HttpOnly'] })
      }
      if (String(url).endsWith('/api/user/auth/refresh'))
        refreshCount++
      throw new Error(`Unexpected POST ${url}`)
    })
    request.mockImplementation(async () => makeResponse(200, { success: true, data: { ok: true } }))

    await Promise.all(services.map(service => service.get('/api/no-access-expiry')))

    expect(loginCount).toBe(1)
    expect(refreshCount).toBe(0)
  })

  it('expires an already-expired absolute session cache entry promptly', async () => {
    const now = Math.floor(Date.now() / 1000)
    const setSpy = jest.spyOn(redis, 'set')

    await (services[0] as any).writeSession(credentials, {
      accessToken: 'expired-access',
      userId: 17,
      expiresAt: now + 3600,
      sessionExpiresAt: now - 60,
      refreshCookie: 'new_api_refresh=expired-refresh',
    })

    expect(setSpy).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'EX', 1)
  })

  it('refreshes once when concurrent requests receive 401 for the shared token', async () => {
    let loginCount = 0
    let refreshCount = 0
    let rejectOldToken = false
    login.mockImplementation(async (url: any) => {
      if (String(url).endsWith('/api/user/login')) {
        loginCount++
        return loginResponse('access-old')
      }
      if (String(url).endsWith('/api/user/auth/refresh')) {
        refreshCount++
        return loginResponse('access-new', 3600, 'refresh-2')
      }
      throw new Error(`Unexpected POST ${url}`)
    })
    request.mockImplementation(async (config: any) => {
      if (rejectOldToken && config.headers.Authorization === 'Bearer access-old')
        return makeResponse(401, { success: false })
      return makeResponse(200, { success: true, data: { ok: true } })
    })

    await services[0].get('/api/warmup')
    rejectOldToken = true
    await Promise.all(Array.from({ length: 8 }, (_, i) =>
      services[i % services.length].get(`/api/concurrent/${i}`)))

    expect(loginCount).toBe(1)
    expect(refreshCount).toBe(1)
    expect(request).toHaveBeenCalledTimes(17)
  })

  it('relogs once after refresh is rejected during concurrent requests', async () => {
    let loginCount = 0
    let refreshCount = 0
    login.mockImplementation(async (url: any) => {
      if (String(url).endsWith('/api/user/login')) {
        loginCount++
        return loginResponse(loginCount === 1 ? 'access-short-lived' : 'access-recovered', loginCount === 1 ? 20 : 3600)
      }
      if (String(url).endsWith('/api/user/auth/refresh')) {
        refreshCount++
        return makeResponse(409, { success: false, code: 'AUTH_REFRESH_RACE' })
      }
      throw new Error(`Unexpected POST ${url}`)
    })
    request.mockImplementation(async () => makeResponse(200, { success: true, data: { ok: true } }))

    await services[0].get('/api/warmup')
    await Promise.all(Array.from({ length: 8 }, (_, i) =>
      services[i % services.length].get(`/api/after-refresh-failure/${i}`)))

    expect(refreshCount).toBe(1)
    expect(loginCount).toBe(2)
  })
})
