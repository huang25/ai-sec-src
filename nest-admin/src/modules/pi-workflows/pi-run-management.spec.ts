import { Reflector } from '@nestjs/core'
import { RbacGuard } from '~/modules/auth/guards/rbac.guard'
import { PiResourceService } from './pi-resource.service'
import { PiRunEntity, PiRunStatus } from './pi-run.entity'
import { PiWorkflowController } from './pi-workflow.controller'
import { PiWorkflowEntity } from './pi-workflow.entity'
import { PiWorkflowService } from './pi-workflow.service'

jest.mock('~/modules/gateway/key/key.service', () => ({ GwKeyService: class {} }))
jest.mock('~/modules/netdisk/permission/file-permission.service', () => ({ FilePermissionService: class {} }))
jest.mock('~/modules/netdisk/storage/minio.service', () => ({ MinioService: class {}, decodeMetaValue: (value: string) => value }))
jest.mock('~/modules/system/menu/menu.service', () => ({ MenuService: class {} }))
jest.mock('~/modules/pi-catalog/pi-ext-system.service', () => ({ PiExtSystemService: class {} }))
jest.mock('~/modules/pi-catalog/pi-mcp.service', () => ({ PiMcpService: class {} }))
jest.mock('./pi-model-policy.service', () => ({ PiModelPolicyService: class {} }))
jest.mock('~/modules/user/user.service', () => ({ UserService: class {} }))

function fixture(permissions: string[] = []) {
  const run: any = { id: 'run', userId: 20, tenantId: 'user:20', task: '任务', workflowName: 'AI-COURSE', workflowVersion: 1, status: PiRunStatus.INTERRUPTED, runtimeStateRef: 'checkpoint', configSnapshot: {}, authorizationSnapshot: { resources: [], allowOutputExport: true }, modelRef: 'newapi/model', resumeCount: 0 }
  const repository = {
    findOne: jest.fn(async ({ where }) => !where.userId || where.userId === run.userId ? run : null),
    findAndCount: jest.fn(async ({ where }) => !where.userId || where.userId === run.userId ? [[run], 1] : [[], 0]),
  }
  const manager = { findOne: jest.fn(async (entity: any) => entity === PiRunEntity
    ? run
    : entity === PiWorkflowEntity ? { definition: { sandbox: { timeoutSec: 600 } } } : null), save: jest.fn(), insert: jest.fn(), update: jest.fn() }
  const dataSource = { query: jest.fn(async () => [{ id: 20, name: '原执行人' }]), transaction: jest.fn(async (fn: any) => fn(manager)) }
  const service = Object.create(PiWorkflowService.prototype) as PiWorkflowService
  Object.assign(service, { runRepository: repository, dataSource, menus: { getPermissions: async () => permissions }, scopes: { resolve: jest.fn(async (userId: number) => ({ userId, tenantId: `user:${userId}` })) }, models: { authorize: jest.fn() }, resources: { read: jest.fn(), writeOutput: jest.fn() }, logger: { warn: jest.fn() } })
  return { service, run, repository, manager, dataSource }
}

describe('工作流运行记录数据范围', () => {
  const originalSwitch = process.env.PI_RUNTIME_SUBMISSIONS_ENABLED
  beforeEach(() => {
    process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = 'true'
  })
  afterAll(() => {
    if (originalSwitch === undefined)
      delete process.env.PI_RUNTIME_SUBMISSIONS_ENABLED
    else process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = originalSwitch
  })

  it('普通查看者与工作流定义管理员仍只能访问本人运行', async () => {
    for (const permissions of [[], ['pi-workflow:manage']]) {
      const f = fixture(permissions)
      expect((await f.service.listRuns(10)).items).toEqual([])
      expect(f.repository.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 'user:10', userId: 10 } }))
      await expect(f.service.getRun('run', 10)).rejects.toThrow('运行记录不存在')
      await expect(f.service.cancel('run', 10)).rejects.toThrow('运行记录不存在')
      await expect(f.service.requestRecoveryData('run', 'inspect', 10, 'request', false)).rejects.toThrow('运行记录不存在')
      expect(f.dataSource.transaction).not.toHaveBeenCalled()
      expect((await f.service.getRun('run', 20)).userName).toBe('原执行人')
    }
  })

  it('管理运行记录可分页查看所有运行、查看他人详情，撤权立即恢复本人范围', async () => {
    const permissions = ['pi-workflow:run:manage']
    const f = fixture(permissions)
    expect((await f.service.listRuns(10, 2, 10)).items[0]).toMatchObject({ userId: 20, userName: '原执行人' })
    expect(f.repository.findAndCount).toHaveBeenCalledWith(expect.objectContaining({ where: {}, skip: 10, take: 10 }))
    expect(await f.service.getRun('run', 10)).toMatchObject({ userId: 20, tenantId: 'user:20' })
    permissions.length = 0
    await expect(f.service.getRun('run', 10)).rejects.toThrow('运行记录不存在')
  })

  it('管理员取消他人运行保留执行身份，并记录真实操作人', async () => {
    const f = fixture(['pi-workflow:run:manage'])
    jest.spyOn(f.service as any, 'setTerminal').mockResolvedValue(undefined)
    await f.service.cancel('run', 10)
    expect(f.manager.findOne).toHaveBeenCalledWith(PiRunEntity, expect.objectContaining({ where: { id: 'run', userId: 20, tenantId: 'user:20' } }))
    expect(f.manager.insert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: { userId: 20, actorId: 10 } }))
  })

  it('管理员继续他人任务仍用原执行账号授权，审计记录点击者', async () => {
    const f = fixture(['pi-workflow:run:manage'])
    jest.spyOn(f.service as any, 'resolveCapabilities').mockResolvedValue({ snapshot: {} })
    jest.spyOn(f.service as any, 'enqueue').mockResolvedValue(undefined)
    await f.service.resume('run', 10, 'request')
    expect((f.service as any).models.authorize).toHaveBeenCalledWith('newapi/model', 20)
    expect(f.run.userId).toBe(20)
    expect(f.run.status).toBe(PiRunStatus.RECOVERING)
    expect(f.manager.insert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: expect.objectContaining({ actorId: 10, executionUserId: 20 }) }))
  })

  it('管理员重新运行创建新任务，使用点击者身份并绑定原运行输入', async () => {
    const f = fixture(['pi-workflow:run:manage'])
    f.run.status = PiRunStatus.FAILED
    f.run.authorizationSnapshot.resources = [{ id: 'resource', ownerId: 20 }]
    const submit = jest.spyOn(f.service, 'submit').mockResolvedValue({ id: 'new-run' } as any)
    const insert: any = { insert: () => insert, into: () => insert, values: () => insert, orIgnore: () => insert, execute: jest.fn() }
    Object.assign(f.service, { eventRepository: { createQueryBuilder: () => insert } })
    await f.service.rerun('run', 10, 'request')
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ resource_ids: ['resource'] }), 10, { resourceOwnerId: 20, sourceRunId: 'run' })
  })

  it('旧任务预算耗尽后继续，保留累计用量并增加 200 次模型生成和 200 次工具调用', async () => {
    const f = fixture()
    f.run.interruptionCode = 'RECOVERY_BUDGET_EXHAUSTED'
    f.run.executionBudget = {
      version: 1,
      maxDurationMs: 600000,
      elapsedMs: 120000,
      maxToolCalls: 96,
      toolCalls: 30,
      maxModelGenerations: 24,
      modelGenerations: 24,
    }
    jest.spyOn(f.service as any, 'resolveCapabilities').mockResolvedValue({ snapshot: {} })
    jest.spyOn(f.service as any, 'enqueue').mockResolvedValue(undefined)

    await f.service.resume('run', 20, 'request')

    expect(f.run.executionBudget).toMatchObject({
      maxDurationMs: 1200000,
      elapsedMs: 120000,
      maxToolCalls: 296,
      toolCalls: 30,
      maxModelGenerations: 224,
      modelGenerations: 24,
    })
  })

  it('管理员补交和写回他人产物保留原输出归属', async () => {
    const f = fixture(['pi-workflow:run:manage'])
    f.run.status = PiRunStatus.SUCCEEDED
    f.run.result = { artifacts: ['report.pdf'] }
    jest.spyOn(f.service as any, 'dispatchMaintenance').mockResolvedValue(undefined)
    await f.service.retryDelivery('run', 10, 'request')
    expect(f.run.recoveryStorage).toMatchObject({ action: 'delivery', actorId: 10 })
    expect(f.manager.findOne).toHaveBeenCalledWith(PiRunEntity, expect.objectContaining({ where: { id: 'run', userId: 20, tenantId: 'user:20' } }))
    f.dataSource.query.mockResolvedValue([])
    jest.spyOn(f.service, 'downloadArtifact').mockResolvedValue({ path: 'report.pdf', content: Buffer.from('report').toString('base64') } as any)
    await f.service.writeBackArtifact('run', 'artifact', 10)
    expect((f.service as any).resources.writeOutput).toHaveBeenCalledWith('pi-output/20/run/artifact/report.pdf', Buffer.from('report'), 20)
  })

  it('运行管理者只能复用已登记运行的资源，不能任意读取其他团队文件', async () => {
    const permissions = ['pi-workflow:run:manage']
    const query = jest.fn(async () => [{ id: 'resource' }])
    const resources = { manager: { query }, find: async () => [{ id: 'resource', objectKey: 'netdisk/team/video.mp4', userId: 20 }] }
    const service = new PiResourceService(resources as any, { tryStat: async () => ({ size: 10, metaData: { 'uploader-id': '20' } }) } as any, { getLimitedRoleIds: async () => [2], resolvePermission: async () => ({ canRead: false }) } as any, { findUserById: async () => ({ id: 10 }) } as any, { resolve: async () => ({ tenantId: 'user:20' }) } as any, { getPermissions: async () => permissions } as any)
    await expect(service.authorize(['resource'], 10, 20)).resolves.toMatchObject([{ id: 'resource', ownerId: 20 }])
    query.mockResolvedValue([])
    await expect(service.authorize(['resource'], 10, 20)).rejects.toThrow('无权访问')
    permissions.length = 0
    query.mockClear()
    await expect(service.authorize(['resource'], 10, 20)).rejects.toThrow('无权访问')
    expect(query).not.toHaveBeenCalled()
  })

  it('授权快照保留提交顺序与原始对象键，供批量产物按 file-N 回填', async () => {
    const objects = [
      { id: 'r2', objectKey: 'netdisk/pharmacy/20/b.pdf', userId: 20 },
      { id: 'r1', objectKey: 'netdisk/pharmacy/20/a.pdf', userId: 20 },
    ]
    const resources = {
      find: jest.fn(async () => objects),
      manager: { query: jest.fn(async () => []) },
    }
    const service = new PiResourceService(
      resources as any,
      { tryStat: async () => ({ size: 10, metaData: { 'uploader-id': '20' } }) } as any,
      { getLimitedRoleIds: async () => null, resolvePermission: jest.fn() } as any,
      { findUserById: jest.fn() } as any,
      { resolve: async () => ({ tenantId: 'user:20' }) } as any,
      { getPermissions: jest.fn() } as any,
    )
    const grants = await service.authorize(['r1', 'r2'], 20, 20)
    expect(grants.map(grant => grant.id)).toEqual(['r1', 'r2'])
    expect(grants.map(grant => grant.objectKey)).toEqual([
      'netdisk/pharmacy/20/a.pdf',
      'netdisk/pharmacy/20/b.pdf',
    ])
  })

  it('管理运行记录覆盖记录的全部动作，但不授予工作流定义发布权限', async () => {
    const permissions = ['pi-workflow:run:manage']
    const guard = new RbacGuard(new Reflector(), { getPermissionsCache: async () => permissions } as any)
    const context = (method: string): any => ({ getHandler: () => PiWorkflowController.prototype[method], getClass: () => PiWorkflowController, switchToHttp: () => ({ getRequest: () => ({ user: { uid: 10, roles: [] } }) }) })
    for (const method of ['workflows', 'list', 'get', 'events', 'stream', 'listArtifacts', 'downloadArtifact', 'cancel', 'resume', 'rerun', 'retryDelivery', 'recoveryData', 'writeBackArtifact'])
      await expect(guard.canActivate(context(method))).resolves.toBe(true)
    await expect(guard.canActivate(context('publish'))).rejects.toThrow()
    permissions.splice(0, permissions.length, 'pi-workflow:view')
    await expect(guard.canActivate(context('get'))).resolves.toBe(true)
    await expect(guard.canActivate(context('resume'))).rejects.toThrow()
    permissions.push('pi-workflow:run')
    for (const method of ['cancel', 'resume', 'rerun', 'retryDelivery', 'recoveryData', 'writeBackArtifact'])
      await expect(guard.canActivate(context(method))).resolves.toBe(true)
  })
})
