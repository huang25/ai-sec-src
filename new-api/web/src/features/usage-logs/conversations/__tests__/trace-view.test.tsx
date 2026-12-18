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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ConversationLog } from '../api'
import { ConversationTraceView } from '../components/conversation-trace-view'

const baseLog: ConversationLog = {
  id: 1,
  request_id: 'req-1',
  conversation_id: 'conv-1',
  user_id: 1,
  token_id: 1,
  token_name: 'agent',
  model_name: 'gpt-4o',
  ip: '127.0.0.1',
  created_at: 1730000000,
  use_time: 1200,
  relay_format: 'openai',
  is_stream: true,
  status_code: 200,
  finish_reason: 'stop',
  request_body: JSON.stringify({
    messages: [{ role: 'user', content: 'What is the weather?' }],
  }),
  response_body: JSON.stringify({
    content: 'It is sunny.',
    tool_calls: [],
  }),
}

const toolCallLog: ConversationLog = {
  ...baseLog,
  id: 2,
  request_id: 'req-2',
  model_name: 'gpt-4o-mini',
  created_at: 1730000060,
  finish_reason: 'tool_calls',
  request_body: JSON.stringify({
    messages: [
      { role: 'user', content: 'And in Beijing?' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'tc0',
            function: { name: 'get_weather', arguments: '{"city":"Beijing"}' },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'tc0',
        content: '{"condition":"sunny"}',
      },
    ],
  }),
  response_body: JSON.stringify({
    content: '',
    tool_calls: [
      { id: 'tc1', name: 'get_weather', arguments: '{"city":"Beijing"}' },
    ],
  }),
}

function renderTrace(trace: ConversationLog[], anchorId: number) {
  return render(<ConversationTraceView trace={trace} anchorId={anchorId} />)
}

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ConversationTraceView', () => {
  it('lists every turn in order and marks the anchor turn as selected', () => {
    renderTrace([baseLog, toolCallLog], baseLog.id)
    const nav = screen.getByRole('navigation', { name: 'Conversation turns' })
    const buttons = within(nav).getAllByRole('button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true')
    expect(buttons[1]).toHaveAttribute('aria-pressed', 'false')
    expect(within(buttons[0]).getByText('Turn 1')).toBeInTheDocument()
    expect(within(buttons[0]).getByText('gpt-4o')).toBeInTheDocument()
    expect(within(buttons[1]).getByText('Turn 2')).toBeInTheDocument()
    expect(within(buttons[1]).getByText('gpt-4o-mini')).toBeInTheDocument()
  })

  it('marks tool calls and tool results on the turn rail', () => {
    renderTrace([baseLog, toolCallLog], baseLog.id)
    const nav = screen.getByRole('navigation', { name: 'Conversation turns' })
    const buttons = within(nav).getAllByRole('button')
    expect(
      within(buttons[0]).queryByText(/Tool result/)
    ).not.toBeInTheDocument()
    expect(within(buttons[1]).getByText('get_weather')).toBeInTheDocument()
    expect(within(buttons[1]).getByText(/Tool result/)).toBeInTheDocument()
  })

  it('shows the request messages and the assistant output of the selected turn', () => {
    renderTrace([baseLog], baseLog.id)
    expect(screen.getByText('What is the weather?')).toBeInTheDocument()
    expect(screen.getByText('It is sunny.')).toBeInTheDocument()
    expect(screen.getByText('req-1')).toBeInTheDocument()
  })

  it('switches the detail pane to the clicked turn and renders its tool calls', async () => {
    const user = userEvent.setup()
    renderTrace([baseLog, toolCallLog], baseLog.id)
    await user.click(screen.getByRole('button', { name: /Turn 2/ }))
    expect(screen.getByText('And in Beijing?')).toBeInTheDocument()
    expect(screen.getAllByText('Turn 2')).toHaveLength(2)
    // The tool call is visible three times for turn #2: on the rail, in the
    // request history message and in the response output.
    expect(screen.getAllByText('get_weather')).toHaveLength(3)
    // The earlier call and its tool result are paired by the same id.
    expect(screen.getAllByText('#tc0')).toHaveLength(2)
    expect(screen.getByText('#tc1')).toBeInTheDocument()
    expect(screen.queryByText('It is sunny.')).not.toBeInTheDocument()
  })

  it('renders an empty state when the trace has no turns', () => {
    renderTrace([], 1)
    expect(
      screen.getByText('No conversation records')
    ).toBeInTheDocument()
  })
})
