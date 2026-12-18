import { BadRequestException, Injectable } from '@nestjs/common'

import { NewapiDbService } from './newapi-db.service'

export interface RequestLogFilter {
  userIds: number[]
  start?: number
  end?: number
  id?: number
  request_id?: string
  conversation_id?: string
  model_name?: string
  token_name?: string
  is_stream?: boolean
  result?: 'success' | 'failure' | 'unknown'
}

export interface RequestLogRow {
  id: number
  user_id: number
  token_id: number
  request_id: string
  conversation_id: string
  model_name: string
  token_name: string
  created_at: number
  use_time: number
  status_code: number | null
  is_stream: boolean
  finish_reason: string
  ip: string
  relay_format: string
  result: 'success' | 'failure' | 'unknown'
  capture_status: 'captured' | 'missing'
  attempt_count: number
  billing_status: 'settled' | 'missing'
  quota_raw: string | null
  amount: number | null
  prompt_tokens: number | null
  completion_tokens: number | null
  upstream_status_code: number | null
  error_code: string | null
  error_type: string | null
}

/** 概览、列表和导出共用的请求口径。这里只读现有两张表，不补写会话或结算数据。 */
@Injectable()
export class GatewayRequestLogService {
  constructor(private readonly db: NewapiDbService) {}

  private query(filter: RequestLogFilter) {
    const params: unknown[] = [filter.userIds]
    const bind = (value: unknown) => {
      params.push(value)
      return `$${params.length}`
    }
    const logEventCondition = 'l.type IN (2, 5) AND coalesce(l.content, \'\') <> \'Model test\' AND coalesce(l.token_name, \'\') <> \'Model test\''
    const logConditions = ['l.user_id = ANY($1::bigint[])', logEventCondition]
    const conversationConditions = ['c.user_id = ANY($1::bigint[])', 'coalesce(c.token_name, \'\') <> \'Model test\'', `NOT EXISTS (
      SELECT 1 FROM logs t WHERE t.request_id = c.request_id AND t.request_id <> ''
        AND t.user_id = c.user_id AND t.token_id = c.token_id
        AND (t.content = 'Model test' OR t.token_name = 'Model test')
    )`]
    const conditions: string[] = []
    if (filter.id !== undefined) {
      if (!Number.isSafeInteger(filter.id) || filter.id === 0)
        throw new BadRequestException('无效的调用记录 ID')
      logConditions.push(filter.id < 0 ? `l.id = ${bind(-filter.id)}` : 'false')
      conversationConditions.push(filter.id > 0 ? `c.id = ${bind(filter.id)}` : 'false')
    }
    else if (filter.start !== undefined || filter.end !== undefined) {
      // 未选日期时查询全部已授权用户的记录；显式选择时要求完整有效的区间。
      const { start, end } = filter
      if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start)
        throw new BadRequestException('请选择有效的时间范围')
      const a = bind(start)
      const b = bind(end)
      logConditions.push(`l.created_at BETWEEN ${a} AND ${b}`)
      conversationConditions.push(`c.created_at BETWEEN ${a} AND ${b}`)
      conditions.push(`created_at BETWEEN ${a} AND ${b}`)
    }
    for (const name of ['request_id', 'conversation_id', 'model_name', 'token_name', 'result'] as const) {
      if (filter[name])
        conditions.push(`${name} = ${bind(filter[name])}`)
    }
    if (filter.is_stream !== undefined)
      conditions.push(`is_stream = ${bind(filter.is_stream)}`)

    const logEvents = `SELECT k.legacy_id, l.user_id, coalesce(l.token_id, 0) AS token_id, coalesce(l.request_id, '') AS request_id,
             -l.id AS id, false AS captured, l.created_at, l.model_name, l.token_name,
             ''::text AS conversation_id, NULL::bigint AS status_code, l.is_stream,
             ''::text AS finish_reason, l.ip, ''::text AS relay_format, l.use_time * 1000 AS use_time,
             l.type AS log_type, l.quota, l.prompt_tokens, l.completion_tokens, l.other
        FROM candidates k JOIN logs l ON l.user_id = k.user_id AND coalesce(l.token_id, 0) = k.token_id`
    const conversationEvents = `SELECT k.legacy_id, c.user_id, coalesce(c.token_id, 0), coalesce(c.request_id, ''),
             c.id, true, c.created_at, c.model_name, c.token_name, c.conversation_id, c.status_code,
             c.is_stream, c.finish_reason, c.ip, c.relay_format, c.use_time,
             0, 0, 0, 0, ''::text
        FROM candidates k JOIN conversation_logs c ON c.user_id = k.user_id AND coalesce(c.token_id, 0) = k.token_id`

    // 先用时间与授权用户找到请求，再读取这些请求的全部尝试，避免跨日重试被拆成两次请求。
    // 缺少 request_id 的历史行用带来源的 ID 隔离，不能把它们相互关联。
    // 将两种连接键拆开，让有 request_id 的分支可以直接使用 request_id 索引。
    const sql = `WITH candidates AS (
      SELECT l.user_id, coalesce(l.token_id, 0) AS token_id, coalesce(l.request_id, '') AS request_id,
             CASE WHEN coalesce(l.request_id, '') = '' THEN -l.id ELSE 0 END AS legacy_id
        FROM logs l WHERE ${logConditions.join(' AND ')}
      UNION
      SELECT c.user_id, coalesce(c.token_id, 0), coalesce(c.request_id, ''),
             CASE WHEN coalesce(c.request_id, '') = '' THEN c.id ELSE 0 END
        FROM conversation_logs c WHERE ${conversationConditions.join(' AND ')}
    ), events AS (
      ${logEvents}
          AND k.legacy_id = 0 AND l.request_id = k.request_id
       WHERE ${logEventCondition}
      UNION ALL
      ${logEvents}
          AND k.legacy_id <> 0 AND k.legacy_id = -l.id
       WHERE ${logEventCondition}
      UNION ALL
      ${conversationEvents}
          AND k.legacy_id = 0 AND c.request_id = k.request_id
      UNION ALL
      ${conversationEvents}
          AND k.legacy_id <> 0 AND k.legacy_id = c.id
    ), grouped AS (
      SELECT user_id, token_id, request_id, legacy_id,
             coalesce(max(id) FILTER (WHERE captured), max(id)) AS id,
             max(created_at) AS created_at,
             coalesce((array_agg(model_name ORDER BY captured DESC, created_at DESC, id DESC) FILTER (WHERE coalesce(model_name, '') <> ''))[1], '未记录模型') AS model_name,
             (array_agg(token_name ORDER BY captured DESC, created_at DESC, id DESC) FILTER (WHERE coalesce(token_name, '') <> ''))[1] AS token_name,
             (array_agg(conversation_id ORDER BY created_at DESC, id DESC) FILTER (WHERE captured))[1] AS conversation_id,
             (array_agg(status_code ORDER BY created_at DESC, id DESC) FILTER (WHERE captured))[1] AS status_code,
             (array_agg(is_stream ORDER BY captured DESC, created_at DESC, id DESC))[1] AS is_stream,
             (array_agg(finish_reason ORDER BY created_at DESC, id DESC) FILTER (WHERE captured))[1] AS finish_reason,
             (array_agg(ip ORDER BY captured DESC, created_at DESC, id DESC))[1] AS ip,
             (array_agg(relay_format ORDER BY created_at DESC, id DESC) FILTER (WHERE captured))[1] AS relay_format,
             coalesce((array_agg(use_time ORDER BY created_at DESC, id DESC) FILTER (WHERE captured))[1], sum(use_time)) AS use_time,
             bool_or(captured) AS captured, bool_or(log_type = 2) AS settled,
             count(*) FILTER (WHERE log_type = 5) AS errors,
             greatest(count(*) FILTER (WHERE NOT captured), 1)::int AS attempt_count,
             sum(quota) FILTER (WHERE log_type = 2)::text AS quota_raw,
             sum(prompt_tokens) FILTER (WHERE log_type = 2)::text AS prompt_tokens,
             sum(completion_tokens) FILTER (WHERE log_type = 2)::text AS completion_tokens,
             (array_agg(other ORDER BY created_at DESC, id ASC) FILTER (WHERE log_type = 5))[1] AS error_other,
             (array_agg(other ORDER BY created_at DESC, id ASC) FILTER (WHERE NOT captured))[1] AS log_other
        FROM events GROUP BY user_id, token_id, request_id, legacy_id
    ), requests AS (
      SELECT *, CASE
        WHEN captured AND (status_code >= 300 OR status_code BETWEEN 1 AND 199
          OR finish_reason IN ('error', 'failed', 'cancelled', 'incomplete')) THEN 'failure'
        WHEN captured AND status_code BETWEEN 200 AND 299 THEN 'success'
        WHEN settled THEN 'success'
        WHEN errors > 0 THEN 'failure'
        ELSE 'unknown' END AS result,
        CASE WHEN captured THEN 'captured' ELSE 'missing' END AS capture_status,
        CASE WHEN settled THEN 'settled' ELSE 'missing' END AS billing_status
      FROM grouped
    ), filtered AS (
      SELECT * FROM requests ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
    )`
    return { sql, params }
  }

  async list(filter: RequestLogFilter, page = 1, pageSize = 10) {
    if (!filter.userIds.length)
      return { items: [] as RequestLogRow[], total: 0 }
    const { sql, params } = this.query(filter)
    // 一个语句返回总数和分页结果，避免并发插入造成 count/list 不一致；列表不读取正文。
    const [data] = await this.db.query(`${sql}
      SELECT (SELECT count(*)::int FROM filtered) AS total,
             coalesce((SELECT json_agg(p) FROM (
               SELECT * FROM filtered ORDER BY created_at DESC, id DESC
               LIMIT $${params.length + 1} OFFSET $${params.length + 2}
             ) p), '[]'::json) AS items`, [...params, pageSize, (page - 1) * pageSize])
    const items: RequestLogRow[] = (data?.items ?? []).map((row: any) => {
      const { legacy_id, captured, settled, errors, error_other, log_other, ...item } = row
      let error: Record<string, unknown> = {}
      try {
        error = JSON.parse(error_other || '{}')
      }
      catch { /* 历史附加字段解析失败不影响消费和请求记录。 */ }
      return {
        ...item,
        id: Number(item.id),
        user_id: Number(item.user_id),
        token_id: Number(item.token_id),
        created_at: Number(item.created_at),
        use_time: Number(item.use_time),
        status_code: item.status_code == null ? null : Number(item.status_code),
        amount: item.quota_raw == null ? null : Number(item.quota_raw) / 500000,
        prompt_tokens: item.prompt_tokens == null ? null : Number(item.prompt_tokens),
        completion_tokens: item.completion_tokens == null ? null : Number(item.completion_tokens),
        upstream_status_code: Number(error?.status_code) || null,
        error_code: typeof error?.error_code === 'string' ? error.error_code : null,
        error_type: typeof error?.error_type === 'string' ? error.error_type : null,
      }
    })
    return { items, total: Number(data?.total ?? 0) }
  }

  async aggregate(userIds: number[], start?: number, end?: number) {
    if (!userIds.length)
      return []
    const { sql, params } = this.query({ userIds, start, end })
    return this.db.query(`${sql}
      SELECT to_char(to_timestamp(created_at) AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
             user_id AS na_user_id, coalesce(nullif(model_name, ''), '未记录模型') AS model,
             count(*)::int AS cnt, count(*) FILTER (WHERE result = 'success')::int AS ok_cnt,
             count(*) FILTER (WHERE result = 'failure')::int AS fail_cnt,
             count(*) FILTER (WHERE result = 'unknown')::int AS unknown_cnt,
             sum(attempt_count)::int AS attempt_cnt,
             count(*) FILTER (WHERE NOT captured)::int AS missing_capture_cnt,
             coalesce(sum(prompt_tokens::bigint), 0)::text AS input_tokens,
             coalesce(sum(completion_tokens::bigint), 0)::text AS output_tokens,
             coalesce(sum(quota_raw::bigint), 0)::text AS quota_raw,
             coalesce(sum(use_time) FILTER (WHERE result = 'success' AND use_time > 0), 0)::text AS latency_sum,
             count(*) FILTER (WHERE result = 'success' AND use_time > 0)::int AS latency_count
        FROM filtered GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`, params)
  }

  /** 留两分钟写入缓冲；只检查应采集的聊天入口，图片等请求不作为缺失告警。 */
  async captureGaps(userIds: number[], now = Math.floor(Date.now() / 1000)) {
    if (!userIds.length)
      return []
    const { sql, params } = this.query({ userIds, start: now - 900, end: now - 120 })
    return this.db.query(`${sql}
      SELECT coalesce(model_name, '未记录模型') AS model, count(*)::int AS missing
        FROM filtered
       WHERE NOT captured
         AND EXISTS (SELECT 1 FROM options WHERE key = 'ConversationLogEnabled' AND value = 'true')
         AND (log_other ~ '"request_path"[[:space:]]*:[[:space:]]*"/(v1/(chat/completions|completions|messages|responses)|pg/chat/completions)"'
           OR log_other ~ '"request_path"[[:space:]]*:[[:space:]]*"/v1beta/models/')
       GROUP BY 1`, params)
  }
}
