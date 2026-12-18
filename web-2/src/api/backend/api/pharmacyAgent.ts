import { request } from '@/utils/request'
import type { PiRecoveryView } from './piWorkflow'

export interface PharmacyItem {
  index: number
  name: string
  spec: string
  quantity: number | string
  unit: string
  dosage: string
  frequency: string
  days: number | string
  notes: string
}

export type PrescriptionStatus = 'running' | 'queued' | 'interrupted' | 'recovering' | 'succeeded' | 'failed' | 'cancelled'

export interface PrescriptionResult {
  /** report_result 固定 schema */
  summary?: string
  findings?: string[]
  artifacts?: string[]
  /** 旧版结构，兼容历史记录 */
  items?: PharmacyItem[]
  raw_text?: string
}

export interface PrescriptionRecord {
  id: number
  runId: string
  fileName: string
  status: PrescriptionStatus
  itemCount: number | null
  error: string | null
  createdAt: string
}

export interface PrescriptionDetail extends PrescriptionRecord {
  recovery?: PiRecoveryView | null
  objectKey: string
  result: PrescriptionResult | null
  /** OCR 工具返回的原文（从运行事件回查） */
  rawText: string
  run: { status: string, error: string | null, createdAt: string } | null
  imageUrl: string
  updatedAt: string
}

export interface PrescriptionPage {
  items: PrescriptionRecord[]
  total: number
  page: number
  pageSize: number
}

export const PHARMACY_PERMISSIONS = {
  list: 'agent-app:pharmacy:list',
  submit: 'agent-app:pharmacy:submit',
  resume: 'agent-app:pharmacy:resume',
} as const

/** 与后端 / pi_resources 一致的单文件上限；上传前先在前端压缩 */
export const PHARMACY_MAX_BYTES = 2 * 1024 * 1024

export const pharmacyAgentApi = {
  /** 上传药单图片并提交识别（幂等键由前端生成，重复提交复用同一次运行） */
  submit(file: Blob, fileName: string, idempotencyKey: string) {
    const form = new FormData()
    form.append('file', file, fileName)
    return request<{ id: number, runId: string, status: string }>('/api/pharmacy-agent/prescriptions', {
      method: 'POST',
      data: form,
      params: { idempotency_key: idempotencyKey },
      timeout: 60000,
    })
  },
  list(page = 1, pageSize = 10) {
    return request<PrescriptionPage>('/api/pharmacy-agent/prescriptions', {
      method: 'GET',
      params: { page, pageSize },
    })
  },
  detail(id: number) {
    return request<PrescriptionDetail>(`/api/pharmacy-agent/prescriptions/${id}`, { method: 'GET' })
  },
  resume(id: number, requestId: string) {
    return request(`/api/pharmacy-agent/prescriptions/${id}/resume`, { method: 'POST', data: { request_id: requestId } })
  },
  retryDelivery(id: number, requestId: string) {
    return request(`/api/pharmacy-agent/prescriptions/${id}/retry-delivery`, { method: 'POST', data: { request_id: requestId } })
  },
}

/**
 * 过程流直接复用 piWorkflowApi.stream（/api/pi-workflows/runs/:id/stream），
 * 事件语义与「PI 工作流」页面一致，渲染复用 piEventRows。
 */
export { piWorkflowApi as pharmacyRunStream } from './piWorkflow'
