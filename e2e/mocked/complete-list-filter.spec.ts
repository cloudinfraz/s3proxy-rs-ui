import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo } from './control-fixtures'

// 009 US3 (T017): instant filter on Azure backends and Admin API keys. Synthetic data only. The lists are
// complete (no cursor), so typing, clearing and the keyboard must send no request at all.
const timestamp = '2026-12-15T00:00:00Z'
const pad = (value: number) => String(value).padStart(12, '0')
const backend = (index: number, name: string, azure_account: string): components['schemas']['StorageBackendProjection'] => ({
  id: `00000000-0000-4000-8000-${pad(index)}`, name, azure_account, auth_mode: 'managed_identity', managed_identity_client_id: null, user_delegation_sas_enabled: false,
  has_secret_ref: false, region_label: null, enabled: true, credential_default_count: 0, virtual_bucket_count: 0, impact_token: '0123456789abcdef0123456789abcdef',
})
const backends = [backend(1, 'archive', 'eastarchive'), backend(2, 'logs', 'logsaccount'), backend(3, 'East-cold', 'coldaccount'), backend(4, 'hot', 'hotaccount')]
const key = (index: number, key_name: string): components['schemas']['AdminApiKeySummary'] => ({ id: `00000000-0000-4000-8000-${pad(100 + index)}`, key_name, description: null, enabled: true, created_at: timestamp, last_used_at: null, expires_at: null, created_by: null, status: 'active' })
const keys = [key(1, 'automation'), key(2, 'Deploy-CI'), key(3, 'backup'), key(4, 'ci-nightly')]

async function fixture(page: Page) {
  const verify = await mockControlApi(page)
  const log: string[] = []
  await page.route(url => url.pathname === '/admin/ui/backends', route => route.request().method() === 'GET' ? route.fulfill({ json: { count: backends.length, items: backends } satisfies components['schemas']['StorageBackendProjectionListResponse'] }) : route.fallback())
  await page.route(url => url.pathname === '/admin/api-keys', route => route.request().method() === 'GET' ? route.fulfill({ json: keys }) : route.fallback())
  await page.goto('/admin/ui/')
  return { verify, log, track: () => page.on('request', request => { if (['fetch', 'xhr'].includes(request.resourceType())) log.push(`${request.method()} ${new URL(request.url()).pathname}${new URL(request.url()).search}`) }) }
}

test('Azure backends filter by name or account with no request, and clear', async ({ page }) => {
  const { verify, log, track } = await fixture(page)
  await navigateTo(page, 'Azure backends')
  await expect(page.getByText('archive', { exact: true })).toBeVisible()
  track()
  const filter = page.getByLabel('Filter backends')
  await filter.fill('EAST')
  await expect(page.getByText('2 of 4 backends shown')).toBeVisible()
  await expect(page.getByText('East-cold', { exact: true })).toBeVisible()
  await expect(page.getByText('archive', { exact: true })).toBeVisible()
  await expect(page.getByText('logs', { exact: true })).toHaveCount(0)
  await filter.fill('nothing-here')
  await expect(page.getByText('No backends match "nothing-here"')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filter' }).click()
  await expect(filter).toBeFocused()
  await expect(page.getByText('logs', { exact: true })).toBeVisible()
  await filter.fill('hot')
  await filter.press('Escape')
  await expect(filter).toHaveValue('')
  expect(log).toEqual([])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, location.search])).toEqual([0, 0, ''])
  verify()
})

test('Admin keys filter by name with no request, keyboard only', async ({ page }) => {
  const { verify, log, track } = await fixture(page)
  await navigateTo(page, 'Admin keys')
  await expect(page.getByText('automation', { exact: true })).toBeVisible()
  track()
  const filter = page.getByLabel('Filter API keys')
  await filter.focus()
  await page.keyboard.type('ci')
  await expect(page.getByText('2 of 4 API keys shown')).toBeVisible()
  await expect(page.getByText('backup', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Clear filter' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('backup', { exact: true })).toBeVisible()
  expect(log).toEqual([])
  verify()
})
