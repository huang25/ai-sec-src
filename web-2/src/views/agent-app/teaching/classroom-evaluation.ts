import { ratingForScore } from './score-rating'
import { courseMinutes, type CourseMinuteSection, type TaskLike } from './course-minutes'

export interface AnalysisRule {
  id: string
  name: string
  description: string
  weights: number[]
  mode?: 'system' | 'text'
  content?: string
  custom?: boolean
  dimensions?: Array<{
    name: string
    indicators: Array<{ name: string, score: number }>
  }>
}

export const analysisRules: AnalysisRule[] = [
  { id: 'record', name: '精品课综合评测', description: '参照附件四大维度、八项指标，综合观察课堂质量。', weights: [10, 10, 15, 15, 15, 15, 10, 10] },
  { id: 'observation', name: '教学过程重点评测', description: '附件框架的教学过程重点变体，侧重环节与教学策略（待评审）。', weights: [10, 10, 20, 25, 10, 10, 10, 5] },
  { id: 'summary', name: '教学资源重点评测', description: '附件框架的资源重点变体，侧重设计、练习和数字资源（待评审）。', weights: [10, 10, 10, 10, 15, 20, 15, 10] },
]

const indicators = [
  '教学目标科学合理', '教学内容组织科学', '教学环节流畅紧凑', '教学方法策略适切',
  '信息技术融合有效', '教学设计明确恰当', '作业练习规范科学', '资源完整与摄制规范',
]
const groups = ['目标内容', '目标内容', '教学过程', '教学过程', '教学过程', '教学资源', '教学资源', '技术规范']

export interface ClassroomDimension {
  name: string
  group: string
  weight: number
  score: number | null
  evidence: string
  suggestion: string
}

export interface ClassroomReport {
  rule: AnalysisRule
  dimensions: ClassroomDimension[]
  score: number
  grade: string
  minutesVersion: number
  minutes: CourseMinuteSection[]
  frames: { time: string; title: string; text: string }[]
}

export function classroomReport(task: TaskLike & { templateId?: string; mediaType?: string }): ClassroomReport {
  const rule = analysisRules.find((r) => r.id === task.templateId) || analysisRules[0]
  const scores =
    rule.id === 'observation' ? [4, 4, 4.5, 3.5, 4, 4, 3.5, 4]
    : rule.id === 'summary' ? [4, 4, 4, 4, 3.5, 4.5, 3.5, 4]
    : [4.5, 4, 4, 3.5, 4, 4, 3.5, 4]
  const dimensions: ClassroomDimension[] = indicators.map((name, i) => ({
    name,
    group: groups[i],
    weight: rule.weights[i],
    score: task.mediaType !== 'video' && [4, 7].includes(i) ? null : scores[i],
    evidence: [4, 7].includes(i)
      ? '需结合视频画面核对资源运用与摄制质量。'
      : '演示依据：教学目标、教学活动和练习反馈之间形成基本联系。',
    suggestion: [
      '增加可检测的学习目标。', '明确重点知识的前后联系。', '优化练习与总结时间。',
      '增加学生自主探究与有效反馈。', '核对数字资源与目标的关联。', '补充学习任务单和分层指导。',
      '增加分层练习及评价标准。', '检查音画清晰度、字幕与资源完整性。',
    ][i],
  }))
  const available = dimensions.filter((d) => d.score !== null)
  const weight = available.reduce((n, d) => n + d.weight, 0)
  const score = Math.round((available.reduce((n, d) => n + (d.score as number) * d.weight, 0) / weight) * 20)
  return {
    rule,
    dimensions,
    score,
    grade: ratingForScore(score)?.label || '未评级',
    minutesVersion: 2,
    minutes: courseMinutes(task, rule.id),
    frames: task.mediaType === 'video'
      ? [
          { time: '00:45', title: '课件与板书', text: '演示观察：检查文字清晰度、重点标识及知识组织。' },
          { time: '03:20', title: '师生活动', text: '演示观察：关注教师组织、学生参与及课堂互动。' },
          { time: '08:30', title: '资源与摄制质量', text: '演示观察：检查画面稳定、音画同步及资源呈现。' },
        ]
      : [],
  }
}

export function resolvedClassroomReport(
  task: TaskLike & { templateId?: string; mediaType?: string },
  saved: ClassroomReport | null | undefined,
  fallback: (task: TaskLike & { templateId?: string; mediaType?: string }) => ClassroomReport,
): ClassroomReport {
  const report = saved || fallback(task)
  return report.minutesVersion >= 2
    ? report
    : { ...report, minutesVersion: 2, minutes: courseMinutes(task, report.rule.id) }
}
