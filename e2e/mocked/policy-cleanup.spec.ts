import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo, policySummaryFixture } from './control-fixtures'

type Summary = components['schemas']['AdminPolicySummary']

// Page order: 1 unattached, 2 attached to an identity, 3 unattached, 4 built in, 5 unattached, 6 attached to a role, 7 unattached.
const rows: Summary[] = [
  policySummaryFixture(1),
  policySummaryFixture(2, { credential_attachment_count: 2 }),
  policySummaryFixture(3),
  policySummaryFixture(4, { built_in: true, deletable: false, name: 'BuiltInSynthetic' }),
  policySummaryFixture(5),
  policySummaryFixture(6, { role_attachment_count: 1 }),
  policySummaryFixture(7),
]

const token = (row: Summary) => String(rows.indexOf(row) + 1).padStart(64, 'a')

async function mockPolicyCleanup(page: Page) {
  const verify = await mockControlApi(page)
  const deleted = new Set<string>()
  const requests: string[] = []
  const unexpected: string[] = []
  await page.route('**/admin/ui/policies**', route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.fallback()
    const url = new URL(request.url())
    const method = request.method()
    if (url.pathname === '/admin/ui/policies' && method === 'GET') {
      return route.fulfill({ json: { items: rows.filter(row => !deleted.has(row.id)), next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
    }
    const id = url.pathname.replace('/admin/ui/policies/', '')
    const row = rows.find(candidate => candidate.id === id)
    if (!row) { unexpected.push(`${method} ${url.pathname}`); return route.abort() }
    requests.push(`${method} ${url.pathname}`)
    if (method === 'GET') return route.fulfill({ json: { policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: token(row) } satisfies components['schemas']['AdminPolicyDetail'] })
    if (method === 'DELETE') {
      expect(request.headers()['x-csrf-token']).toBe('synthetic-csrf')
      expect(request.postDataJSON()).toEqual({ expected_impact_token: token(row) })
      deleted.add(row.id)
      return route.fulfill({ json: { changed: true, deleted: true, detail: null } satisfies components['schemas']['AdminPolicyMutationResult'] })
    }
    unexpected.push(`${method} ${url.pathname}`)
    return route.abort()
  })
  return { requests, deleted, verify() { expect(unexpected).toEqual([]); verify() } }
}

test('policy bulk cleanup rechecks then deletes exactly the selected policies in order', async ({ page }) => {
  const state = await mockPolicyCleanup(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByRole('checkbox')).toHaveCount(4)
  await expect(page.getByRole('checkbox', { name: 'Select BuiltInSynthetic for cleanup' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Select CleanupPolicy02 for cleanup' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Select unattached' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (4)' })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Select CleanupPolicy05 for cleanup' }).uncheck()
  await expect(page.getByRole('button', { name: 'Delete selected (3)' })).toBeVisible()

  await page.getByRole('button', { name: 'Delete selected (3)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  await expect(dialog.getByRole('listitem')).toHaveText([
    'CleanupPolicy01: 0 identity attachments, 0 role attachments',
    'CleanupPolicy03: 0 identity attachments, 0 role attachments',
    'CleanupPolicy07: 0 identity attachments, 0 role attachments',
  ])
  expect(state.requests).toEqual([])
  await dialog.getByRole('button', { name: 'Delete 3 policies' }).click()

  await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toHaveText('3 deleted, 0 failed, 0 need verification.')
  const path = (index: number) => `/admin/ui/policies/${policySummaryFixture(index).id}`
  expect(state.requests).toEqual([1, 3, 7].flatMap(index => [`GET ${path(index)}`, `DELETE ${path(index)}`]))
  expect([...state.deleted]).toEqual([1, 3, 7].map(index => policySummaryFixture(index).id))
  await expect(page.getByText('CleanupPolicy05', { exact: true })).toBeVisible()
  await expect(page.getByText('CleanupPolicy01', { exact: true })).toHaveCount(0)
  state.verify()
})
