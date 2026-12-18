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
import { getRouteApi } from '@tanstack/react-router'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsAdmin } from '@/hooks/use-admin'

import { ApiKeysAdminTable } from './components/api-keys-admin-table'
import { ApiKeysDialogs } from './components/api-keys-dialogs'
import { ApiKeysPrimaryButtons } from './components/api-keys-primary-buttons'
import { ApiKeysProvider } from './components/api-keys-provider'
import { ApiKeysTable } from './components/api-keys-table'

const route = getRouteApi('/_authenticated/keys/')

export function ApiKeys() {
  const { t } = useTranslation()
  const isAdmin = useIsAdmin()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  // The "all keys" view is admin-only; a non-admin never renders it even if
  // the URL still carries ?tab=all.
  const showAllKeys = isAdmin && search.tab === 'all'

  const handleTabChange = useCallback(
    (value: string) => {
      void navigate({
        search: (prev) => ({
          ...(prev as Record<string, unknown>),
          tab: value === 'all' ? 'all' : undefined,
        }),
      })
    },
    [navigate]
  )

  return (
    <ApiKeysProvider>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>{t('API Keys')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          {isAdmin && (
            <Tabs
              value={showAllKeys ? 'all' : 'mine'}
              onValueChange={handleTabChange}
            >
              <TabsList>
                <TabsTrigger value='mine'>{t('My API Keys')}</TabsTrigger>
                <TabsTrigger value='all'>{t('All API tokens')}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {!showAllKeys && <ApiKeysPrimaryButtons />}
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          {showAllKeys ? <ApiKeysAdminTable /> : <ApiKeysTable />}
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <ApiKeysDialogs />
    </ApiKeysProvider>
  )
}