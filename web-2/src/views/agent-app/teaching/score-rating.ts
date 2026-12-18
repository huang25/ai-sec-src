/** 报告页面与 HTML/PDF 导出共用的百分制四档标准。 */
export const scoreRatings = [
  { id: 'excellent', label: '优秀', min: 90, range: '90–100分', color: '#2AC8A0', endColor: '#74E4CA', sample: 96 },
  { id: 'good', label: '良好', min: 80, range: '80–89分', color: '#4A53F8', endColor: '#4ED5EE', sample: 86 },
  { id: 'qualified', label: '合格', min: 60, range: '60–79分', color: '#FFAB00', endColor: '#FFD778', sample: 72 },
  { id: 'improve', label: '待改进', min: 0, range: '0–59分', color: '#FF6048', endColor: '#FFA18E', sample: 48 },
] as const

export type ScoreRating = typeof scoreRatings[number]

export function ratingForScore(score: number | null | undefined): ScoreRating | null {
  if (score == null || !Number.isFinite(score) || score < 0 || score > 100) return null
  return scoreRatings.find(rating => score >= rating.min) || null
}
