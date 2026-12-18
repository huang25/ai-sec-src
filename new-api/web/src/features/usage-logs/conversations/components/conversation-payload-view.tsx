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
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'

import {
  extractRequestMessages,
  extractResponseOutput,
  parseJsonBody,
  prettyJson,
  type ChatMessage,
  type ChatToolCall,
} from '../lib/conversation-payload'

function ToolCallsBlock(props: { calls: ChatToolCall[] }) {
  if (props.calls.length === 0) return null
  const nameSeen = new Map<string, number>()
  return (
    <div className='space-y-1.5'>
      {props.calls.map((call) => {
        const seq = (nameSeen.get(call.name) ?? 0) + 1
        nameSeen.set(call.name, seq)
        return (
          <div
            key={`${call.name}-${seq}`}
            className='rounded-md border bg-muted/40 p-2'
          >
            <div className='font-mono text-xs font-medium break-all'>
              {call.name}
            </div>
            {call.id && (
              <div className='text-muted-foreground font-mono text-[11px] break-all'>
                #{call.id}
              </div>
            )}
            {call.arguments && (
              <pre className='mt-1 max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap break-all'>
                {call.arguments}
              </pre>
            )}
          </div>
        )
      })}
    </div>
  )
}

function MessageBlock(props: { message: ChatMessage }) {
  const { t } = useTranslation()
  const isToolResult =
    props.message.role === 'tool' || !!props.message.toolCallId
  return (
    <div className='space-y-1.5 rounded-md border p-2.5'>
      <div className='flex items-center gap-2'>
        {isToolResult ? (
          <Badge
            variant='outline'
            className='border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-400'
          >
            {t('Tool result')}
          </Badge>
        ) : (
          <Badge variant='outline' className='font-mono text-[11px] uppercase'>
            {props.message.role}
          </Badge>
        )}
        {props.message.toolCallId && (
          <span className='text-muted-foreground font-mono text-[11px] break-all'>
            #{props.message.toolCallId}
          </span>
        )}
      </div>
      {props.message.content && (
        <p className='font-mono text-xs whitespace-pre-wrap break-all'>
          {props.message.content}
        </p>
      )}
      <ToolCallsBlock calls={props.message.toolCalls} />
    </div>
  )
}

function RawJsonSection(props: { raw: string; label: string }) {
  return (
    <details className='group rounded-md border'>
      <summary className='cursor-pointer px-2.5 py-1.5 text-xs font-medium select-none'>
        {props.label}
      </summary>
      <pre className='max-h-96 overflow-auto border-t px-2.5 py-2 font-mono text-xs whitespace-pre-wrap break-all'>
        {props.raw}
      </pre>
    </details>
  )
}

/**
 * Renders one stored payload. The chat-shaped content is shown first; the
 * untouched payload stays reachable behind a collapsible raw section, and a
 * truncated (unparseable) payload degrades to its raw text.
 */
export function ConversationPayloadView(props: {
  kind: 'request' | 'response'
  raw: string | undefined
}) {
  const { t } = useTranslation()
  const raw = props.raw ?? ''
  if (!raw) {
    return (
      <p className='text-muted-foreground text-xs'>
        {t('No payload recorded')}
      </p>
    )
  }

  const body = parseJsonBody(raw)
  if (!body) {
    return (
      <div className='space-y-2'>
        <p className='text-muted-foreground text-xs'>
          {t('The payload was truncated before it was stored')}
        </p>
        <pre className='max-h-48 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap break-all'>
          {raw}
        </pre>
      </div>
    )
  }

  if (props.kind === 'request') {
    const messages = extractRequestMessages(body)
    if (messages) {
      const roleSeen = new Map<string, number>()
      return (
        <div className='space-y-2'>
          <div className='space-y-2'>
            {messages.map((message) => {
              const seq = (roleSeen.get(message.role) ?? 0) + 1
              roleSeen.set(message.role, seq)
              return (
                <MessageBlock
                  key={`${message.role}-${seq}`}
                  message={message}
                />
              )
            })}
          </div>
          <RawJsonSection raw={prettyJson(body)} label={t('Raw request JSON')} />
        </div>
      )
    }
  }

  if (props.kind === 'response') {
    const output = extractResponseOutput(body)
    if (output) {
      return (
        <div className='space-y-2'>
          <MessageBlock
            message={{
              role: 'assistant',
              content: output.content,
              toolCalls: output.toolCalls,
            }}
          />
          {output.reasoning && (
            <details className='rounded-md border' open>
              <summary className='cursor-pointer px-2.5 py-1.5 text-xs font-medium select-none'>
                {t('Reasoning')}
              </summary>
              <pre className='max-h-96 overflow-auto border-t px-2.5 py-2 font-mono text-xs whitespace-pre-wrap break-all'>
                {output.reasoning}
              </pre>
            </details>
          )}
          <RawJsonSection
            raw={prettyJson(body)}
            label={t('Raw response JSON')}
          />
        </div>
      )
    }
  }

  return (
    <RawJsonSection
      raw={prettyJson(body)}
      label={props.kind === 'request' ? t('Raw request JSON') : t('Raw response JSON')}
    />
  )
}
