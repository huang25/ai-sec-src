import { TeachingAgentService } from './teaching-agent.service'

jest.mock('~/modules/netdisk/storage/minio.service', () => ({ MinioService: class {} }))
jest.mock('~/modules/pi-workflows/pi-resource.service', () => ({ PiResourceService: class {} }))
jest.mock('~/modules/pi-workflows/pi-workflow.service', () => ({ PiWorkflowService: class {} }))
jest.mock('~/modules/user/user.service', () => ({ UserService: class {} }))

function fixture(runOverrides: Record<string, unknown> = {}, missingRun = false) {
  const task: any = { id: 21, createdBy: 1, status: 'interrupted', runId: 'run', awaitingReview: false, error: '旧提示' }
  const run: any = missingRun ? null : { id: 'run', userId: 1, status: 'interrupted', runtimeStateRef: 'run', ...runOverrides }
  const qb: any = {}
  for (const method of ['orderBy', 'skip', 'take', 'where', 'andWhere'])
    qb[method] = jest.fn(() => qb)
  qb.getManyAndCount = jest.fn(async () => [[task], 1])
  const tasks = { findOne: jest.fn(async () => task), createQueryBuilder: () => qb, save: jest.fn(async value => value) }
  const runs = { find: jest.fn(async () => run ? [run] : []), findOne: jest.fn(async () => run) }
  const workflows = {
    cancel: jest.fn(async () => ({ ...run, status: 'cancelled' })),
    recoveryView: (value: any) => value ? { available: !!value.runtimeStateRef && !value.recoveryStorage?.purged, canResume: value.status === 'interrupted' && !!value.runtimeStateRef && !value.recoveryStorage?.purged && !value.interruptionCode } : null,
  }
  const service = new TeachingAgentService(tasks as any, {} as any, {} as any, runs as any, {} as any, {} as any, workflows as any, {} as any)
  return { service, tasks, task, run, workflows }
}

describe('课程列表与详情使用相同的恢复状态', () => {
  it('可恢复的中断任务在列表和详情均可继续', async () => {
    const { service } = fixture()
    const list = await service.listTasks(1, { page: 1, pageSize: 40 } as any)
    const detail = await service.getTaskDetail(21, 1, false)
    expect(list.items[0].status).toBe('interrupted')
    expect((list.items[0] as any).recovery?.canResume).toBe(true)
    expect(detail.recovery).toEqual((list.items[0] as any).recovery)
  })

  it.each([
    [{ runtimeStateRef: null }, false],
    [{ recoveryStorage: { purged: true } }, false],
    [{ interruptionCode: 'RECOVERY_PURGED' }, false],
    [{ cancelRequestedAt: new Date() }, false],
    [{}, true],
  ])('无法恢复的中断任务归为失败，可重新测评 (%j)', async (override, missing) => {
    const { service, task } = fixture(override, missing)
    const list = await service.listTasks(1, { page: 1, pageSize: 40 } as any)
    const detail = await service.getTaskDetail(21, 1, false)
    expect(list.items[0].status).toBe('failed')
    expect(detail.status).toBe('failed')
    expect(detail.error).not.toMatch(/检查点|PI|runtime/i)
    expect((service as any).canOperate(task, 'retry', 1, false)).toBe(true)
  })

  it.each(['RECOVERY_RECONCILIATION_REQUIRED', 'RECOVERY_INCOMPATIBLE'])('暂时需管理员处理仍保留原任务 (%s)', async (interruptionCode) => {
    const { service } = fixture({ interruptionCode })
    const detail = await service.getTaskDetail(21, 1, false)
    expect(detail.status).toBe('interrupted')
    expect(detail.recovery?.canResume).toBe(false)
  })

  it('直接重新测评也先同步状态，无需先打开列表或详情', async () => {
    const { service } = fixture({ runtimeStateRef: null })
    const resubmit = jest.spyOn(service as any, 'resubmit').mockResolvedValue(undefined)
    jest.spyOn(service as any, 'recordOperation').mockResolvedValue(undefined)
    await service.retryTask(21, 1, false)
    expect(resubmit).toHaveBeenCalled()
  })

  it('中断任务可主动重新测评，先结束原运行，再按当前操作者发起新运行', async () => {
    const { service, workflows, task } = fixture()
    const resubmit = jest.spyOn(service as any, 'resubmit').mockResolvedValue(undefined)
    jest.spyOn(service as any, 'recordOperation').mockResolvedValue(undefined)
    await service.retryTask(21, 1, false)
    expect(workflows.cancel).toHaveBeenCalledWith('run', 1, 1)
    expect(resubmit).toHaveBeenCalledWith(task, 1)
    expect(workflows.cancel.mock.invocationCallOrder[0]).toBeLessThan(resubmit.mock.invocationCallOrder[0])
  })

  it('恢复中的任务不能重新测评，避免同时执行', async () => {
    const { service, workflows } = fixture({ status: 'recovering' })
    const resubmit = jest.spyOn(service as any, 'resubmit').mockResolvedValue(undefined)
    await expect(service.retryTask(21, 1, false)).rejects.toThrow('无权重试')
    expect(workflows.cancel).not.toHaveBeenCalled()
    expect(resubmit).not.toHaveBeenCalled()
  })

  it('重新测评提交失败后仍可再次重试', async () => {
    const { service, task } = fixture()
    jest.spyOn(service as any, 'resubmit').mockRejectedValue(new Error('模型暂不可用'))
    await expect(service.retryTask(21, 1, false)).rejects.toThrow('模型暂不可用')
    expect(task.status).toBe('failed')
    expect((service as any).canOperate(task, 'retry', 1, false)).toBe(true)
  })
})
