import { assertPiSubmissionAllowed, assertPiWorkflowAllowed } from './pi-rollout'

describe('部署环境的工作流准入', () => {
  it('mini 仅允许课程任务，不能通过通用工作流接口绕过药单禁用', () => {
    const env = { PI_RUNTIME_ALLOWED_WORKFLOWS: 'AI-COURSE' }
    expect(() => assertPiWorkflowAllowed('AI-COURSE', env)).not.toThrow()
    expect(() => assertPiWorkflowAllowed('pharmacy-prescription', env)).toThrow('当前部署环境未启用该智能体')
    expect(() => assertPiWorkflowAllowed(' AI-COURSE', env)).toThrow()
  })

  it('保留未配置环境的既有行为，空名单禁止所有任务', () => {
    expect(() => assertPiWorkflowAllowed('pharmacy-prescription', {})).not.toThrow()
    expect(() => assertPiWorkflowAllowed('AI-COURSE', { PI_RUNTIME_ALLOWED_WORKFLOWS: '' })).toThrow()
  })

  it('全局暂停优先，开启后不再按用户 ID 限制角色已授权的请求', () => {
    const env: any = { NODE_ENV: 'production', PI_RUNTIME_SUBMISSIONS_ENABLED: 'false', PI_RUNTIME_ENABLED_USER_IDS: '1' }
    expect(() => assertPiSubmissionAllowed(env)).toThrow('工作流提交已暂停；运行中的任务会继续执行完成')
    env.PI_RUNTIME_SUBMISSIONS_ENABLED = 'true'
    expect(() => assertPiSubmissionAllowed(env)).not.toThrow()
    env.PI_RUNTIME_ENABLED_USER_IDS = 'invalid-legacy-value'
    expect(() => assertPiSubmissionAllowed(env)).not.toThrow()
  })

  it('生产默认关闭，开发默认开启，生产显式开启后无需配置用户名单', () => {
    expect(() => assertPiSubmissionAllowed({ NODE_ENV: 'production' })).toThrow('提交已暂停')
    expect(() => assertPiSubmissionAllowed({})).not.toThrow()
    expect(() => assertPiSubmissionAllowed({ NODE_ENV: 'production', PI_RUNTIME_SUBMISSIONS_ENABLED: 'true' })).not.toThrow()
  })

  it('工作流准入提示不向用户暴露执行框架名称', () => {
    const base = { NODE_ENV: 'production', PI_RUNTIME_SUBMISSIONS_ENABLED: 'true', PI_RUNTIME_ENABLED_USER_IDS: '1' }
    const cases: any[] = [
      { ...base, PI_RUNTIME_SUBMISSIONS_ENABLED: 'false' },
      { ...base, PI_RUNTIME_SUBMISSIONS_ENABLED: 'invalid' },
    ]
    for (const env of cases) {
      try {
        assertPiSubmissionAllowed(env)
        throw new Error('预期拒绝提交')
      }
      catch (error) {
        expect(error.message).toContain('工作流')
        expect(error.message).not.toMatch(/PI/i)
      }
    }
  })
})
