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
import { t } from 'i18next'

import type { ApiResponse } from '@/features/profile/types'
import { api } from '@/lib/api'
import { createServerError } from '@/lib/server-error-message'

export interface ConversationLog {
  id: number
  request_id: string
  conversation_id: string
  user_id: number
  token_id: number
  token_name: string
  model_name: string
  ip: string
  created_at: number
  use_time: number
  relay_format: string
  is_stream: boolean
  status_code: number
  finish_reason: string
  request_body?: string
  response_body?: string
}

export interface ConversationLogFilters {
  p: number
  page_size: number
  request_id?: string
  conversation_id?: string
  user_id?: number
  model_name?: string
  token_name?: string
  is_stream?: boolean
  start_timestamp?: number
  end_timestamp?: number
}

export async function getConversationLogs(
  params: ConversationLogFilters
): Promise<{ items: ConversationLog[]; total: number }> {
  const response = await api.get<
    ApiResponse<{ items: ConversationLog[]; total: number }>
  >('/api/conversation_log/', { params })
  if (!response.data.success || !response.data.data) {
    throw createServerError(
      response.data,
      t('Failed to load conversation records')
    )
  }
  return response.data.data
}

export async function getConversationLogDetail(
  id: number
): Promise<ConversationLog> {
  const response = await api.get<ApiResponse<ConversationLog>>(
    `/api/conversation_log/${id}`
  )
  if (!response.data.success || !response.data.data) {
    throw createServerError(
      response.data,
      t('Failed to load conversation records')
    )
  }
  return response.data.data
}

export async function getConversationTrace(
  anchorId: number
): Promise<ConversationLog[]> {
  const response = await api.get<ApiResponse<ConversationLog[]>>(
    '/api/conversation_log/trace',
    { params: { id: anchorId } }
  )
  if (!response.data.success || !response.data.data) {
    throw createServerError(response.data, t('Failed to load the trace'))
  }
  return response.data.data
}

export async function cleanupConversationLogs(): Promise<number> {
  const response = await api.post<
    ApiResponse<{ deleted_count: number }>
  >('/api/conversation_log/cleanup')
  if (!response.data.success || !response.data.data) {
    throw createServerError(
      response.data,
      t('Failed to clean up expired conversation logs')
    )
  }
  return response.data.data.deleted_count
}
