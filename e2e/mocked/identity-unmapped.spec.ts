import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { collections, mockControlApi } from './control-fixtures'

// US6 (T016 #195): "Unmapped virtual only" view and bounded server total on S3 identities, in a real browser with the real
// request serialization and response validation. Synthetic data only.
type Identity = components['schemas']['IdentityProjection']
type CleanupSummary = components['schemas']['AdminIdentityCleanupSummary']

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (n: number, mappings = 0): Identity => ({
  ...collections['/admin/ui/identities'].items[0],
  credential_id: id(n), s3_access_key: `unmapped-${String(n).padStart(3, '0')}`, access_mode: 'virtual', virtual_bucket_count: mappings, policy_attachment_count: 0,
})
const evaluatedAt = '2026-12-16T10:00:00Z'
const pageSize = { default_page_size: 100, max_page_size: 200 }
const allRows = [row(1, 2), row(2)]
const filteredPages: Identity[][] = [
  [...Array.from({ length: 5 }, (_, index) => row(100 + index)), row(199, 3)],
  Array.from({ length: 3 }, (_, index) => row(200 + index)),
]
const reviewFor = (credentialId: string): components['schemas']['AdminIdentityDeletionReview'] => ({
  credential_id: credentialId, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0,
  active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true, evaluated_at: evaluatedAt, impact_token: 'e'.repeat(64),
})

type CountAnswer = { status?: number; json: unknown }
async function mockUnmapped(page: Page, script: { count?: (deleted: number) => CountAnswer; filteredStatus?: number } = {}) {
  const verify = await mockControlApi(page)
  const deleted = new Set<string>()
  const lists: URLSearchParams[] = []
  const counts: string[] = []
  const mutations: string[] = []
  const count = script.count ?? (gone => ({ json: { unmapped_virtual_count: 8 - gone, truncated: false, count_limit: 10000, evaluated_at: evaluatedAt } satisfies CleanupSummary }))
  await page.route('**/admin/ui/identity-pages?*', route => {
    const url = new URL(route.request().url())
    lists.push(url.searchParams)
    if (!url.searchParams.has('mapping_state')) return route.fulfill({ json: { items: allRows, next_after_id: null, ...pageSize } })
    if (script.filteredStatus) return route.fulfill({ status: script.filteredStatus, json: { error: 'unmapped filter refused' } })
    const index = url.searchParams.get('after_id') === null ? 0 : 1
    const items = filteredPages[index].filter(item => !deleted.has(item.credential_id))
    return route.fulfill({ json: { items, next_after_id: index === 0 ? filteredPages[0].at(-1)!.credential_id : null, ...pageSize } })
  })
  await page.route('**/admin/ui/identities/*/deletion-review', route => {
    const credentialId = new URL(route.request().url()).pathname.split('/').at(-2)!
    mutations.push(`GET ${credentialId}`)
    return route.fulfill({ json: reviewFor(credentialId) })
  })
  await page.route('**/admin/ui/identities/*', route => {
    const url = new URL(route.request().url())
    const method = route.request().method()
    if (url.pathname.endsWith('/cleanup-summary')) { counts.push(url.search); const answer = count(deleted.size); return route.fulfill({ status: answer.status ?? 200, json: answer.json }) }
    const credentialId = url.pathname.split('/').at(-1)!
    if (method === 'DELETE') {
      expect(route.request().postDataJSON()).toEqual({ expected_impact_token: 'e'.repeat(64) })
      mutations.push(`DELETE ${credentialId}`)
      deleted.add(credentialId)
      return route.fulfill({ status: 204 })
    }
    return route.fallback()
  })
  return { lists, counts, mutations, deleted, verify }
}
const localTime = (page: Page) => page.evaluate(iso => { const date = new Date(iso); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` }, evaluatedAt)
const names = (params: URLSearchParams) => [...params.keys()].sort()

test('US6-1: the filtered view sends one mapping_state, shows the exact total, and a run deletes exactly the confirmed ids then restarts at the first filtered page', async ({ page }) => {
  const state = await mockUnmapped(page)
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('1 cleanup candidates of 2 identities on this page')).toBeVisible()
  expect(state.counts).toEqual([])
  await page.locator('.identity-view-filter select').selectOption('unmapped')
  await expect(page.getByText('unmapped-100', { exact: true }).first()).toBeVisible()
  const time = await localTime(page)
  await expect(page.getByText(`8 unmapped virtual identities, as of ${time}`)).toBeVisible()
  expect(names(state.lists.at(-1)!)).toEqual(['limit', 'mapping_state'])
  expect(state.lists.at(-1)!.get('mapping_state')).toBe('unmapped_virtual')
  expect(state.lists.at(-1)!.has('access_mode')).toBe(false)
  expect(state.counts).toEqual([''])
  // The stale row (has mappings) is shown but never selectable.
  await expect(page.getByRole('checkbox', { name: 'Select unmapped-199 for cleanup' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await page.getByRole('checkbox', { name: 'Select unmapped-102 for cleanup' }).uncheck()
  await page.getByRole('button', { name: 'Delete selected (4)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  await dialog.getByRole('button', { name: 'Delete 4 identities' }).click()
  await expect(page.getByText('4 deleted, 0 failed, 0 need verification.')).toBeVisible()
  expect(state.mutations.filter(entry => entry.startsWith('DELETE')).map(entry => entry.slice(7))).toEqual([id(100), id(101), id(103), id(104)])
  expect(state.mutations.filter(entry => entry.startsWith('GET')).map(entry => entry.slice(4))).toEqual([id(100), id(101), id(103), id(104)])
  expect([...state.deleted]).toEqual([id(100), id(101), id(103), id(104)])
  await expect(page.getByText(`4 unmapped virtual identities, as of ${time}`)).toBeVisible()
  await expect(page.getByText('Page 1')).toBeVisible()
  state.verify()
})

test('US6-1: a truncated total reads "10000+", never as exact, and a failed count falls back silently', async ({ page }) => {
  const state = await mockUnmapped(page, { count: () => ({ json: { unmapped_virtual_count: 10000, truncated: true, count_limit: 10000, evaluated_at: evaluatedAt } satisfies CleanupSummary }) })
  await page.goto('/admin/ui/credentials')
  await page.locator('.identity-view-filter select').selectOption('unmapped')
  await expect(page.locator('.cleanup-total')).toContainText('more than 10000 unmapped virtual identities, as of')
  await expect(page.locator('.cleanup-total [aria-hidden="true"]')).toHaveText('10000+')
  state.verify()
})

test('US6-1: a failed count shows no total and no error, and cleanup stays usable', async ({ page }) => {
  const state = await mockUnmapped(page, { count: () => ({ status: 503, json: { error: 'unavailable' } }) })
  await page.goto('/admin/ui/credentials')
  await page.locator('.identity-view-filter select').selectOption('unmapped')
  await expect(page.getByText('unmapped-100', { exact: true }).first()).toBeVisible()
  await expect(page.locator('.cleanup-total')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (5)' })).toBeVisible()
  expect(state.mutations).toEqual([])
})

test('US6-1: a rejected filter is an error of that view with no unfiltered fallback; switching back to All works', async ({ page }) => {
  const state = await mockUnmapped(page, { filteredStatus: 400 })
  await page.goto('/admin/ui/credentials')
  await page.locator('.identity-view-filter select').selectOption('unmapped')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await page.locator('.identity-view-filter select').selectOption('all')
  await expect(page.getByText('1 cleanup candidates of 2 identities on this page')).toBeVisible()
  expect(state.mutations).toEqual([])
})
