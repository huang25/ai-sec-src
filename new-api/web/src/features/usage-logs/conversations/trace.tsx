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
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getConversationTrace } from './api'
import { ConversationTraceView } from './components/conversation-trace-view'

export function ConversationTrace(props: { anchorId: number }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['conversation-trace', props.anchorId],
    queryFn: async () =>
      requireServerSuccess(await getConversationTrace(props.anchorId)),
    retry: false,
  })

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Conversation Trace')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='ghost'
          size='sm'
          render={<Link to='/usage-logs/conversations' />}
        >
          <ArrowLeft aria-hidden='true' />
          {t('Back to conversation logs')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='flex flex-col gap-4'>
          {query.isPending && (
            <p className='text-muted-foreground text-sm'>
              {t('Loading trace...')}
            </p>
          )}
          {query.isError && (
            <p className='text-destructive text-sm'>
              {t('Failed to load the trace')}
            </p>
          )}
          {query.data && (
            <ConversationTraceView
              trace={query.data}
              anchorId={props.anchorId}
            />
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
