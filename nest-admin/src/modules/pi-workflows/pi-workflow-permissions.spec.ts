import { PiWorkflowService } from './pi-workflow.service'

jest.mock('~/modules/gateway/key/key.service', () => ({ GwKeyService: class {} }))
jest.mock('~/modules/netdisk/permission/file-permission.service', () => ({ FilePermissionService: class {} }))
jest.mock('~/modules/system/menu/menu.service', () => ({ MenuService: class {} }))
jest.mock('~/modules/pi-catalog/pi-ext-system.service', () => ({ PiExtSystemService: class {} }))
jest.mock('~/modules/pi-catalog/pi-mcp.service', () => ({ PiMcpService: class {} }))
jest.mock('~/modules/pi-catalog/pi-skill.service', () => ({ PiSkillService: class {} }))
jest.mock('./pi-model-policy.service', () => ({ PiModelPolicyService: class {} }))
jest.mock('./pi-resource.service', () => ({ PiResourceService: class {} }))
jest.mock('./pi-scope.service', () => ({ PiScopeService: class {} }))

describe('课程运行代执行授权', () => {
  const originalSwitch = process.env.PI_RUNTIME_SUBMISSIONS_ENABLED
  beforeEach(() => {
    process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = 'true'
  })
  afterEach(() => {
    if (originalSwitch === undefined)
      delete process.env.PI_RUNTIME_SUBMISSIONS_ENABLED
    else process.env.PI_RUNTIME_SUBMISSIONS_ENABLED = originalSwitch
  })

  function fixture(actions: string[], ownerId = 10, registered = true) {
    const service: PiWorkflowService = Object.create(PiWorkflowService.prototype)
    const query = jest.fn(async () => registered ? [{ created_by: ownerId }] : [])
    const transaction = jest.fn(async () => {
      throw new Error('授权通过，进入恢复事务')
    })
    Object.assign(service, {
      filePermissions: { getLimitedRoleIds: async () => [2] },
      menus: { getPermissions: async () => actions.map(action => `agent-app:teaching:${action}`) },
      dataSource: { query, transaction },
    })
    jest.spyOn(service, 'getRun').mockResolvedValue({ userId: 20, tenantId: 'user:20' } as any)
    return { service, query, transaction }
  }

  it('本人课程即使由其他账号执行，也可以用执行测评权限恢复原账号的运行', async () => {
    const { service, query, transaction } = fixture(['list', 'evaluate'])
    await expect(service.resume('original-run', 20, 'request', 10)).rejects.toThrow('授权通过，进入恢复事务')
    expect(query).toHaveBeenCalledWith(expect.stringContaining('WHERE run_id=$1'), ['original-run'])
    expect(service.getRun).toHaveBeenCalledWith('original-run', 20)
    expect(transaction).toHaveBeenCalledTimes(1)
  })

  it.each([
    { actions: ['list', 'evaluate'], owner: 99, registered: true },
    { actions: ['list'], owner: 99, registered: true },
    { actions: ['evaluate'], owner: 99, registered: true },
    { actions: ['list', 'evaluate', 'manage'], owner: 99, registered: false },
  ])('拒绝越权或未关联课程的运行：%j', async ({ actions, owner, registered }) => {
    const { service, transaction } = fixture(actions, owner, registered)
    await expect(service.resume('original-run', 20, 'request', 10)).rejects.toThrow('无权以他人身份')
    expect(transaction).not.toHaveBeenCalled()
  })

  it('管理所有课程加执行测评权限可以恢复他人课程，仍沿用原执行账号', async () => {
    const { service } = fixture(['manage'], 99)
    await expect(service.resume('original-run', 20, 'request', 10)).rejects.toThrow('授权通过，进入恢复事务')
    expect(service.getRun).toHaveBeenCalledWith('original-run', 20)
  })

  it('课程重新测评前取消原运行也必须通过代执行授权', async () => {
    const allowed = fixture(['manage'], 99)
    await expect(allowed.service.cancel('original-run', 20, 10)).rejects.toThrow('授权通过，进入恢复事务')
    expect(allowed.service.getRun).toHaveBeenCalledWith('original-run', 20)
    const denied = fixture(['list', 'evaluate'], 99)
    await expect(denied.service.cancel('original-run', 20, 10)).rejects.toThrow('无权以他人身份')
    expect(denied.transaction).not.toHaveBeenCalled()
  })
})
