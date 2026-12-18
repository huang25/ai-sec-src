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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'

import type { ConversationLog } from '../api'
import { extractTurnSummary } from '../lib/conversation-payload'
import { ConversationPayloadView } from './conversation-payload-view'

function MetaRow(props: { label: string; value: React.ReactNode }) {
  return (
    <div className='flex min-w-0 flex-col gap-0.5'>
      <dt className='text-muted-foreground text-[11px]'>{props.label}</dt>
      <dd className='min-w-0 text-xs break-all'>{props.value}</dd>
    </div>
  )
}

function MetaSection(props: { log: ConversationLog }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const ok = props.log.status_code >= 200 && props.log.status_code < 300
  return (
    <dl className='grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-3'>
      <MetaRow
        label={t('Model')}
        value={<span className='font-medium'>{props.log.model_name}</span>}
      />
      <MetaRow
        label={t('Time')}
        value={
          <span className='font-mono tabular-nums'>
            {dayjs.unix(props.log.created_at).format('YYYY-MM-DD HH:mm:ss')}
          </span>
        }
      />
      <MetaRow
        label={t('Duration')}
        value={
          <span className='font-mono tabular-nums'>
            {formatNumber(props.log.use_time, locale)} ms
          </span>
        }
      />
      <MetaRow label={t('Status')} value={
        <Badge variant={ok ? 'secondary' : 'destructive'} className='font-mono'>
          {props.log.status_code}
        </Badge>
      } />
      <MetaRow
        label={t('Finish reason')}
        value={
          props.log.finish_reason ? (
            <span className='font-mono'>{props.log.finish_reason}</span>
          ) : (
            '-'
          )
        }
      />
      <MetaRow
        label={t('Mode')}
        value={props.log.is_stream ? t('Stream') : t('Non-stream')}
      />
      <MetaRow
        label={t('User')}
        value={<span>#{props.log.user_id}</span>}
      />
      <MetaRow
        label={t('Token')}
        value={props.log.token_name || '-'}
      />
      <MetaRow label={t('Protocol')} value={props.log.relay_format || '-'} />
      <MetaRow
        label={t('Conversation ID')}
        value={props.log.conversation_id || '-'}
      />
      <div className='col-span-2 flex min-w-0 flex-col gap-0.5 sm:col-span-1'>
        <dt className='text-muted-foreground text-[11px]'>{t('Request ID')}</dt>
        <dd className='flex min-w-0 items-center gap-1'>
          <span className='truncate font-mono text-xs'>
            {props.log.request_id}
          </span>
          <CopyButton
            value={props.log.request_id}
            variant='ghost'
            size='icon'
            className='size-6 shrink-0'
          />
        </dd>
      </div>
    </dl>
  )
}

/**
 * Trace timeline: the left rail lists every relay turn of the conversation in
 * order, the right pane shows the selected turn's metadata and payloads.
 */
export function ConversationTraceView(props: {
  trace: ConversationLog[]
  anchorId: number
}) {
  const { t } = useTranslation()
  const anchorExists = props.trace.some(
    (turn) => turn.id === props.anchorId
  )
  const [selectedId, setSelectedId] = useState(
    anchorExists ? props.anchorId : (props.trace[0]?.id ?? 0)
  )
  const selected = props.trace.find((turn) => turn.id === selectedId)
  const selectedIndex =
    props.trace.findIndex((turn) => turn.id === selectedId) + 1

  if (props.trace.length === 0 || !selected) {
    return (
      <p className='text-muted-foreground text-sm'>
        {t('No conversation records')}
      </p>
    )
  }

  return (
    <div className='grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]'>
      <nav
        aria-label={t('Conversation turns')}
        className='flex flex-col gap-1.5'
      >
        {props.trace.map((turn, index) => {
          const active = turn.id === selectedId
          const ok = turn.status_code >= 200 && turn.status_code < 300
          const summary = extractTurnSummary(
            turn.request_body,
            turn.response_body
          )
          return (
            <button
              key={turn.id}
              type='button'
              aria-pressed={active}
              onClick={() => setSelectedId(turn.id)}
              className={`flex flex-col gap-1 rounded-lg border p-2.5 text-left transition-colors ${
                active
                  ? 'border-primary bg-primary/5'
                  : 'hover:bg-muted/60'
              }`}
            >
              <span className='flex items-center justify-between gap-2'>
                <span className='flex min-w-0 items-center gap-1.5'>
                  <Badge
                    variant='secondary'
                    className='shrink-0 font-mono text-[11px] tabular-nums'
                  >
                    {t('Turn {{index}}', { index: index + 1 })}
                  </Badge>
                  <span className='truncate text-xs font-semibold'>
                    {turn.model_name}
                  </span>
                </span>
                <span
                  className={`size-2 shrink-0 rounded-full ${ok ? 'bg-emerald-500' : 'bg-destructive'}`}
                  aria-hidden='true'
                />
              </span>
              {(summary.callNames.length > 0 || summary.resultCount > 0) && (
                <span className='flex flex-wrap items-center gap-1'>
                  {summary.callNames.map((name) => (
                    <Badge
                      key={name}
                      variant='outline'
                      className='border-amber-500/40 bg-amber-500/10 font-mono text-[10px] text-amber-700 dark:text-amber-400'
                    >
                      {name}
                    </Badge>
                  ))}
                  {summary.resultCount > 0 && (
                    <Badge
                      variant='outline'
                      className='border-emerald-500/40 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-400'
                    >
                      {t('Tool result')} ×{summary.resultCount}
                    </Badge>
                  )}
                </span>
              )}
              <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
                {dayjs.unix(turn.created_at).format('HH:mm:ss')} ·{' '}
                {turn.use_time} ms
              </span>
            </button>
          )
        })}
      </nav>
      <div className='min-w-0 space-y-4'>
        <div className='flex items-center gap-2'>
          <Badge variant='secondary' className='font-mono tabular-nums'>
            {t('Turn {{index}}', { index: selectedIndex })}
          </Badge>
        </div>
        <MetaSection log={selected} />
        <section className='space-y-2'>
          <h3 className='text-sm font-medium'>{t('Request')}</h3>
          <ConversationPayloadView
            kind='request'
            raw={selected.request_body}
          />
        </section>
        <section className='space-y-2'>
          <h3 className='text-sm font-medium'>{t('Response')}</h3>
          <ConversationPayloadView
            kind='response'
            raw={selected.response_body}
          />
        </section>
      </div>
    </div>
  )
}
