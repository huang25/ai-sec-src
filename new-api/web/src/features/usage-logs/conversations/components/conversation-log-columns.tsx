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
import { useNavigate } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { TruncatedCell } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import { formatNumber } from '@/lib/format'

import type { ConversationLog } from '../api'

export function useConversationLogColumns(): ColumnDef<ConversationLog>[] {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()

  return useMemo(() => {
    const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
    return [
      {
        accessorKey: 'created_at',
        header: t('Time'),
        size: 170,
        cell: ({ row }) => (
          <span className='font-mono tabular-nums'>
            {dayjs.unix(row.original.created_at).format('YYYY-MM-DD HH:mm:ss')}
          </span>
        ),
        meta: { label: t('Time'), mobileTitle: true },
      },
      {
        accessorKey: 'model_name',
        header: t('Model'),
        size: 180,
        cell: ({ row }) => (
          <TruncatedCell
            className='max-w-44'
            contentClassName='font-medium'
          >
            {row.original.model_name}
          </TruncatedCell>
        ),
        meta: { label: t('Model') },
      },
      {
        accessorKey: 'conversation_id',
        header: t('Conversation'),
        size: 200,
        cell: ({ row }) => (
          <TruncatedCell className='max-w-48 font-mono text-xs'>
            {row.original.conversation_id || '-'}
          </TruncatedCell>
        ),
        meta: { label: t('Conversation') },
      },
      {
        accessorKey: 'user_id',
        header: t('User'),
        size: 90,
        cell: ({ row }) => (
          <span className='text-muted-foreground'>
            #{row.original.user_id}
          </span>
        ),
        meta: { label: t('User') },
      },
      {
        accessorKey: 'token_name',
        header: t('Token'),
        size: 140,
        cell: ({ row }) => (
          <TruncatedCell className='max-w-32'>
            {row.original.token_name || '-'}
          </TruncatedCell>
        ),
        meta: { label: t('Token') },
      },
      {
        accessorKey: 'use_time',
        header: t('Duration'),
        size: 100,
        cell: ({ row }) => (
          <span className='font-mono tabular-nums'>
            {formatNumber(row.original.use_time, locale)} ms
          </span>
        ),
        meta: { label: t('Duration') },
      },
      {
        accessorKey: 'status_code',
        header: t('Status'),
        size: 100,
        cell: ({ row }) => (
          <StatusBadge
            label={String(row.original.status_code)}
            variant={row.original.status_code >= 200 && row.original.status_code < 300 ? 'success' : 'danger'}
          />
        ),
        meta: { label: t('Status'), mobileBadge: true },
      },
      {
        id: 'trace',
        header: t('Trace'),
        size: 90,
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant='ghost'
            size='sm'
            className='h-7 px-2'
            onClick={() => {
              void navigate({
                to: '/usage-logs/conversations/$id',
                params: { id: String(row.original.id) },
              })
            }}
          >
            {t('Trace')}
          </Button>
        ),
        meta: { label: t('Trace') },
      },
    ]
  }, [t, i18n, navigate])
}
