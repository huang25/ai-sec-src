// Deterministic fixtures for the report prototype. These values are never AI measurements.
export const matLabels = ['是何', '为何', '如何', '若何']
export const bloomLabels = ['记忆', '理解', '应用', '分析', '评价', '创造']
export const teacherDimensions = ['教学设计', '授导互动', '思维激发', '评价反馈', '课堂调控', '技术融合']
export const studentDimensions = ['目标达成度', '思维发生度', '过程参与度']
export const effectSubdimensions = [
  ['教学目标可达性', '核心内容关联性', '教学环节完整性'],
  ['授导逻辑清晰度', '授导方式多样性', '互动有效性'],
  ['提问方式丰富度', '思维指向高阶性', '思维过程引导性'],
  ['评价内容聚焦性', '反馈指向明确性', '反馈及时性'],
  ['课堂秩序稳定性', '节奏合理性', '氛围正向性'],
  ['技术应用适切性', '技术支持有效性', '技术融合创新性'],
  ['知识理解', '方法运用', '迁移应用'],
  ['思维深度', '思维广度', '思维自主性'],
  ['行为参与', '认知参与', '情感参与'],
]
export const schoolStages: Record<string, string[]> = {
  小学: ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
  初中: ['七年级', '八年级', '九年级'],
  高中: ['高一年级', '高二年级', '高三年级'],
  其他: ['其他'],
}
export const schoolSubjects = [
  '语文', '数学', '英语', '音乐', '物理', '化学', '美术', '体育',
  '历史', '生物', '地理', '科学', '道德与法治', '信息技术', '其他',
]
export const relatedFilePattern = /\.(docx?|pptx?|xlsx?|pdf|zip)$/i

function divide(n: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  const values = weights.map((w) => Math.floor((n * w) / sum))
  const remaining = n - values.reduce((a, b) => a + b, 0)
  for (let i = 0; i < remaining; i++) values[i % values.length]++
  return values
}

export interface ReportMetricsBase {
  title?: string
  segments: { name: string; start: number; seconds: number; notes: string }[]
  knowledge: string[]
  speechRate: number
  teacherRatio: number
  studentRatio: number
  questionCount: number
  highOrder: number
  [key: string]: unknown
}

export function reportMetrics(base: ReportMetricsBase): Record<string, unknown> {
  if ((base as Record<string, unknown>).metricsVersion === 3) return base as Record<string, unknown>
  const seed = [...(base.title || '')].reduce((a, c) => a + c.charCodeAt(0), 0)
  const totalSeconds = base.segments.reduce((a, s) => a + s.seconds, 0)
  const questions = base.questionCount
  const high = base.highOrder
  const bloom = [...divide(questions - high, [2, 3, 2]), ...divide(high, [3, 2, 1])]
  const mat = divide(questions, [3, 3, 2, 1])
  const teacherScores = teacherDimensions.map((_, i) => 60 + ((seed + i * 7) % 31))
  const studentScores = studentDimensions.map((_, i) => 65 + ((seed + i * 9) % 24))
  let teacherTime = 0
  let studentTime = 0
  const st: { x: number; y: number }[] = [{ x: 0, y: 0 }]
  const segmentBehavior = base.segments.map((segment) => {
    const teacher = (segment.seconds * base.teacherRatio) / 100
    const student = segment.seconds - teacher
    teacherTime += teacher / 60
    st.push({ x: teacherTime, y: studentTime })
    studentTime += student / 60
    st.push({ x: teacherTime, y: studentTime })
    return { name: segment.name, teacher: Math.round(teacher), student: Math.round(student) }
  })
  const feedback = ['教师评价', '学生互评', '自我评价']
  const effectRows = [...teacherDimensions, ...studentDimensions].map((name, i) => ({
    name,
    group: i < 6 ? '教师维度' : '学生维度',
    score: i < 6 ? teacherScores[i] : studentScores[i - 6],
    children: effectSubdimensions[i].map((label, j) => ({
      name: label,
      score: Math.round((3 + ((seed + i + j) % 18) / 10) * 10) / 10,
      text: '演示观察：结合课堂过程与具体表现，描述该维度的证据及可改进之处。',
    })),
  }))
  return {
    ...base,
    metricsVersion: 3,
    totalSeconds,
    rt: base.teacherRatio / 100,
    ch: Math.round(Math.min(2 * Math.min(base.teacherRatio / 100, base.studentRatio / 100), 0.6) * 0.65 * 100) / 100,
    st,
    segmentBehavior,
    speech: Array.from({ length: 14 }, (_, i) => ({
      x: Math.round(((i * totalSeconds) / 13 / 60) * 10) / 10,
      y: i === 0 || i === 13 ? 0 : base.speechRate + ((seed + i * 17) % 61) - 30,
    })),
    words: [...new Set([...base.knowledge, '观察', '问题', '方法', '思考', '小组', '讨论', '比较', '理解', '应用', '结论', '学习'])].map((name, i) => ({ name, count: Math.max(3, 32 - i * 2 + (seed % 5)) })),
    mat,
    bloom,
    open: divide(questions, [3, 1]),
    questionChain: ['情境中的核心问题', '概念与方法探究', '证据比较与解释', '迁移应用与反思'],
    answers: [2, 4, 6, 3, 2, 1],
    response: [questions - 2, 2],
    teachingStrategies: [3, 15, 4, 2, 3],
    strategyLabels: ['引起注意', '集体授导', '互动探究', '迁移拓展', '总结评价'],
    icap: [9, 5, 6, 3],
    icapLabels: ['P 被动', 'A 主动', 'C 建构', 'I 交互'],
    icapSegments: base.segments.map((s, i) => ({ name: s.name, values: [3 + (i % 2), 1 + (i % 2), 2 + (i % 3), 1 + (i % 2)] })),
    interaction: [4, 3, 2],
    interactionLabels: ['同伴互助', '小组研讨', '展示互评'],
    feedback: [10, 4, 2],
    feedbackLabels: feedback,
    feedbackContent: [7, 5, 4],
    feedbackContentLabels: ['知识结果', '认知过程', '学习态度'],
    feedbackMethods: [9, 5, 2],
    feedbackMethodLabels: ['口头评价', '书面评价', '表现性评价'],
    feedbackPurposes: [8, 5, 3],
    feedbackPurposeLabels: ['诊断', '激励', '改进'],
    teacherScores,
    studentScores,
    effectRows,
    effectIndex: Math.round(([...teacherScores, ...studentScores].reduce((a, b) => a + b, 0) / 9) * 100) / 100,
  }
}
