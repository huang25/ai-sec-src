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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Trash2 } from 'lucide-react'

import { cleanupConversationLogs } from './api'
import { ConversationLogViewer } from './components/conversation-log-viewer'

export function ConversationLogs() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const cleanup = useMutation({
    mutationFn: cleanupConversationLogs,
    onSuccess: (deleted) => {
      setCleanupOpen(false)
      toast.success(
        t('{{count}} expired conversation logs removed.', { count: deleted })
      )
      void queryClient.invalidateQueries({ queryKey: ['conversation-logs'] })
    },
  })

  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>
        {t('Conversation Logs')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          onClick={() => setCleanupOpen(true)}
        >
          <Trash2 aria-hidden='true' />
          {t('Clean up expired logs')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='flex h-full min-h-0 flex-col gap-3'>
          <div className='min-h-0 flex-1'>
            <ConversationLogViewer />
          </div>
        </div>
      </SectionPageLayout.Content>
      <ConfirmDialog
        open={cleanupOpen}
        onOpenChange={(open) => {
          if (!cleanup.isPending) setCleanupOpen(open)
        }}
        title={t('Clean up expired logs')}
        desc={t(
          'Expired conversation logs older than the retention setting will be removed immediately.'
        )}
        destructive
        confirmText={t('Clean up')}
        isLoading={cleanup.isPending}
        handleConfirm={() => cleanup.mutate()}
      />
    </SectionPageLayout>
  )
}
