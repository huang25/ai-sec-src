/**
 * 内置工具产物路径模板（转录 / 抽帧通用）。
 *
 * 设计约定（2026-11-05 评审定稿）：
 * 1. 工具产物归属各自的工具域目录（netdisk/transcripts/、netdisk/video-frames/），
 *    不再侵入业务命名空间（历史上曾落 netdisk/teaching/{userId}/{taskId}/，已废弃）。
 * 2. 业务侧通过可选参数携带路径段：netdisk/{工具域}/{business_scope}/{business_id}/...，
 *    工具层不做业务校验，仅做字符白名单（防路径穿越，[A-Za-z0-9_-]，长度 1..64）。
 * 3. 未携带业务标识时回退纯工具域目录（netdisk/{工具域}/{工具taskId}/...），
 *    其他智能体 / 非业务场景零参数调用行为不变。
 *
 * nest 工具层与 teaching-agent 的台账回填（直拼路径 + 存在性检查）共享本模块，
 * 两处拼路径必须同源，否则又回到「靠字符串约定对齐」的老问题。
 */

/** 业务标识字符白名单（防路径穿越，非业务校验） */
const BUSINESS_ID_PATTERN = /^[\w-]{1,64}$/

/**
 * 工具入参里的业务归属标识（原始、未校验形态）。
 * 由调用方（模型）从任务说明中读出填写，可选；不传时产物回退纯工具域目录。
 */
export interface ArtifactBusinessRef {
  business_scope?: unknown
  business_id?: unknown
}

/**
 * 校验并归一化业务标识（scope / id 同规则）。
 * 不合法时返回 null（调用方按未传处理，回退纯工具域目录），不抛错。
 */
export function normalizeBusinessSegment(value: unknown): string | null {
  if (typeof value !== 'string')
    return null
  const trimmed = value.trim()
  if (!BUSINESS_ID_PATTERN.test(trimmed))
    return null
  return trimmed
}

/** 转录域根目录 */
export const TRANSCRIPTS_ROOT = 'netdisk/transcripts/'

/** 抽帧域根目录 */
export const VIDEO_FRAMES_ROOT = 'netdisk/video-frames/'

/**
 * 转录产物目录前缀：
 * - 带 business → netdisk/transcripts/{business_scope}/{business_id}/（无尾斜杠，拼文件名）
 * - 回退 → netdisk/transcripts/{转录任务taskId}/
 */
export function transcriptDir(business: { scope: string, id: string } | null, transcribeTaskId: string): string {
  return business
    ? `${TRANSCRIPTS_ROOT}${business.scope}/${business.id}`
    : `${TRANSCRIPTS_ROOT}${transcribeTaskId}`
}

/** 转录产物 txt 键（目录前缀 + 固定文件名） */
export function transcriptTxtKey(business: { scope: string, id: string } | null, transcribeTaskId: string): string {
  return `${transcriptDir(business, transcribeTaskId)}/transcript.txt`
}

/** 转录产物 segments 完整数据的 json 键（与 txt 同目录，与首次调用返回值同构） */
export function transcriptJsonKey(business: { scope: string, id: string } | null, transcribeTaskId: string): string {
  return `${transcriptDir(business, transcribeTaskId)}/transcript.json`
}

/**
 * 复用检查：按业务标识列桶转录产物目录。
 * 返回该目录下存在的对象键列表（含 transcript.txt / transcript.json）；空数组 = 未命中。
 */
export function transcriptReuseDir(business: { scope: string, id: string }): string {
  return `${TRANSCRIPTS_ROOT}${business.scope}/${business.id}`
}

/**
 * 抽帧产物目录前缀（带尾斜杠，下游拼 `{taskId}/frames/...`）：
 * - 带 business → netdisk/video-frames/{business_scope}/{business_id}/
 * - 回退 → netdisk/video-frames/（下游拼 {抽帧taskId}/frames/...）
 *
 * 注意：business 分支必须以 `/` 结尾，否则下游 `${outputPrefix}{taskId}/...` 会拼成
 * `.../{business_id}{抽帧taskId}`（缺斜杠），产物路径与复用检查目录不一致导致复用永远不命中。
 *
 * 抽帧 taskId 层保留：重试会产生新抽帧 taskId，避免新旧产物互相覆盖。
 */
export function frameOutputDir(business: { scope: string, id: string } | null): string {
  return business
    ? `${VIDEO_FRAMES_ROOT}${business.scope}/${business.id}/`
    : VIDEO_FRAMES_ROOT
}

/** 复用检查：抽帧产物业务目录（带尾斜杠，直接作为列桶 prefix） */
export function frameReuseDir(business: { scope: string, id: string }): string {
  return `${VIDEO_FRAMES_ROOT}${business.scope}/${business.id}/`
}

/** 台账回填：按业务标识直拼转录 txt 键（存在性检查由调用方做） */
export function transcriptTxtKeyForBusiness(scope: string, businessId: string): string {
  return `${TRANSCRIPTS_ROOT}${scope}/${businessId}/transcript.txt`
}

/** 台账回填：按业务标识直拼抽帧产物列桶前缀（以 / 结尾） */
export function framePrefixForBusiness(scope: string, businessId: string): string {
  return `${VIDEO_FRAMES_ROOT}${scope}/${businessId}/`
}
