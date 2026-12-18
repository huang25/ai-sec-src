/**
 * 会话记录 payload 解析(纯函数,移植自 new-api web conversation-payload 逻辑)
 * 将存储的请求/响应体转为协议无关的聊天消息视图,重点还原工具调用与工具结果。
 */

export interface ChatToolCall {
  name: string;
  arguments: string;
  id?: string;
}

export interface ChatMessage {
  role: string;
  content: string;
  toolCalls: ChatToolCall[];
  toolCallId?: string;
}

export interface ResponseOutput {
  content: string;
  reasoning: string;
  toolCalls: ChatToolCall[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function parseJsonBody(raw: string | undefined | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 内容可为字符串或多模态 parts 数组;文本拼接,其余类型摘要化 */
function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) {
    if (content == null) return '';
    return JSON.stringify(content, null, 2);
  }
  const parts: string[] = [];
  for (const part of content) {
    const record = asRecord(part);
    if (!record) continue;
    const type = asString(record.type);
    if (type === 'text' || type === 'input_text' || type === 'output_text') {
      const text = asString(record.text);
      if (text) parts.push(text);
      continue;
    }
    if (type === 'thinking' || type === 'redacted_thinking') {
      const text = asString(record.thinking) || asString(record.data);
      if (text) parts.push(text);
      continue;
    }
    if (type === 'tool_result') {
      parts.push(JSON.stringify(record, null, 2));
      continue;
    }
    if (type) {
      parts.push(`[${type}]`);
      continue;
    }
    // Gemini parts 无 type
    const geminiText = asString(record.text);
    if (geminiText) {
      parts.push(geminiText);
      continue;
    }
    const callName = asString(asRecord(record.functionCall)?.name);
    if (callName) {
      parts.push(`[functionCall: ${callName}]`);
      continue;
    }
    const responseName = asString(asRecord(record.functionResponse)?.name);
    if (responseName) {
      parts.push(`[functionResponse: ${responseName}]`);
    }
  }
  return parts.join('\n');
}

function toolCallsFromList(value: unknown): ChatToolCall[] {
  if (!Array.isArray(value)) return [];
  const calls: ChatToolCall[] = [];
  for (const raw of value) {
    const call = asRecord(raw);
    if (!call) continue;
    const fn = asRecord(call.function);
    const name = asString(fn?.name) || asString(call.name);
    if (!name) continue;
    const extracted: ChatToolCall = {
      name,
      arguments: asString(fn?.arguments) || asString(call.arguments),
    };
    const id = asString(call.id) || asString(call.call_id);
    if (id) extracted.id = id;
    calls.push(extracted);
  }
  return calls;
}

function messageFromItem(raw: unknown): ChatMessage | null {
  const record = asRecord(raw);
  if (!record) return null;
  const role = asString(record.role);
  if (!role) return null;
  const message: ChatMessage = {
    role,
    content: contentToText(record.content),
    toolCalls: toolCallsFromList(record.tool_calls),
  };
  // OpenAI tool 结果带 tool_call_id;Claude 在 user 消息 content 里嵌 tool_result(tool_use_id)
  const toolCallId = asString(record.tool_call_id);
  if (toolCallId) {
    message.toolCallId = toolCallId;
  } else if (Array.isArray(record.content)) {
    for (const part of record.content) {
      const block = asRecord(part);
      if (block && asString(block.type) === 'tool_result') {
        const toolUseId = asString(block.tool_use_id);
        if (toolUseId) message.toolCallId = toolUseId;
        break;
      }
    }
  }
  return message;
}

/** 提取请求中的聊天消息(支持 openai/claude/gemini/responses) */
export function extractRequestMessages(body: Record<string, unknown> | null): ChatMessage[] | null {
  if (!body) return null;

  if (Array.isArray(body.messages)) {
    const messages: ChatMessage[] = [];
    const system = asString(body.system);
    if (system) messages.push({ role: 'system', content: system, toolCalls: [] });
    for (const raw of body.messages) {
      const message = messageFromItem(raw);
      if (message) messages.push(message);
    }
    if (messages.length > 0) return messages;
  }

  if (Array.isArray(body.contents)) {
    const messages: ChatMessage[] = [];
    for (const raw of body.contents) {
      const record = asRecord(raw);
      if (!record) continue;
      const role = asString(record.role) || 'user';
      const content = contentToText(record.parts);
      messages.push({ role, content, toolCalls: [] });
    }
    if (messages.length > 0) return messages;
  }

  if (typeof body.input === 'string') {
    return [{ role: 'user', content: body.input, toolCalls: [] }];
  }
  if (Array.isArray(body.input)) {
    const messages: ChatMessage[] = [];
    for (const raw of body.input) {
      const message = messageFromItem(raw);
      if (message) messages.push(message);
    }
    if (messages.length > 0) return messages;
  }

  return null;
}

/**
 * 增量提取请求消息：对比上一轮与本轮请求体，仅返回**本轮新增**的消息。
 *
 * 多轮对话中每轮的 request_body.messages 都携带完整历史（如第 3 轮含第 1、2 轮全部消息），
 * 逐轮展示会重复且信息量过大。本函数按消息序列化的公共前缀对齐，截取新增尾部；
 * 上一轮为空（首轮/独立轮次）时返回全部。
 *
 * @param curRaw  本轮 request_body
 * @param prevRaw 上一轮 request_body（可为空/空串 → 返回全部）
 */
export function extractIncrementalMessages(
  curRaw: string | null | undefined,
  prevRaw: string | null | undefined,
): ChatMessage[] | null {
  const curBody = parseJsonBody(curRaw);
  if (!curBody) return null;
  // 仅对 openai messages 数组做增量；其它协议格式退回全量解析
  if (!Array.isArray(curBody.messages)) return extractRequestMessages(curBody);
  const curMsgs = curBody.messages as unknown[];

  const prevBody = parseJsonBody(prevRaw);
  if (!prevBody || !Array.isArray(prevBody.messages)) return extractRequestMessages(curBody);
  const prevMsgs = prevBody.messages as unknown[];

  // 公共前缀长度：逐条 JSON 序列化相等才视为相同
  let k = 0;
  const max = Math.min(curMsgs.length, prevMsgs.length);
  while (k < max && JSON.stringify(curMsgs[k]) === JSON.stringify(prevMsgs[k])) k++;
  const added = curMsgs.slice(k);
  if (added.length === 0) return extractRequestMessages(curBody);

  const body: Record<string, unknown> = { ...curBody, messages: added };
  // system 提示与 messages 一并按增量处理（通常首轮才有，尾轮不重复展示）
  return extractRequestMessages(body);
}

/** 提取响应的助手输出(内容/推理/工具调用;openai/claude/gemini/流式摘要) */
export function extractResponseOutput(body: Record<string, unknown> | null): ResponseOutput | null {
  if (!body) return null;

  // 网关归一化流式摘要 { content, reasoning, tool_calls }
  if (typeof body.content === 'string' || Array.isArray(body.tool_calls)) {
    const toolCalls = toolCallsFromList(body.tool_calls);
    if (toolCalls.length > 0 || typeof body.content === 'string' || typeof body.reasoning === 'string') {
      return {
        content: asString(body.content),
        reasoning: asString(body.reasoning),
        toolCalls,
      };
    }
  }

  // OpenAI 非流式
  if (Array.isArray(body.choices)) {
    const choice = asRecord(body.choices[0]);
    const message = asRecord(choice?.message);
    if (message) {
      return {
        content: contentToText(message.content),
        reasoning: asString(message.reasoning_content),
        toolCalls: toolCallsFromList(message.tool_calls),
      };
    }
  }

  // Claude 非流式: content blocks
  if (Array.isArray(body.content) && typeof body.stop_reason !== 'undefined') {
    const texts: string[] = [];
    const toolCalls: ChatToolCall[] = [];
    let reasoning = '';
    for (const raw of body.content) {
      const block = asRecord(raw);
      if (!block) continue;
      const type = asString(block.type);
      if (type === 'text') texts.push(asString(block.text));
      if (type === 'thinking') reasoning += asString(block.thinking);
      if (type === 'tool_use') {
        const name = asString(block.name);
        if (name) {
          const call: ChatToolCall = {
            name,
            arguments: JSON.stringify(block.input ?? {}, null, 2),
          };
          const id = asString(block.id);
          if (id) call.id = id;
          toolCalls.push(call);
        }
      }
    }
    if (texts.length > 0 || toolCalls.length > 0 || reasoning) {
      return { content: texts.join('\n'), reasoning, toolCalls };
    }
  }

  // Gemini 非流式
  if (Array.isArray(body.candidates)) {
    const candidate = asRecord(body.candidates[0]);
    const content = asRecord(candidate?.content);
    if (content && Array.isArray(content.parts)) {
      const texts: string[] = [];
      const toolCalls: ChatToolCall[] = [];
      for (const raw of content.parts) {
        const part = asRecord(raw);
        if (!part) continue;
        if (typeof part.text === 'string') texts.push(asString(part.text));
        const fn = asRecord(part.functionCall);
        if (fn) {
          const name = asString(fn.name);
          if (name) {
            toolCalls.push({
              name,
              arguments: JSON.stringify(fn.args ?? {}, null, 2),
            });
          }
        }
      }
      if (texts.length > 0 || toolCalls.length > 0) {
        return { content: texts.join('\n'), reasoning: '', toolCalls };
      }
    }
  }

  return null;
}

export interface TurnSummary {
  callNames: string[];
  resultCount: number;
}

/** 单个 relay turn 的工具事件摘要: 模型调用过的工具名 + 请求里携带的工具结果数 */
export function extractTurnSummary(
  rawRequest: string | undefined | null,
  rawResponse: string | undefined | null,
  prevRawRequest?: string | undefined | null,
): TurnSummary {
  // 多轮对话时基于增量消息统计（仅本轮新增的工具结果），避免重复累计
  const requestMessages = prevRawRequest
    ? extractIncrementalMessages(rawRequest, prevRawRequest)
    : extractRequestMessages(parseJsonBody(rawRequest));
  const resultCount =
    requestMessages?.filter((message) => message.role === 'tool' || (message.toolCallId ?? '') !== '').length ?? 0;
  const output = extractResponseOutput(parseJsonBody(rawResponse));
  const callNames = [...new Set(output?.toolCalls.map((call) => call.name) ?? [])];
  return { callNames, resultCount };
}

export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}