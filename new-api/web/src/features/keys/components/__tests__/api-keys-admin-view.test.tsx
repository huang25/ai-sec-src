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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'

import { ApiKeys } from '../..'
import { apiKeySchema } from '../../types'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []

const mineRow = apiKeySchema.parse({
  id: 1,
  name: 'personal-key',
  key: 'mine********5678',
  status: 1,
  remain_quota: 40_000_000,
  used_quota: 60_000_000,
  unlimited_quota: false,
  expired_time: -1,
  created_time: 0,
  accessed_time: 0,
  group: 'default',
  model_limits_enabled: false,
})
const adminRow = {
  ...apiKeySchema.parse({
    id: 7,
    name: 'production',
    key: 'demo********1234',
    status: 1,
    remain_quota: 40_000_000,
    used_quota: 60_000_000,
    unlimited_quota: false,
    expired_time: -1,
    created_time: 0,
    accessed_time: 0,
    group: 'default',
    model_limits_enabled: false,
  }),
  username: 'alice',
  display_name: 'Alice Chen',
}

function KeysPage() {
  return (
    <>
      <ApiKeys />
      <Toaster />
    </>
  )
}

async function renderKeysPage(
  user: AuthUser,
  initialUrl = '/keys/'
) {
  useAuthStore.getState().auth.setUser(user)
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url.startsWith('/api/token/admin')) {
      return {
        data: { success: true, data: { items: [adminRow], total: 1 } },
      }
    }
    if (url.startsWith('/api/token/')) {
      return {
        data: { success: true, data: { items: [mineRow], total: 1 } },
      }
    }
    return { data: { success: true, data: { default: { ratio: 1 } } } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'fake-key-for-test-only' } },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {})
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const keysRoute = createRoute({
    getParentRoute: () => auth,
    path: 'keys/',
    component: KeysPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([keysRoute])]),
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  return { post }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
})
afterEach(() => {
  cleanup()
  toast.dismiss()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  useAuthStore.getState().auth.reset()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

it('shows My/All tabs for admins and switching to All loads cross-user keys with owners', async () => {
  const admin = { id: 1, username: 'admin', role: 10 } as AuthUser
  await renderKeysPage(admin)
  await screen.findByText('personal-key')

  expect(screen.getByRole('tab', { name: 'My API Keys' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'All API tokens' })).toHaveAttribute(
    'aria-selected',
    'false'
  )

  await userEvent.click(screen.getByRole('tab', { name: 'All API tokens' }))
  await screen.findByText('production')
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/token/admin?p=1&size=20')
  )
  expect(
    screen.getByRole('columnheader', { name: 'Owner' })
  ).toBeInTheDocument()
  expect(screen.getByText('alice')).toBeInTheDocument()
  expect(screen.getByText('Alice Chen')).toBeInTheDocument()
  expect(screen.getByText('production')).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'All API tokens' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

it('hides the tabs and the all-keys table for regular users even with ?tab=all', async () => {
  const user = { id: 2, username: 'bob', role: 1 } as AuthUser
  await renderKeysPage(user, '/keys/?tab=all')
  await screen.findByText('personal-key')

  expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Owner' })).toBeNull()
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/token/?p=1&size=20')
  )
  const adminCalls = vi
    .mocked(api.get)
    .mock.calls.filter(([url]) => url.startsWith('/api/token/admin'))
  expect(adminCalls).toHaveLength(0)
})

it('lets admins reveal cross-user keys in the all-keys view', async () => {
  const admin = { id: 1, username: 'admin', role: 100 } as AuthUser
  const { post } = await renderKeysPage(admin, '/keys/?tab=all')
  await screen.findByText('production')

  // 列表仍显示脱敏值；无行操作列、无创建入口（只读语义保持）
  expect(screen.getByText('sk-demo********1234')).toBeInTheDocument()
  expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Create API Key' })
  ).toBeNull()

  // 点击脱敏值：请求明文 key（管理员跨用户分支）并在 Popover 中展示完整密钥
  await userEvent.click(screen.getByText('sk-demo********1234'))
  await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/7/key'))
  expect(await screen.findByText('Full API Key')).toBeInTheDocument()
  expect(
    await screen.findByDisplayValue('sk-fake-key-for-test-only')
  ).toBeInTheDocument()
})

it('passes admin keyword search to /api/token/admin without hitting the personal endpoint', async () => {
  const admin = { id: 1, username: 'admin', role: 10 } as AuthUser
  await renderKeysPage(admin, '/keys/?tab=all')
  await screen.findByText('production')

  await userEvent.type(
    screen.getByPlaceholderText('Filter by name or owner...'),
    'alice'
  )
  await waitFor(
    () => {
      expect(api.get).toHaveBeenCalledWith(
        '/api/token/admin?keyword=alice&p=1&size=20'
      )
    },
    { timeout: 3000 }
  )
  expect(
    vi
      .mocked(api.get)
      .mock.calls.filter(([url]) => url.startsWith('/api/token/search'))
  ).toHaveLength(0)
})

it('keeps admin pagination independent from the personal list page param', async () => {
  const admin = { id: 1, username: 'admin', role: 10 } as AuthUser
  await renderKeysPage(admin, '/keys/?tab=all&page=3')
  await screen.findByText('production')

  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/token/admin?p=1&size=20')
  )
})
