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
import { describe, expect, it } from 'vitest'

import {
  extractRequestMessages,
  extractResponseOutput,
  extractTurnSummary,
  parseJsonBody,
} from '../lib/conversation-payload'

describe('parseJsonBody', () => {
  it('returns the parsed object for a valid JSON body', () => {
    expect(parseJsonBody('{"messages":[]}')).toEqual({ messages: [] })
  })

  it('returns null for a truncated payload so the raw text stays usable', () => {
    expect(parseJsonBody('{"messages":[{"role":"user"')).toBeNull()
  })

  it('returns null for missing or empty bodies', () => {
    expect(parseJsonBody(undefined)).toBeNull()
    expect(parseJsonBody('')).toBeNull()
  })
})

describe('extractRequestMessages', () => {
  it('reads openai messages including tool calls and tool results', () => {
    const body = {
      messages: [
        { role: 'system', content: 'You are helpful.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is the weather?' },
            { type: 'image_url' },
          ],
        },
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            {
              id: 'call-1',
              function: { name: 'get_weather', arguments: '{"city":"x"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call-1', content: 'sunny' },
      ],
    }
    const messages = extractRequestMessages(body)
    expect(messages).toHaveLength(4)
    expect(messages?.[0]).toEqual({
      role: 'system',
      content: 'You are helpful.',
      toolCalls: [],
    })
    expect(messages?.[1]?.content).toBe('What is the weather?\n[image_url]')
    expect(messages?.[2]?.toolCalls).toEqual([
      { id: 'call-1', name: 'get_weather', arguments: '{"city":"x"}' },
    ])
    expect(messages?.[3]?.toolCallId).toBe('call-1')
    expect(messages?.[3]?.content).toBe('sunny')
  })

  it('prepends the claude top-level system prompt before messages', () => {
    const messages = extractRequestMessages({
      system: 'be brief',
      messages: [{ role: 'user', content: 'hi' }],
    })
    expect(messages?.map((m) => m.role)).toEqual(['system', 'user'])
    expect(messages?.[0]?.content).toBe('be brief')
  })

  it('pairs a claude tool_result block with its tool use id', () => {
    const messages = extractRequestMessages({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'tu-1', content: 'sunny' },
          ],
        },
      ],
    })
    expect(messages?.[0]?.role).toBe('user')
    expect(messages?.[0]?.toolCallId).toBe('tu-1')
  })

  it('reads gemini contents with parts', () => {
    const messages = extractRequestMessages({
      contents: [
        { role: 'user', parts: [{ text: 'hello' }] },
        {
          role: 'model',
          parts: [{ functionCall: { name: 'get_weather', args: { city: 'x' } } }],
        },
        {
          role: 'user',
          parts: [
            { functionResponse: { name: 'get_weather', response: { temp: 20 } } },
          ],
        },
      ],
    })
    expect(messages).toEqual([
      { role: 'user', content: 'hello', toolCalls: [] },
      { role: 'model', content: '[functionCall: get_weather]', toolCalls: [] },
      {
        role: 'user',
        content: '[functionResponse: get_weather]',
        toolCalls: [],
      },
    ])
  })

  it('reads a responses API string input and item list input', () => {
    expect(extractRequestMessages({ input: 'plain prompt' })).toEqual([
      { role: 'user', content: 'plain prompt', toolCalls: [] },
    ])
    expect(
      extractRequestMessages({
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'a' }] }],
      })
    ).toEqual([{ role: 'user', content: 'a', toolCalls: [] }])
  })

  it('returns null when no message shape is recognized', () => {
    expect(extractRequestMessages({ model: 'gpt' })).toBeNull()
    expect(extractRequestMessages(null)).toBeNull()
  })
})

describe('extractResponseOutput', () => {
  it('reads the gateway-normalized stream summary', () => {
    const output = extractResponseOutput({
      content: 'final answer',
      reasoning: 'thinking...',
      tool_calls: [{ id: '1', name: 'lookup', arguments: '{}' }],
    })
    expect(output).toEqual({
      content: 'final answer',
      reasoning: 'thinking...',
      toolCalls: [{ id: '1', name: 'lookup', arguments: '{}' }],
    })
  })

  it('reads a non-streamed openai choice message', () => {
    const output = extractResponseOutput({
      choices: [
        {
          message: {
            content: 'hi there',
            reasoning_content: 'hmm',
            tool_calls: [
              { function: { name: 'f', arguments: '{"a":1}' } },
            ],
          },
        },
      ],
    })
    expect(output).toEqual({
      content: 'hi there',
      reasoning: 'hmm',
      toolCalls: [{ name: 'f', arguments: '{"a":1}' }],
    })
  })

  it('reads a non-streamed claude response with tool_use blocks', () => {
    const output = extractResponseOutput({
      stop_reason: 'tool_use',
      content: [
        { type: 'text', text: 'calling tool' },
        { type: 'tool_use', id: 'tu-9', name: 'search', input: { q: 'x' } },
      ],
    })
    expect(output?.content).toBe('calling tool')
    expect(output?.toolCalls).toEqual([
      {
        id: 'tu-9',
        name: 'search',
        arguments: '{\n  "q": "x"\n}',
      },
    ])
  })

  it('reads a non-streamed gemini response with function calls', () => {
    const output = extractResponseOutput({
      candidates: [
        {
          content: {
            parts: [
              { text: 'sure' },
              { functionCall: { name: 'lookup', args: { city: 'x' } } },
            ],
          },
        },
      ],
    })
    expect(output?.content).toBe('sure')
    expect(output?.toolCalls).toEqual([
      { name: 'lookup', arguments: '{\n  "city": "x"\n}' },
    ])
  })

  it('returns null for an unrecognized response shape', () => {
    expect(extractResponseOutput({ error: 'boom' })).toBeNull()
    expect(extractResponseOutput(null)).toBeNull()
  })
})

describe('extractTurnSummary', () => {
  it('counts tool results and dedupes tool call names of one turn', () => {
    const request = JSON.stringify({
      messages: [
        { role: 'user', content: 'weather?' },
        { role: 'tool', tool_call_id: 'c1', content: 'sunny' },
        { role: 'tool', tool_call_id: 'c2', content: 'raining' },
      ],
    })
    const response = JSON.stringify({
      content: '',
      tool_calls: [
        { id: 'c3', name: 'lookup', arguments: '{}' },
        { id: 'c4', name: 'lookup', arguments: '{}' },
      ],
    })
    expect(extractTurnSummary(request, response)).toEqual({
      callNames: ['lookup'],
      resultCount: 2,
    })
  })

  it('returns zero events when payloads are missing or unrecognized', () => {
    expect(extractTurnSummary(undefined, undefined)).toEqual({
      callNames: [],
      resultCount: 0,
    })
    expect(extractTurnSummary('{"model":"gpt"}', '{"error":"x"}')).toEqual({
      callNames: [],
      resultCount: 0,
    })
  })
})
