/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
// Pure helpers that turn the stored request/response payloads of a
// conversation log into a protocol-agnostic chat message view. Kept free of
// React so the extraction logic stays directly testable.

export interface ChatToolCall {
  name: string
  arguments: string
  id?: string
}

export interface ChatMessage {
  role: string
  content: string
  toolCalls: ChatToolCall[]
  toolCallId?: string
}

export interface ResponseOutput {
  content: string
  reasoning: string
  toolCalls: ChatToolCall[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * Parse one stored payload. Returns null when the body is missing or no
 * longer valid JSON — payloads may be truncated by the retention size limit,
 * in which case the raw text stays available for display.
 */
export function parseJsonBody(
  raw: string | undefined | null
): Record<string, unknown> | null {
  if (!raw) return null
  try {
    return asRecord(JSON.parse(raw))
  } catch {
    return null
  }
}

// Content can be a plain string or an array of typed parts (multimodal
// requests). Text parts are joined; other part kinds are summarized so the
// structure stays visible without dumping binary-ish blobs.
function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) {
    if (content == null) return ''
    return JSON.stringify(content, null, 2)
  }
  const parts: string[] = []
  for (const part of content) {
    const record = asRecord(part)
    if (!record) continue
    const type = asString(record.type)
    if (type === 'text' || type === 'input_text' || type === 'output_text') {
      const text = asString(record.text)
      if (text) parts.push(text)
      continue
    }
    if (type === 'thinking' || type === 'redacted_thinking') {
      const text = asString(record.thinking) || asString(record.data)
      if (text) parts.push(text)
      continue
    }
    if (type === 'tool_result') {
      parts.push(JSON.stringify(record, null, 2))
      continue
    }
    if (type) {
      parts.push(`[${type}]`)
      continue
    }
    // Gemini parts carry no `type`; the payload key identifies them.
    const geminiText = asString(record.text)
    if (geminiText) {
      parts.push(geminiText)
      continue
    }
    const callName = asString(asRecord(record.functionCall)?.name)
    if (callName) {
      parts.push(`[functionCall: ${callName}]`)
      continue
    }
    const responseName = asString(asRecord(record.functionResponse)?.name)
    if (responseName) {
      parts.push(`[functionResponse: ${responseName}]`)
    }
  }
  return parts.join('\n')
}

function toolCallsFromList(value: unknown): ChatToolCall[] {
  if (!Array.isArray(value)) return []
  const calls: ChatToolCall[] = []
  for (const raw of value) {
    const call = asRecord(raw)
    if (!call) continue
    const fn = asRecord(call.function)
    const name = asString(fn?.name) || asString(call.name)
    if (!name) continue
    const extracted: ChatToolCall = {
      name,
      arguments: asString(fn?.arguments) || asString(call.arguments),
    }
    const id = asString(call.id) || asString(call.call_id)
    if (id) extracted.id = id
    calls.push(extracted)
  }
  return calls
}

function messageFromOpenAiItem(raw: unknown): ChatMessage | null {
  const record = asRecord(raw)
  if (!record) return null
  const role = asString(record.role)
  if (!role) return null
  const message: ChatMessage = {
    role,
    content: contentToText(record.content),
    toolCalls: toolCallsFromList(record.tool_calls),
  }
  // OpenAI tool results carry `tool_call_id`; Claude nests a tool_result
  // block with `tool_use_id` inside the user message content. Keeping the
  // id lets the viewer pair a result with the call that produced it.
  const toolCallId = asString(record.tool_call_id)
  if (toolCallId) {
    message.toolCallId = toolCallId
  } else if (Array.isArray(record.content)) {
    for (const part of record.content) {
      const block = asRecord(part)
      if (block && asString(block.type) === 'tool_result') {
        const toolUseId = asString(block.tool_use_id)
        if (toolUseId) message.toolCallId = toolUseId
        break
      }
    }
  }
  return message
}

/**
 * Extract the chat messages of a stored request across the four covered
 * relay protocols (openai / claude / gemini / responses). Returns null when
 * the payload does not expose a recognizable message list.
 */
export function extractRequestMessages(
  body: Record<string, unknown> | null
): ChatMessage[] | null {
  if (!body) return null

  // OpenAI chat & Claude share the `messages` array; Claude keeps the system
  // prompt as a top-level `system` field.
  if (Array.isArray(body.messages)) {
    const messages: ChatMessage[] = []
    const system = asString(body.system)
    if (system) messages.push({ role: 'system', content: system, toolCalls: [] })
    for (const raw of body.messages) {
      const message = messageFromOpenAiItem(raw)
      if (message) messages.push(message)
    }
    if (messages.length > 0) return messages
  }

  // Gemini: `contents` items carry role + parts.
  if (Array.isArray(body.contents)) {
    const messages: ChatMessage[] = []
    for (const raw of body.contents) {
      const record = asRecord(raw)
      if (!record) continue
      const role = asString(record.role) || 'user'
      const content = contentToText(record.parts)
      messages.push({ role, content, toolCalls: [] })
    }
    if (messages.length > 0) return messages
  }

  // Responses API: `input` is either a prompt string or a list of items.
  if (typeof body.input === 'string') {
    return [{ role: 'user', content: body.input, toolCalls: [] }]
  }
  if (Array.isArray(body.input)) {
    const messages: ChatMessage[] = []
    for (const raw of body.input) {
      const message = messageFromOpenAiItem(raw)
      if (message) messages.push(message)
    }
    if (messages.length > 0) return messages
  }

  return null
}

/**
 * Extract the assistant output of a stored response. Streamed responses are
 * stored as the gateway-normalized summary ({ content, reasoning,
 * tool_calls }); non-streamed responses keep the provider JSON, of which the
 * openai and gemini shapes are recognized here. Returns null otherwise so the
 * caller falls back to the raw payload view.
 */
export function extractResponseOutput(
  body: Record<string, unknown> | null
): ResponseOutput | null {
  if (!body) return null

  // Gateway-normalized stream summary.
  if (typeof body.content === 'string' || Array.isArray(body.tool_calls)) {
    const toolCalls = toolCallsFromList(body.tool_calls)
    if (
      toolCalls.length > 0 ||
      typeof body.content === 'string' ||
      typeof body.reasoning === 'string'
    ) {
      return {
        content: asString(body.content),
        reasoning: asString(body.reasoning),
        toolCalls,
      }
    }
  }

  // Non-streamed OpenAI-style response.
  if (Array.isArray(body.choices)) {
    const choice = asRecord(body.choices[0])
    const message = asRecord(choice?.message)
    if (message) {
      return {
        content: contentToText(message.content),
        reasoning: asString(message.reasoning_content),
        toolCalls: toolCallsFromList(message.tool_calls),
      }
    }
  }

  // Non-streamed Claude-style response: content blocks.
  if (Array.isArray(body.content) && typeof body.stop_reason !== 'undefined') {
    const texts: string[] = []
    const toolCalls: ChatToolCall[] = []
    let reasoning = ''
    for (const raw of body.content) {
      const block = asRecord(raw)
      if (!block) continue
      const type = asString(block.type)
      if (type === 'text') texts.push(asString(block.text))
      if (type === 'thinking') reasoning += asString(block.thinking)
      if (type === 'tool_use') {
        const name = asString(block.name)
        if (name) {
          const call: ChatToolCall = {
            name,
            arguments: JSON.stringify(block.input ?? {}, null, 2),
          }
          const id = asString(block.id)
          if (id) call.id = id
          toolCalls.push(call)
        }
      }
    }
    if (texts.length > 0 || toolCalls.length > 0 || reasoning) {
      return { content: texts.join('\n'), reasoning, toolCalls }
    }
  }

  // Non-streamed Gemini-style response.
  if (Array.isArray(body.candidates)) {
    const candidate = asRecord(body.candidates[0])
    const content = asRecord(candidate?.content)
    if (content && Array.isArray(content.parts)) {
      const texts: string[] = []
      const toolCalls: ChatToolCall[] = []
      for (const raw of content.parts) {
        const part = asRecord(raw)
        if (!part) continue
        if (typeof part.text === 'string') texts.push(asString(part.text))
        const fn = asRecord(part.functionCall)
        if (fn) {
          const name = asString(fn.name)
          if (name) {
            toolCalls.push({
              name,
              arguments: JSON.stringify(fn.args ?? {}, null, 2),
            })
          }
        }
      }
      if (texts.length > 0 || toolCalls.length > 0) {
        return { content: texts.join('\n'), reasoning: '', toolCalls }
      }
    }
  }

  return null
}

export interface TurnSummary {
  callNames: string[]
  resultCount: number
}

/**
 * Summarize the tool events of one relay turn for the trace timeline: the
 * distinct tool names the model called in the response, plus how many tool
 * results the request carried over from an earlier turn.
 */
export function extractTurnSummary(
  rawRequest: string | undefined | null,
  rawResponse: string | undefined | null
): TurnSummary {
  const requestMessages = extractRequestMessages(parseJsonBody(rawRequest))
  const resultCount =
    requestMessages?.filter(
      (message) =>
        message.role === 'tool' || (message.toolCallId ?? '') !== ''
    ).length ?? 0
  const output = extractResponseOutput(parseJsonBody(rawResponse))
  const callNames = [
    ...new Set(output?.toolCalls.map((call) => call.name) ?? []),
  ]
  return { callNames, resultCount }
}

export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
}
