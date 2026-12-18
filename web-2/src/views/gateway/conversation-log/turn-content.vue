<script setup lang="ts">
import { computed } from 'vue'
import { formatCallAmount } from './billing'
import { extractIncrementalMessages, extractRequestMessages, extractResponseOutput, parseJsonBody, type ChatMessage } from './conversation-payload'

const props = defineProps<{ turn: API.GwConversationLog, previousBody?: string }>()
const request = computed(() => props.previousBody
  ? extractIncrementalMessages(props.turn.request_body, props.previousBody)
  : extractRequestMessages(parseJsonBody(props.turn.request_body)))
const response = computed(() => extractResponseOutput(parseJsonBody(props.turn.response_body)))
const isToolResult = (msg: ChatMessage) => msg.role === 'tool' || !!msg.toolCallId
const pretty = (raw?: string | null) => {
  if (!raw) return '未采集内容'
  try { return JSON.stringify(JSON.parse(raw), null, 2) }
  catch { return raw }
}
const metadata = computed(() => ({
  用户: props.turn.platform_username || '未关联平台用户',
  调用结果: props.turn.result === 'success' ? '成功' : props.turn.result === 'failure' ? '失败' : '结果未完整记录',
  会话采集: props.turn.capture_status === 'missing' ? '未采集到会话详情' : '已采集',
  尝试次数: props.turn.attempt_count ?? '未记录',
  上游错误码: props.turn.error_code || '未记录',
  上游错误类型: props.turn.error_type || '未记录',
  上游错误状态: props.turn.upstream_status_code || '未记录',
  模型: props.turn.model_name || '未记录',
  'HTTP 状态': props.turn.status_code || '未记录',
  耗时: Number.isFinite(props.turn.use_time) ? `${props.turn.use_time} ms` : '未记录',
  密钥用途名称: props.turn.token_name || '未记录',
  流式: typeof props.turn.is_stream === 'boolean' ? (props.turn.is_stream ? '是' : '否') : '未记录',
  结束原因: props.turn.finish_reason || '未记录',
  IP: props.turn.ip || '未记录',
  格式: props.turn.relay_format || '未记录',
  时间: props.turn.created_at ? new Date(props.turn.created_at * 1000).toLocaleString() : '未记录',
  请求标识: props.turn.request_id || '未记录',
  '会话 ID': props.turn.conversation_id || '未记录',
  '输入 / 输出 Token': props.turn.prompt_tokens != null && props.turn.completion_tokens != null
    ? `${props.turn.prompt_tokens} / ${props.turn.completion_tokens}` : '未获取到',
  '消费金额（元）': formatCallAmount(props.turn),
}))
</script>

<template>
  <p v-if="turn.capture_status === 'missing'" class="callout">未采集到会话详情。以下展示已记录的调用与结算信息，历史请求和响应内容无法补回。</p>
  <dl class="session-turn-metadata">
    <div v-for="(value, label) in metadata" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
  </dl>
  <p class="session-increment-note">{{ previousBody ? '以下请求消息展示相对上一轮新增的内容；完整上下文可展开原始请求查看。' : '以下展示该轮已采集的请求与响应；未采集内容不会补成模拟数据。' }}</p>
  <h3 class="session-message-title">请求消息</h3>
  <div v-if="request?.length" class="session-messages">
    <article v-for="(msg, index) in request" :key="index" class="session-message" :class="{ 'session-tool-result': isToolResult(msg) }">
      <div class="session-message-head"><span class="badge">{{ isToolResult(msg) ? '工具结果' : msg.role }}</span><code v-if="msg.toolCallId">{{ msg.toolCallId }}</code></div>
      <p v-if="msg.content" class="session-message-content">{{ msg.content }}</p>
      <div v-for="(call, ci) in msg.toolCalls" :key="ci" class="session-tool-call"><strong>{{ call.name }}</strong><small v-if="call.id">{{ call.id }}</small><pre>{{ pretty(call.arguments) }}</pre></div>
    </article>
  </div>
  <p v-else class="muted">{{ turn.request_body ? '暂无可解析的消息，请查看原始请求。' : '未采集请求内容' }}</p>
  <details v-if="turn.request_body" :key="`req-${turn.id}`" class="session-raw-json"><summary>原始请求 JSON</summary><pre>{{ pretty(turn.request_body) }}</pre></details>
  <h3 class="session-message-title">响应消息</h3>
  <div v-if="response" class="session-message">
    <div class="session-message-head"><span class="badge">assistant</span></div>
    <p v-if="response.content" class="session-message-content">{{ response.content }}</p>
    <div v-for="(call, index) in response.toolCalls" :key="index" class="session-tool-call"><strong>{{ call.name }}</strong><small v-if="call.id">{{ call.id }}</small><pre>{{ pretty(call.arguments) }}</pre></div>
    <details v-if="response.reasoning" :key="`reason-${turn.id}`" class="session-raw-json"><summary>推理过程</summary><pre>{{ response.reasoning }}</pre></details>
  </div>
  <p v-else class="muted">{{ turn.response_body ? '暂无可解析的消息，请查看原始响应。' : '未采集响应内容' }}</p>
  <details v-if="turn.response_body" :key="`resp-${turn.id}`" class="session-raw-json"><summary>原始响应 JSON</summary><pre>{{ pretty(turn.response_body) }}</pre></details>
</template>
