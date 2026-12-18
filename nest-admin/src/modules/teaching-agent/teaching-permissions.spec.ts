import type { ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { RbacGuard } from '~/modules/auth/guards/rbac.guard'
import { TeachingAgentController } from './teaching-agent.controller'
import { TeachingAgentService } from './teaching-agent.service'

jest.mock('~/modules/auth/auth.service', () => ({ AuthService: class {} }))
jest.mock('~/modules/netdisk/storage/minio.service', () => ({ MinioService: class {} }))
jest.mock('~/modules/pi-workflows/pi-resource.service', () => ({ PiResourceService: class {} }))
jest.mock('~/modules/pi-workflows/pi-workflow.service', () => ({ PiWorkflowService: class {} }))
jest.mock('~/modules/system/menu/menu.service', () => ({ MenuService: class {} }))
jest.mock('~/modules/user/user.service', () => ({ UserService: class {} }))

const permission = (action: string) => `agent-app:teaching:${action}`

function fixture(actions: string[], roles: string[] = []) {
  const permissions = actions.map(permission)
  const task: any = { id: 7, course: '课程', createdBy: 10, awaitingReview: true, status: 'awaiting_review', runId: null }
  const tasks = {
    findOne: jest.fn(async () => task),
    create: jest.fn(value => ({ id: 7, ...value })),
    save: jest.fn(async value => value),
    update: jest.fn(),
  }
  const workflows = { submit: jest.fn(), resume: jest.fn(async () => ({ id: 'run', status: 'interrupted' })), retryDelivery: jest.fn() }
  const runs = { findOne: jest.fn(async () => ({ id: 'run', userId: 20 })) }
  const minio = { tryStat: jest.fn(async () => ({ size: 100 })) }
  const resources = { register: jest.fn(async () => ({ id: 'resource' })) }
  const users = { findUserById: jest.fn(async () => ({ username: 'owner' })) }
  const logs = { create: jest.fn(value => value), save: jest.fn() }
  const service = new TeachingAgentService(tasks as any, {} as any, logs as any, runs as any, minio as any, resources as any, workflows as any, users as any)
  const menus = { getPermissions: jest.fn(async () => permissions) }
  const controller = new TeachingAgentController(service, menus as any)
  const user: any = { uid: 10, roles }
  async function guard(handler: string) {
    const context = {
      getHandler: () => TeachingAgentController.prototype[handler],
      getClass: () => TeachingAgentController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext
    return new RbacGuard(new Reflector(), {
      getPermissionsCache: async () => permissions,
    } as any).canActivate(context)
  }
  return { controller, service, workflows, task, tasks, user, guard }
}

describe('课程操作权限与数据范围', () => {
  it.each(['evaluate', 'manage'])('%s 可以启动课程，使用点击者身份', async (action) => {
    const f = fixture(['list', action])
    const resubmit = jest.spyOn(f.service as any, 'resubmit').mockResolvedValue(undefined)
    await f.guard('startTask')
    await f.controller.startTask(7, {} as any, f.user)
    expect(resubmit).toHaveBeenCalledWith(f.task, 10)
  })

  it.each(['startTask', 'batchStartTasks', 'retryTask'])('仅查看和上传不能执行 %s', async (method) => {
    const f = fixture(['list', 'submit'])
    await f.guard(method)
    const result = method === 'batchStartTasks'
      ? f.controller.batchStartTasks({ ids: [7] }, f.user)
      : method === 'retryTask' ? f.controller.retryTask(7, f.user) : f.controller.startTask(7, {} as any, f.user)
    await expect(result).rejects.toThrow('无权执行测评')
  })

  it('执行本人课程无需管理所有课程，访问他人课程仍被拒绝', async () => {
    const f = fixture(['list', 'evaluate'])
    f.task.createdBy = 99
    const resubmit = jest.spyOn(f.service as any, 'resubmit').mockResolvedValue(undefined)
    await expect(f.controller.startTask(7, {} as any, f.user)).rejects.toThrow('不可启动')
    expect(resubmit).not.toHaveBeenCalled()
  })

  it('管理所有课程可代启动，消耗仍归点击者', async () => {
    const f = fixture(['list', 'manage'])
    f.task.createdBy = 99
    const resubmit = jest.spyOn(f.service as any, 'resubmit').mockResolvedValue(undefined)
    await f.controller.startTask(7, {} as any, f.user)
    expect(resubmit).toHaveBeenCalledWith(f.task, 10)
  })

  it('无执行权限不能通过 requires_review=false 自动启动', async () => {
    const f = fixture(['list', 'submit'])
    await f.guard('createTask')
    const task = await f.controller.createTask({ object_key: 'netdisk/teaching/10/file.mp4', course: '课程', requires_review: false } as any, f.user)
    expect(task.status).toBe('awaiting_review')
    expect(f.workflows.submit).not.toHaveBeenCalled()
  })

  it('执行测评包含本人课程继续能力，沿用原执行账号', async () => {
    const f = fixture(['list', 'evaluate'])
    f.task.runId = 'run'
    f.task.status = 'interrupted'
    await f.guard('resumeTask')
    await f.controller.resumeTask(7, { request_id: 'request' }, f.user)
    expect(f.workflows.resume).toHaveBeenCalledWith('run', 20, 'request', 10)
  })

  it('继续和补交不能通过他人课程 ID 越权', async () => {
    const f = fixture(['list', 'evaluate'])
    Object.assign(f.task, { runId: 'run', createdBy: 99 })
    await expect(f.controller.resumeTask(7, { request_id: 'request' }, f.user)).rejects.toThrow('无权继续')
    await expect(f.controller.retryDelivery(7, { request_id: 'request' }, f.user)).rejects.toThrow('无权补交')
    expect(f.workflows.resume).not.toHaveBeenCalled()
    expect(f.workflows.retryDelivery).not.toHaveBeenCalled()
  })

  it('管理所有课程覆盖记录全部动作，但不隐含规则管理', async () => {
    const f = fixture(['manage'])
    for (const method of ['listTasks', 'getTaskDetail', 'uploadMedia', 'createTask', 'resumeTask', 'retryDelivery', 'updateTask', 'deleteTask', 'exportTask', 'listOperationLogs'])
      await expect(f.guard(method)).resolves.toBe(true)
    await expect(f.guard('createRule')).rejects.toThrow()
    f.task.createdBy = 99
    f.task.runId = 'run'
    f.task.status = 'interrupted'
    await f.controller.resumeTask(7, { request_id: 'request' }, f.user)
    expect(f.workflows.resume).toHaveBeenCalledWith('run', 20, 'request', 10)
  })

  it('细分按钮仍可以单独控制编辑、删除和导出', async () => {
    const f = fixture(['list', 'evaluate'])
    for (const method of ['updateTask', 'deleteTask', 'exportTask', 'createRule', 'listOperationLogs', 'uploadMedia'])
      await expect(f.guard(method)).rejects.toThrow()
  })

  it('排队、运行、中断和恢复中的任务禁止重复开始或重跑', async () => {
    const f = fixture(['list', 'evaluate'])
    for (const status of ['queued', 'running', 'interrupted', 'recovering']) {
      f.task.status = status
      await expect(f.controller.startTask(7, {} as any, f.user)).rejects.toThrow()
      await expect(f.controller.retryTask(7, f.user)).rejects.toThrow()
    }
  })

  it('仅查看不能执行；超管保留操作能力', async () => {
    await expect(fixture(['list']).controller.startTask(7, {} as any, fixture(['list']).user)).rejects.toThrow('无权执行测评')
    const f = fixture([], ['admin'])
    jest.spyOn(f.service as any, 'resubmit').mockResolvedValue(undefined)
    await expect(f.guard('startTask')).resolves.toBe(true)
    await expect(f.controller.startTask(7, {} as any, f.user)).resolves.toMatchObject({ id: 7 })
  })
})
