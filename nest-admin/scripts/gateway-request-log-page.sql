-- 调用日志「全部时间」分页的优化查询，用于查看 new-api PostgreSQL 执行计划。
-- user_ids 为有权访问的 new-api 用户 ID 数组，page_offset 从 0 开始。
-- 与 Nest 查询使用相同的 SQL，脚本只输出执行计划。
\set ON_ERROR_STOP on

BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';

PREPARE gateway_request_log_page(bigint[], integer, integer) AS
WITH candidates AS (
  SELECT l.user_id, coalesce(l.token_id, 0) AS token_id, coalesce(l.request_id, '') AS request_id,
         CASE WHEN coalesce(l.request_id, '') = '' THEN -l.id ELSE 0 END AS legacy_id
    FROM logs l WHERE l.user_id = ANY($1::bigint[]) AND l.type IN (2, 5) AND coalesce(l.content, '') <> 'Model test' AND coalesce(l.token_name, '') <> 'Model test'
  UNION
  SELECT c.user_id, coalesce(c.token_id, 0), coalesce(c.request_id, ''),
         CASE WHEN coalesce(c.request_id, '') = '' THEN c.id ELSE 0 END
    FROM conversation_logs c WHERE c.user_id = ANY($1::bigint[]) AND coalesce(c.token_name, '') <> 'Model test' AND NOT EXISTS (
      SELECT 1 FROM logs t WHERE t.request_id = c.request_id AND t.request_id <> ''
        AND t.user_id = c.user_id AND t.token_id = c.token_id
        AND (t.content = 'Model test' OR t.token_name = 'Model test')
    )
), events AS (
  SELECT k.legacy_id, l.user_id, coalesce(l.token_id, 0) AS token_id, coalesce(l.request_id, '') AS request_id,
         -l.id AS id, false AS captured, l.created_at, l.model_name, l.token_name,
         ''::text AS conversation_id, NULL::bigint AS status_code, l.is_stream,
         ''::text AS finish_reason, l.ip, ''::text AS relay_format, l.use_time * 1000 AS use_time,
         l.type AS log_type, l.quota, l.prompt_tokens, l.completion_tokens, l.other
    FROM candidates k JOIN logs l ON l.user_id = k.user_id AND coalesce(l.token_id, 0) = k.token_id
      AND k.legacy_id = 0 AND l.request_id = k.request_id
   WHERE l.type IN (2, 5) AND coalesce(l.content, '') <> 'Model test' AND coalesce(l.token_name, '') <> 'Model test'
  UNION ALL
  SELECT k.legacy_id, l.user_id, coalesce(l.token_id, 0) AS token_id, coalesce(l.request_id, '') AS request_id,
         -l.id AS id, false AS captured, l.created_at, l.model_name, l.token_name,
         ''::text AS conversation_id, NULL::bigint AS status_code, l.is_stream,
         ''::text AS finish_reason, l.ip, ''::text AS relay_format, l.use_time * 1000 AS use_time,
         l.type AS log_type, l.quota, l.prompt_tokens, l.completion_tokens, l.other
    FROM candidates k JOIN logs l ON l.user_id = k.user_id AND coalesce(l.token_id, 0) = k.token_id
      AND k.legacy_id <> 0 AND k.legacy_id = -l.id
   WHERE l.type IN (2, 5) AND coalesce(l.content, '') <> 'Model test' AND coalesce(l.token_name, '') <> 'Model test'
  UNION ALL
  SELECT k.legacy_id, c.user_id, coalesce(c.token_id, 0), coalesce(c.request_id, ''),
         c.id, true, c.created_at, c.model_name, c.token_name, c.conversation_id, c.status_code,
         c.is_stream, c.finish_reason, c.ip, c.relay_format, c.use_time,
         0, 0, 0, 0, ''::text
    FROM candidates k JOIN conversation_logs c ON c.user_id = k.user_id AND coalesce(c.token_id, 0) = k.token_id
      AND k.legacy_id = 0 AND c.request_id = k.request_id
  UNION ALL
  SELECT k.legacy_id, c.user_id, coalesce(c.token_id, 0), coalesce(c.request_id, ''),
         c.id, true, c.created_at, c.model_name, c.token_name, c.conversation_id, c.status_code,
         c.is_stream, c.finish_reason, c.ip, c.relay_format, c.use_time,
         0, 0, 0, 0, ''::text
    FROM candidates k JOIN conversation_logs c ON c.user_id = k.user_id AND coalesce(c.token_id, 0) = k.token_id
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
  SELECT * FROM requests
)
SELECT (SELECT count(*)::int FROM filtered) AS total,
       coalesce((SELECT json_agg(p) FROM (
         SELECT * FROM filtered ORDER BY created_at DESC, id DESC
         LIMIT $2 OFFSET $3
       ) p), '[]'::json) AS items;

EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)
EXECUTE gateway_request_log_page(:'user_ids'::bigint[], :'page_size'::integer, :'page_offset'::integer);

DEALLOCATE gateway_request_log_page;
ROLLBACK;
