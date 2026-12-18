import { ServiceUnavailableException } from '@nestjs/common'

/**
 * 只按字符串读取环境变量。不复用 Partial<NodeJS.ProcessEnv>：后者由 genEnvTypes 从 .env
 * 生成，字段被固化为字面量类型（如 PI_RUNTIME_SUBMISSIONS_ENABLED: 'true'），反而无法传入
 * 本函数需要校验的 'false'/'invalid' 等值。process.env（string | undefined）与本类型兼容。
 */
type EnvLike = Record<string, string | undefined>

/** 部署环境可限制可执行的智能体；未配置时保留原有工作流范围。 */
export function assertPiWorkflowAllowed(workflow: string, environment: EnvLike = process.env) {
  const allowed = environment.PI_RUNTIME_ALLOWED_WORKFLOWS
  if (allowed !== undefined && !allowed.split(',').map(name => name.trim()).includes(workflow))
    throw new ServiceUnavailableException('当前部署环境未启用该智能体')
}

export function assertPiSubmissionAllowed(environment: EnvLike = process.env) {
  const production = environment.NODE_ENV === 'production'
  const enabled = environment.PI_RUNTIME_SUBMISSIONS_ENABLED ?? (production ? 'false' : 'true')
  if (!['true', 'false'].includes(enabled))
    throw new ServiceUnavailableException('工作流提交开关配置不合法')
  if (enabled !== 'true')
    throw new ServiceUnavailableException('工作流提交已暂停；运行中的任务会继续执行完成')
}
