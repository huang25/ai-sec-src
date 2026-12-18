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
import type { Table } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { Combobox } from '@/components/ui/combobox'

import { CompactDateTimeRangePicker } from '../../components/compact-date-time-range-picker'
import {
  LogsFilterField,
  LogsFilterInput,
  LogsFilterToolbar,
} from '../../components/logs-filter-toolbar'
import type { ConversationLog, ConversationLogFilters } from '../api'

export function ConversationLogFilterBar(props: {
  table: Table<ConversationLog>
  filters: ConversationLogFilters
  userIdText: string
  onUserIdTextChange: (value: string) => void
  onChange: (patch: Partial<ConversationLogFilters>) => void
  isFetching: boolean
  onSearch: () => void
  onReset: () => void
}) {
  const { t } = useTranslation()
  const dateFilter = (
    <LogsFilterField wide>
      <CompactDateTimeRangePicker
        start={
          props.filters.start_timestamp === undefined
            ? undefined
            : new Date(props.filters.start_timestamp * 1000)
        }
        end={
          props.filters.end_timestamp === undefined
            ? undefined
            : new Date(props.filters.end_timestamp * 1000)
        }
        onChange={({ start, end }) =>
          props.onChange({
            start_timestamp: start
              ? Math.floor(start.getTime() / 1000)
              : undefined,
            end_timestamp: end ? Math.floor(end.getTime() / 1000) : undefined,
          })
        }
      />
    </LogsFilterField>
  )
  const mainFilters = (
    <>
      <LogsFilterField>
        <LogsFilterInput
          aria-label={t('Model name')}
          placeholder={t('Model name')}
          value={props.filters.model_name ?? ''}
          onChange={(event) =>
            props.onChange({ model_name: event.target.value || undefined })
          }
        />
      </LogsFilterField>
      <LogsFilterField>
        <LogsFilterInput
          aria-label={t('Conversation ID')}
          placeholder={t('Conversation ID')}
          value={props.filters.conversation_id ?? ''}
          onChange={(event) =>
            props.onChange({
              conversation_id: event.target.value || undefined,
            })
          }
        />
      </LogsFilterField>
    </>
  )
  const streamFilter = (
    <LogsFilterField>
      <Combobox
        options={[
          { value: 'all', label: t('All modes') },
          { value: 'true', label: t('Stream') },
          { value: 'false', label: t('Non-stream') },
        ]}
        value={
          props.filters.is_stream === undefined
            ? 'all'
            : String(props.filters.is_stream)
        }
        onValueChange={(value) => {
          if (value === null) return
          if (value === 'all') {
            props.onChange({ is_stream: undefined })
            return
          }
          props.onChange({ is_stream: value === 'true' })
        }}
        aria-label={t('Mode')}
        className='w-full'
      />
    </LogsFilterField>
  )
  const advancedFilters = (
    <>
      <LogsFilterField>
        <LogsFilterInput
          aria-label={t('Request ID')}
          placeholder={t('Request ID')}
          value={props.filters.request_id ?? ''}
          onChange={(event) =>
            props.onChange({ request_id: event.target.value || undefined })
          }
        />
      </LogsFilterField>
      <LogsFilterField>
        <LogsFilterInput
          aria-label={t('Token name')}
          placeholder={t('Token name')}
          value={props.filters.token_name ?? ''}
          onChange={(event) =>
            props.onChange({ token_name: event.target.value || undefined })
          }
        />
      </LogsFilterField>
      <LogsFilterField>
        <LogsFilterInput
          aria-label={t('User ID')}
          placeholder={t('User ID')}
          value={props.userIdText}
          onChange={(event) => props.onUserIdTextChange(event.target.value)}
        />
      </LogsFilterField>
      {streamFilter}
    </>
  )
  const advancedCount = [
    props.filters.request_id,
    props.filters.token_name,
    props.filters.user_id,
    props.filters.is_stream !== undefined,
  ].filter(Boolean).length
  const filterCount =
    advancedCount +
    [
      props.filters.model_name,
      props.filters.conversation_id,
    ].filter(Boolean).length
  const hasFilters =
    filterCount > 0 ||
    props.filters.start_timestamp !== undefined ||
    props.filters.end_timestamp !== undefined
  return (
    <LogsFilterToolbar
      table={props.table}
      primaryFilters={
        <>
          {dateFilter}
          {mainFilters}
        </>
      }
      advancedFilters={advancedFilters}
      mobilePinnedFilters={dateFilter}
      mobileFilters={
        <>
          {mainFilters}
          {advancedFilters}
        </>
      }
      mobileFilterCount={filterCount}
      advancedFilterCount={advancedCount}
      hasActiveFilters={hasFilters}
      hasAdvancedActiveFilters={advancedCount > 0}
      searchLoading={props.isFetching}
      onSearch={props.onSearch}
      onReset={props.onReset}
    />
  )
}
