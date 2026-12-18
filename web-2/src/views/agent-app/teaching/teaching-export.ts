import { saveAs } from 'file-saver'
import type { ClassroomReport } from './classroom-evaluation'
import { ratingForScore } from './score-rating'
import { originalMediaLabel, type TaskLike } from './teaching-utils'

function xml(text: unknown): string {
  return String(text ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  )
}

function safeArchiveName(name: string | undefined, fallback: string): string {
  return String(name || '').replace(/[\\/<>:"|?*\u0000-\u001f]/g, '_').replace(/[.\s]+$/g, '').trim() || fallback
}

export interface TaskExportLike {
  id: number | string
  title?: string
  course?: string
  teacher?: string
  teachingDate?: string | null
  mediaType?: string
  templateId?: string
  subject?: string
  stage?: string
  grade?: string
  updatedAt?: string
}

/** 单结果模式：直接传报告对象（无版本号信息） */
export type ReportContentLike = Record<string, unknown>

/** 导出用的统一数据模型：HTML / PDF 两种格式共用，保证版式口径一致 */
interface ExportIndicator {
  name: string
  weight: number
  score: number | null
  evidence: string
  suggestion: string
}

interface ExportGroup {
  name: string
  weight: number
  items: ExportIndicator[]
}

interface ExportModel {
  reportTitle: string
  course: string
  ruleName: string
  ruleDesc: string
  ruleMode?: string
  ruleContent: string
  score: number | null
  gradeLabel: string
  info: Array<{ label: string, value: string }>
  groups: ExportGroup[]
  minutes: Array<{ title: string, text: string, details: Array<{ title: string, text: string }> }>
  frames: Array<{ time: string, title: string, text: string }>
  note: string
  generatedAt: string
}

function nowLabel(): string {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function buildModel(task: TaskExportLike, content: ReportContentLike): ExportModel {
  const data = content.unifiedReport as ClassroomReport | undefined
  if (!data) throw new Error('本次运行未产出结构化报告，暂时无法导出。')

  // 按维度组聚合指标，保持报告原始顺序
  const groupNames = [...new Set(data.dimensions.map(d => d.group))]
  const groups: ExportGroup[] = groupNames.map((name) => {
    const items = data.dimensions.filter(d => d.group === name)
    return {
      name,
      weight: items.reduce((n, d) => n + (Number(d.weight) || 0), 0),
      items: items.map(d => ({
        name: d.name,
        weight: Number(d.weight) || 0,
        score: d.score === null || d.score === undefined ? null : Number(d.score),
        evidence: String(d.evidence || ''),
        suggestion: String(d.suggestion || ''),
      })),
    }
  })

  const info: Array<{ label: string, value: string }> = [
    { label: '课程名称', value: task.title || task.course || '未填写' },
    { label: '授课教师', value: task.teacher || '未填写' },
    { label: '学科', value: task.subject || '未填写' },
    { label: '教学日期', value: task.teachingDate || '未填写' },
    { label: '评测规则', value: data.rule?.name || '未命名规则' },
    { label: '证据来源', value: task.mediaType === 'video' ? '课堂视频（语音 + 画面）' : '课堂音频（语音）' },
  ]
  const stageGrade = [task.stage, task.grade].filter(Boolean).join(' / ')
  if (stageGrade) info.push({ label: '学段年级', value: stageGrade })

  const note = task.mediaType !== 'video' && !data.rule?.custom
    ? '本次任务为音频证据，信息技术融合、摄制规范两项因无画面依据未参与评分，总分按其余有效指标权重折算。'
    : ''

  return {
    reportTitle: 'AI课程评测报告',
    course: task.title || task.course || '课堂测评',
    ruleName: data.rule?.name || '未命名规则',
    ruleDesc: data.rule?.description || '',
    ruleMode: data.rule?.mode,
    ruleContent: data.rule?.mode === 'text' ? String(data.rule?.content || '') : '',
    score: data.score != null && Number.isFinite(data.score) ? data.score : null,
    gradeLabel: ratingForScore(data.score)?.label || '未评级',
    info,
    groups,
    minutes: (data.minutes || []).map(m => ({
      title: String(m.title || ''),
      text: String(m.text || ''),
      details: (m.details || []).map(d => ({ title: String(d.title || ''), text: String(d.text || '') })),
    })),
    frames: task.mediaType === 'video'
      ? (data.frames || []).map(f => ({ time: String(f.time || ''), title: String(f.title || ''), text: String(f.text || '') }))
      : [],
    note,
    generatedAt: nowLabel(),
  }
}

// ---------------------------------------------------------------------------
// HTML 导出：正式报告版式（封面信息条 → 评分总览 → 指标分组卡片 → 纪要 → 画面分析）
// ---------------------------------------------------------------------------

const REPORT_CSS = `
*{box-sizing:border-box}
body{margin:0;background:#f9f9f9;color:#1a1a1a;font:14px/1.85 "Microsoft YaHei","PingFang SC","Hiragino Sans GB",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.page{max-width:860px;margin:0 auto;background:#fff;padding:52px 56px 64px;box-shadow:0 2px 24px rgba(31,45,61,.08)}
.rp-head{text-align:center;padding-bottom:22px;border-bottom:2px solid #4a53f8}
.rp-head h1{margin:0 0 6px;font-size:28px;letter-spacing:2px;color:#1a1a1a}
.rp-head .sub{margin:0;color:#838080;font-size:13px;letter-spacing:1px}
.rp-course{margin:26px 0 0;text-align:center;font-size:28px;font-weight:600;color:#1a1a1a}
.rp-rule{margin:6px 0 0;text-align:center;color:#838080;font-size:13px}

.rp-score{margin:26px 0 8px;display:flex;align-items:center;gap:26px;padding:20px 26px;border:1px solid #e9e9f0;border-radius:10px;background:#f6f7ff}
.rp-score .num{font-size:32px;font-weight:700;line-height:1;color:#1a1a1a;letter-spacing:-1px}
.rp-score .num em{font-size:16px;font-style:normal;font-weight:400;color:#999999;margin-left:4px}
.rp-score .meta{flex:1;min-width:0}
.rp-score .meta strong{display:block;font-size:16px;color:#1a1a1a}
.rp-score .meta span{display:block;color:#838080;font-size:13px;margin-top:2px}
.rp-badge{display:inline-block;padding:5px 16px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}
.rp-badge.excellent{background:#e9faf5;color:#2ac8a0;border:1px solid #c4f0e4}
.rp-badge.good{background:#eef0ff;color:#4a53f8;border:1px solid #dce0ff}
.rp-badge.qualified{background:#fdf4e3;color:#ffab00;border:1px solid #f0dcb4}
.rp-badge.improve{background:#fdeced;color:#ff6048;border:1px solid #f2c7c7}

.rp-note{margin:14px 0 0;padding:10px 14px;border-left:3px solid #d9b45c;background:#fdf9ee;color:#ffab00;font-size:16px;border-radius:0 6px 6px 0}

.rp-section{margin-top:34px}
.rp-section > h2{margin:0 0 14px;padding-left:12px;border-left:4px solid #4a53f8;font-size:18px;color:#1a1a1a;letter-spacing:.5px}

table.rp-info{width:100%;border-collapse:collapse;font-size:14px}
table.rp-info th,table.rp-info td{border:1px solid #e9e9f0;padding:9px 12px;text-align:left;vertical-align:top}
table.rp-info th{width:96px;background:#f6f6fa;color:#4d4d4d;font-weight:600;white-space:nowrap}

.rp-group{margin-bottom:22px}
.rp-group-head{display:flex;align-items:baseline;justify-content:space-between;padding:8px 12px;background:#f6f6fa;border:1px solid #e9e9f0;border-radius:6px 6px 0 0;font-size:14px;font-weight:600;color:#1a1a1a}
.rp-group-head em{font-style:normal;font-weight:400;font-size:16px;color:#838080}

.rp-item{padding:14px 16px;border:1px solid #e9e9f0;border-top:none;background:#fff}
.rp-item:last-child{border-radius:0 0 6px 6px}
.rp-item-top{display:flex;align-items:baseline;justify-content:space-between;gap:16px}
.rp-item-top strong{font-size:14px;color:#1a1a1a}
.rp-item-top .val{font-size:16px;color:#838080;white-space:nowrap}
.rp-item-top .val b{font-size:16px;color:#1a1a1a;margin-right:2px}
.rp-bar{height:4px;margin:9px 0 10px;border-radius:2px;background:#eaeff6;overflow:hidden}
.rp-bar i{display:block;height:100%;border-radius:2px;background:#4a53f8}
.rp-bar.excellent i{background:#2ac8a0}
.rp-bar.good i{background:#4a53f8}
.rp-bar.qualified i{background:#ffab00}
.rp-bar.improve i{background:#ff6048}
.rp-item p{margin:3px 0;font-size:14px;color:#4d4d4d}
.rp-item p b{color:#1a1a1a;font-weight:600}
.rp-item p.muted{color:#999999;font-style:italic}

.rp-min{margin-bottom:18px;page-break-inside:avoid}
.rp-min h3{margin:0 0 6px;font-size:16px;color:#4a53f8}
.rp-min p{margin:0;font-size:14px;color:#4d4d4d;white-space:pre-line}
.rp-min .detail{margin-top:12px;padding-left:14px;border-left:3px solid #e9e9f0}
.rp-min .detail h4{margin:0 0 4px;font-size:14px;color:#4d4d4d}

table.rp-frames{width:100%;border-collapse:collapse;font-size:13px}
table.rp-frames th,table.rp-frames td{border:1px solid #e9e9f0;padding:9px 12px;text-align:left;vertical-align:top}
table.rp-frames th{background:#f6f6fa;color:#4d4d4d;font-weight:600}
table.rp-frames td:first-child{width:64px;white-space:nowrap;color:#4a53f8;font-weight:600;font-variant-numeric:tabular-nums}
table.rp-frames td:nth-child(2){width:130px;color:#4d4d4d}

.rp-foot{margin-top:40px;padding-top:14px;border-top:1px solid #e9e9f0;display:flex;justify-content:space-between;color:#999999;font-size:12px}

.empty{padding:14px 16px;border:1px dashed #e9e9f0;border-radius:6px;color:#999999;font-size:13px}

@media screen and (max-width:600px){.page{padding:24px 20px}.rp-score{padding:20px;gap:16px;flex-wrap:wrap}.rp-item-top{flex-wrap:wrap}.rp-foot{gap:12px;flex-wrap:wrap}}
@media print{
  body{background:#fff}
  .page{max-width:none;margin:0;padding:0;box-shadow:none}
  .rp-section{page-break-inside:auto}
  .rp-item,.rp-min,tr{page-break-inside:avoid}
  @page{size:A4;margin:18mm 16mm}
}
`

function renderIndicator(item: ExportIndicator): string {
  const hasScore = item.score !== null && Number.isFinite(item.score)
  const pct = hasScore ? Math.max(0, Math.min(100, (item.score as number) / 5 * 100)) : 0
  const tone = hasScore ? ratingForScore((item.score as number) * 20)?.id || 'unrated' : 'unrated'
  const value = hasScore
    ? `<span class="val"><b>${(item.score as number).toFixed(1)}</b>/ 5 · 权重 ${item.weight}%</span>`
    : `<span class="val">证据不足 · 权重 ${item.weight}%</span>`
  return `<div class="rp-item">
      <div class="rp-item-top"><strong>${xml(item.name)}</strong>${value}</div>
      <div class="rp-bar ${tone}"><i style="width:${pct}%"></i></div>
      ${item.evidence ? `<p><b>评分依据：</b>${xml(item.evidence)}</p>` : ''}
      ${item.suggestion ? `<p><b>改进建议：</b>${xml(item.suggestion)}</p>` : '<p class="muted">暂无针对性建议</p>'}
    </div>`
}

function renderHtmlBody(model: ExportModel): string {
  const rating = ratingForScore(model.score)
  const tone = rating?.id || 'unrated'
  const parts: string[] = []

  parts.push(`<header class="rp-head">
      <h1>${xml(model.reportTitle)}</h1>
      <p class="sub">课堂实录分析</p>
    </header>
    <p class="rp-course">${xml(model.course)}</p>
    <p class="rp-rule">评测规则：${xml(model.ruleName)}</p>`)

  parts.push(`<div class="rp-score">
      <div class="num">${model.score ?? '—'}<em>/ 100</em></div>
      <div class="meta">
        <strong>综合评级：${xml(model.gradeLabel)}</strong>
        <span>${model.ruleDesc ? xml(model.ruleDesc) : '依据所选评测规则逐项打分后加权汇总'}</span>
      </div>
      <span class="rp-badge ${tone}">${xml(rating?.range || '未评级')}</span>
    </div>`)

  if (model.note) parts.push(`<p class="rp-note">${xml(model.note)}</p>`)
  if (model.ruleContent) parts.push(`<div class="rp-section"><h2>评测规则文本</h2><div class="rp-item"><p>${xml(model.ruleContent)}</p></div></div>`)

  parts.push(`<section class="rp-section">
      <h2>一、课程基本信息</h2>
      <table class="rp-info"><tbody>
        ${model.info.map(row => `<tr><th>${xml(row.label)}</th><td>${xml(row.value)}</td></tr>`).join('')}
      </tbody></table>
    </section>`)

  parts.push(`<section class="rp-section">
      <h2>二、评测指标明细</h2>
      ${model.groups.length
        ? model.groups.map(group => `<div class="rp-group">
            <div class="rp-group-head"><span>${xml(group.name)}</span><em>本维度权重合计 ${group.weight}%</em></div>
            ${group.items.map(renderIndicator).join('')}
          </div>`).join('')
        : '<div class="empty">本次运行未产出指标明细。</div>'}
    </section>`)

  parts.push(`<section class="rp-section">
      <h2>三、课程纪要</h2>
      ${model.minutes.length
        ? model.minutes.map(section => `<div class="rp-min">
            <h3>${xml(section.title)}</h3>
            <p>${xml(section.text)}</p>
            ${section.details.map(d => `<div class="detail"><h4>${xml(d.title)}</h4><p>${xml(d.text)}</p></div>`).join('')}
          </div>`).join('')
        : '<div class="empty">本次运行未产出课程纪要。</div>'}
    </section>`)

  if (model.frames.length) {
    parts.push(`<section class="rp-section">
        <h2>四、关键画面分析</h2>
        <table class="rp-frames"><thead><tr><th>时间</th><th>课堂环节</th><th>画面观察</th></tr></thead><tbody>
          ${model.frames.map(f => `<tr><td>${xml(f.time)}</td><td>${xml(f.title)}</td><td>${xml(f.text)}</td></tr>`).join('')}
        </tbody></table>
      </section>`)
  }

  parts.push(`<footer class="rp-foot">
      <span>生成时间：${xml(model.generatedAt)}</span>
      <span>AI课程评测 · 自动化分析结果</span>
    </footer>`)

  return parts.join('\n')
}

function htmlDocument(model: ExportModel): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xml(model.course)}-AI课程评测报告</title><style>${REPORT_CSS}</style></head><body><div class="page">${renderHtmlBody(model)}</div></body></html>`
}

export function makeAnalysisHtml(task: TaskExportLike, content: ReportContentLike): Blob {
  return new Blob([htmlDocument(buildModel(task, content))], { type: 'text/html;charset=utf-8' })
}

export function downloadAnalysisHtml(task: TaskExportLike, content: ReportContentLike): string {
  const name = `${safeArchiveName(task.title || task.course, '课堂')}-AI课程评测报告.html`
  saveAs(makeAnalysisHtml(task, content), name)
  return name
}

// ---------------------------------------------------------------------------
// PDF 导出：复用 HTML 报告内容，生成文件后走与 HTML 相同的下载流程。
// ---------------------------------------------------------------------------

export async function downloadAnalysisPdf(task: TaskExportLike, content: ReportContentLike): Promise<string> {
  const model = buildModel(task, content)
  const { default: html2pdf } = await import('html2pdf.js')
  const name = `${safeArchiveName(task.title || task.course, '课堂')}-AI课程评测报告.pdf`
  const scope = '.teaching-pdf-report'
  // 隔离导出样式，避免报告的 body/table 等规则影响正在浏览的工作台。
  const css = REPORT_CSS.slice(0, REPORT_CSS.indexOf('@media screen')).replace(
    /(^|})([^{}]+){/g,
    (_match, boundary: string, selectors: string) => `${boundary}${selectors.split(',').map((selector) => {
      const value = selector.trim()
      return value === 'body' ? scope : `${scope} ${value}`
    }).join(',')}{`,
  )
  const style = document.createElement('style')
  style.textContent = `${css}\n${scope}{background:#fff}\n${scope} .page{max-width:none;margin:0;padding:0;box-shadow:none}\n${scope} p{overflow-wrap:anywhere;white-space:pre-line}\n${scope} .rp-pdf-section-heading{margin:0 0 14px;padding-left:12px;border-left:4px solid #4a53f8;font-size:18px;color:#1a1a1a;letter-spacing:.5px}`
  const source = document.createElement('div')
  source.className = 'teaching-pdf-report'
  source.innerHTML = `<div class="page">${renderHtmlBody(model)}</div>`
  // 将维度标题与首项、章节标题与首段绑定，避免标题孤立在上一页底部。
  function keepTogether(parent: Element, children: Element[]) {
    const group = document.createElement('div')
    group.className = 'rp-pdf-keep'
    parent.insertBefore(group, children[0])
    group.append(...children)
    return group
  }
  for (const group of source.querySelectorAll('.rp-group')) {
    const header = group.querySelector('.rp-group-head')
    const item = group.querySelector('.rp-item')
    if (header && item) keepTogether(group, [header, item])
  }
  for (const section of source.querySelectorAll('.rp-section')) {
    const heading = section.querySelector(':scope > h2')
    const next = heading?.nextElementSibling
    if (!heading || !next) continue
    heading.classList.add('rp-pdf-section-heading')
    const lead = next.matches('.rp-group') ? next.querySelector('.rp-pdf-keep') : null
    if (lead) lead.prepend(heading)
    else keepTogether(section, [heading, next])
  }
  document.head.append(style)
  let overlay: HTMLElement | undefined
  try {
    await document.fonts.ready
    const options = {
      margin: [16, 14] as [number, number],
      image: { type: 'jpeg' as const, quality: 0.98 },
      html2canvas: { scale: 2, backgroundColor: '#fff', logging: false, windowWidth: 794 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' as const },
      pagebreak: { mode: ['css'], avoid: ['.rp-pdf-keep', '.rp-score', '.rp-item', '.rp-min', 'tr'] },
      enableLinks: false,
    }
    const worker = html2pdf().set(options).from(source)
    await worker.toContainer()
    overlay = await worker.get('overlay')
    const blob: Blob = await worker.toPdf().outputPdf('blob')
    if (!(blob instanceof Blob) || !blob.size) throw new Error('PDF 生成失败，请重试')
    saveAs(blob, name)
    return name
  }
  finally {
    overlay?.remove()
    style.remove()
  }
}

export function downloadOriginal(task: TaskExportLike, file: Blob, _userId: number, _admin: boolean): string {
  const name = (file as File).name || task.title || originalMediaLabel(task as TaskLike)
  saveAs(file, name)
  return name
}
