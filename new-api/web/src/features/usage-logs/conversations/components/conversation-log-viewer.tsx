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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { requireServerSuccess } from '@/lib/server-error-message'

import {
  getConversationLogs,
  type ConversationLog,
  type ConversationLogFilters,
} from '../api'
import { useConversationLogColumns } from './conversation-log-columns'
import { ConversationLogFilterBar } from './conversation-log-filter-bar'

const EMPTY_LOGS: ConversationLog[] = []

// The backend only accepts a strictly positive user id, so a free-form input
// is kept as text and forwarded only once it parses.
function parseUserIdText(value: string): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) return undefined
  return parsed
}

export function ConversationLogViewer() {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<ConversationLogFilters>({
    p: 1,
    page_size: 20,
  })
  const [userIdText, setUserIdText] = useState('')
  const parsedUserId = parseUserIdText(userIdText)
  const params: ConversationLogFilters = {
    ...filters,
    user_id: parsedUserId,
  }
  const invalidRange =
    params.start_timestamp !== undefined &&
    params.end_timestamp !== undefined &&
    params.start_timestamp > params.end_timestamp
  const query = useQuery({
    queryKey: ['conversation-logs', params],
    queryFn: async () =>
      requireServerSuccess(await getConversationLogs(params)),
    enabled: !invalidRange,
    retry: false,
  })
  const columns = useConversationLogColumns()
  const { table } = useDataTable({
    columns,
    data: !query.isError ? (query.data?.items ?? EMPTY_LOGS) : EMPTY_LOGS,
    getRowId: (entry) => String(entry.id),
    totalCount: query.isError ? 0 : (query.data?.total ?? 0),
    pagination: { pageIndex: filters.p - 1, pageSize: filters.page_size },
    onPaginationChange: (updater) => {
      if (query.isFetching || query.isError || invalidRange) return
      setFilters((previous) => {
        const current = {
          pageIndex: previous.p - 1,
          pageSize: previous.page_size,
        }
        const next = typeof updater === 'function' ? updater(current) : updater
        return {
          ...previous,
          p: next.pageSize === previous.page_size ? next.pageIndex + 1 : 1,
          page_size: next.pageSize,
        }
      })
    },
    enableRowSelection: false,
    enableSorting: false,
    manualFiltering: true,
    manualPagination: true,
  })
  const update = (patch: Partial<ConversationLogFilters>) =>
    setFilters((previous) => ({ ...previous, ...patch, p: 1 }))

  return (
    <div className='flex h-full min-h-0 flex-col'>
      <DataTablePage
        table={table}
        columns={columns}
        isLoading={query.isPending && !invalidRange}
        isFetching={query.isFetching}
        emptyTitle={
          query.isError
            ? t('Failed to load conversation records')
            : t('No records')
        }
        paginationInFooter
        className='h-auto min-h-0 flex-1'
        applyHeaderSize
        getColumnClassName={() => 'py-2'}
        tableClassName='[&_[data-slot=table]]:text-[13px] [&_[data-slot=table]_td]:text-[13px] [&_[data-slot=table]_td_*]:text-[13px] [&_[data-slot=table]_th]:text-[13px] [&_[data-slot=table]_th_*]:text-[13px]'
        toolbar={
          <div className='shrink-0 space-y-2'>
            <ConversationLogFilterBar
              table={table}
              filters={filters}
              userIdText={userIdText}
              onUserIdTextChange={setUserIdText}
              onChange={update}
              isFetching={query.isFetching}
              onSearch={() => {
                if (!invalidRange) void query.refetch()
              }}
              onReset={() => {
                setUserIdText('')
                setFilters({ p: 1, page_size: filters.page_size })
              }}
            />
            {invalidRange && (
              <Alert variant='destructive'>
                <AlertDescription>
                  {t('End time must be after start time')}
                </AlertDescription>
              </Alert>
            )}
            {query.isError && (
              <Alert variant='destructive'>
                <AlertDescription className='flex items-center justify-between gap-2'>
                  <span>{t('Failed to load conversation records')}</span>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => void query.refetch()}
                  >
                    {t('Retry')}
                  </Button>
                </AlertDescription>
              </Alert>
            )}
          </div>
        }
      />
    </div>
  )
}
