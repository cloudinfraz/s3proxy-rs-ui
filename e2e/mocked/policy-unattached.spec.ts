import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo, policySummaryFixture } from './control-fixtures'

// US4 (T011 #190, T012 #191): "Unattached only" view and server total on Managed policies, in a real browser
// with the real request serialization and response validation. Synthetic data only.
type Summary = components['schemas']['AdminPolicySummary']
type CleanupSummary = components['schemas']['AdminPolicyCleanupSummary']

const pageSize = { default_page_size: 100, max_page_size: 200 }
// "All": two rows only (one candidate). Filtered: three server pages of 100, 100 and 37 rows; page 1 also
// carries a stale row attached to an identity that the client predicate must reject.
const allRows: Summary[] = [policySummaryFixture(1), policySummaryFixture(2, { credential_attachment_count: 1 })]
const filteredPages: Summary[][] = [
  [...Array.from({ length: 99 }, (_, index) => policySummaryFixture(100 + index)), policySummaryFixture(199, { name: 'StaleAttached', credential_attachment_count: 1 })],
  Array.from({ length: 100 }, (_, index) => policySummaryFixture(200 + index)),
  Array.from({ length: 37 }, (_, index) => policySummaryFixture(300 + index)),
]
const evaluatedAt = '2026-12-15T14:02:00Z'
const token = (id: string) => id.slice(-12).padStart(64, 'b')

type CountAnswer = { status?: number; json: unknown }

async function mockUnattached(page: Page, script: { count?: (deleted: number) => CountAnswer; filteredStatus?: number } = {}) {
  const verify = await mockControlApi(page)
  const deleted = new Set<string>()
  const lists: URLSearchParams[] = []
  const counts: string[] = []
  const mutations: string[] = []
  const unexpected: string[] = []
  const count = script.count ?? (gone => ({ json: { unattached_deletable_count: 236 - gone, truncated: false, count_limit: 10000, evaluated_at: evaluatedAt } satisfies CleanupSummary }))
  await page.route('**/admin/ui/policies**', async route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.fallback()
    const url = new URL(request.url())
    const method = request.method()
    if (url.pathname === '/admin/ui/policies' && method === 'GET') {
      lists.push(url.searchParams)
      if (!url.searchParams.has('attachment_state')) return route.fulfill({ json: { items: allRows, next_after_id: null, ...pageSize } })
      if (script.filteredStatus) return route.fulfill({ status: script.filteredStatus, json: { error: 'invalid attachment_state' } })
      const index = [null, filteredPages[0].at(-1)!.id, filteredPages[1].at(-1)!.id].indexOf(url.searchParams.get('after_id'))
      const items = filteredPages[index].filter(row => !deleted.has(row.id))
      return route.fulfill({ json: { items, next_after_id: index < 2 ? filteredPages[index].at(-1)!.id : null, ...pageSize } })
    }
    if (url.pathname === '/admin/ui/policies/cleanup-summary' && method === 'GET') {
      counts.push(url.search)
      const answer = count(deleted.size)
      return route.fulfill({ status: answer.status ?? 200, json: answer.json })
    }
    const id = url.pathname.replace('/admin/ui/policies/', '')
    const row = filteredPages.flat().find(candidate => candidate.id === id)
    if (!row) { unexpected.push(`${method} ${url.pathname}`); return route.abort() }
    mutations.push(`${method} ${id}`)
    if (method === 'GET') return route.fulfill({ json: { policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: token(id) } satisfies components['schemas']['AdminPolicyDetail'] })
    if (method === 'DELETE') {
      expect(request.postDataJSON()).toEqual({ expected_impact_token: token(id) })
      deleted.add(id)
      return route.fulfill({ json: { changed: true, deleted: true, detail: null } satisfies components['schemas']['AdminPolicyMutationResult'] })
    }
    unexpected.push(`${method} ${url.pathname}`)
    return route.abort()
  })
  return { lists, counts, mutations, deleted, verify() { expect(unexpected).toEqual([]); verify() } }
}

async function openUnattached(page: Page) {
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByText('1 unattached of 2 policies on this page')).toBeVisible()
  await page.getByRole('group', { name: 'Managed policy view' }).getByRole('button', { name: 'Unattached only' }).click()
  await expect(page.getByText('CleanupPolicy100', { exact: true })).toBeVisible()
}
const localTime = (page: Page) => page.evaluate(iso => { const date = new Date(iso); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` }, evaluatedAt)
const names = (params: URLSearchParams) => [...params.keys()].sort()

test('US4-1, US4-2, US4-3, US4-6: filtered view sends one attachment_state, shows the exact total, and a run restarts at the first filtered page', async ({ page }) => {
  const state = await mockUnattached(page)
  await openUnattached(page)
  const time = await localTime(page)
  await expect(page.getByText(`236 unattached policies, as of ${time}`)).toBeVisible()
  await expect(page.getByText('99 unattached of 100 policies on this page')).toBeVisible()
  expect(state.lists.map(names)).toEqual([['limit'], ['attachment_state', 'limit']])
  expect(state.lists[1].getAll('attachment_state')).toEqual(['unattached_deletable'])
  expect(state.lists[1].get('limit')).toBe('100')
  expect(state.counts).toEqual([''])
  await expect(page.getByRole('checkbox', { name: 'Select StaleAttached for cleanup' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Next policy page' }).click()
  await expect(page.getByText('Page 2')).toBeVisible()
  await expect(page.getByText('CleanupPolicy200', { exact: true })).toBeVisible()
  expect(state.lists.map(names).at(-1)).toEqual(['after_id', 'attachment_state', 'limit'])
  expect(state.lists.at(-1)!.getAll('attachment_state')).toEqual(['unattached_deletable'])

  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await page.getByRole('checkbox', { name: 'Select CleanupPolicy203 for cleanup' }).uncheck()
  await page.getByRole('button', { name: 'Delete selected (19)' }).click()
  await page.getByRole('alertdialog', { name: 'Delete unattached policies' }).getByRole('button', { name: 'Delete 19 policies' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toHaveText('19 deleted, 0 failed, 0 need verification.', { timeout: 20_000 })

  const ids = Array.from({ length: 20 }, (_, index) => policySummaryFixture(200 + index).id).filter(id => id !== policySummaryFixture(203).id)
  expect(state.mutations).toEqual(ids.flatMap(id => [`GET ${id}`, `DELETE ${id}`]))
  expect([...state.deleted]).toEqual(ids)
  await expect(page.getByText('Page 1')).toBeVisible()
  await expect(page.getByText('CleanupPolicy100', { exact: true })).toBeVisible()
  await expect(page.getByText(`217 unattached policies, as of ${time}`)).toBeVisible()
  expect(names(state.lists.at(-1)!)).toEqual(['attachment_state', 'limit'])
  expect(state.counts).toHaveLength(2)
  await expect(page.getByRole('button', { name: 'Delete selected (0)' })).toBeDisabled()
  await page.waitForTimeout(200)
  expect(state.mutations).toHaveLength(38)
  state.verify()
})

test('US4-5: a truncated count reads "10000+" with accessible text "more than 10000", never as exact', async ({ page }) => {
  const state = await mockUnattached(page, { count: () => ({ json: { unattached_deletable_count: 10000, truncated: true, count_limit: 10000, evaluated_at: evaluatedAt } }) })
  await openUnattached(page)
  const time = await localTime(page)
  const total = page.locator('.cleanup-total')
  await expect(total).toHaveText(`10000+more than 10000 unattached policies, as of ${time}`)
  await expect(total.locator('[aria-hidden="true"]')).toHaveText('10000+')
  await expect(total.getByText('more than 10000')).toHaveClass('visually-hidden')
  await expect(total.getByText('10000+')).toBeVisible()
  await expect(page.getByText(/\bruns\b|remaining/i)).toHaveCount(0)
  state.verify()
})

for (const [label, answer] of [
  ['404', { status: 404, json: { error: 'not found' } }],
  ['400', { status: 400, json: { error: 'unknown parameter' } }],
  ['a count above the limit (rejected by response validation)', { json: { unattached_deletable_count: 10001, truncated: false, count_limit: 10000, evaluated_at: evaluatedAt } }],
  ['a missing truncated flag (rejected by response validation)', { json: { unattached_deletable_count: 3, count_limit: 10000, evaluated_at: evaluatedAt } }],
] as const) {
  test(`US4-2: count fallback on ${label}: page-scoped view, no cross-page number, cleanup not blocked`, async ({ page }) => {
    const state = await mockUnattached(page, { count: () => answer })
    await openUnattached(page)
    // The app retries a failed query once (ControlApp retry: 1); wait for both attempts to settle.
    await expect.poll(() => state.counts.length, { timeout: 10_000 }).toBe(2)
    await page.waitForTimeout(100)
    await expect(page.getByText(/unattached policies, as of/)).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText('99 unattached of 100 policies on this page')).toBeVisible()
    await expect(page.getByText('Other pages may contain more unattached policies')).toBeVisible()
    await page.getByRole('button', { name: 'Select unattached on this page' }).click()
    await page.getByRole('button', { name: 'Delete selected (20)' }).click()
    await expect(page.getByRole('alertdialog', { name: 'Delete unattached policies' })).toBeVisible()
    state.verify()
  })
}

// Review round 1 (FR-061): a later failed or invalid count drops the earlier total instead of keeping it.
for (const [label, failure] of [
  ['HTTP 500', { status: 500, json: { error: 'server error' } }],
  ['an invalid response', { json: { unattached_deletable_count: 10001, truncated: false, count_limit: 10000, evaluated_at: evaluatedAt } }],
] as const) {
  test(`US4-2: a refresh whose count ends with ${label} removes the earlier total and keeps cleanup usable`, async ({ page }) => {
    let failing = false
    const state = await mockUnattached(page, { count: () => failing ? failure : { json: { unattached_deletable_count: 137, truncated: false, count_limit: 10000, evaluated_at: evaluatedAt } } })
    await openUnattached(page)
    await expect(page.getByText(`137 unattached policies, as of ${await localTime(page)}`)).toBeVisible()
    failing = true
    await page.getByRole('button', { name: 'Refresh' }).click()
    await expect(page.getByText(/unattached policies, as of/)).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText('99 unattached of 100 policies on this page')).toBeVisible()
    await page.getByRole('button', { name: 'Select unattached on this page' }).click()
    await page.getByRole('button', { name: 'Delete selected (20)' }).click()
    await expect(page.getByRole('alertdialog', { name: 'Delete unattached policies' })).toBeVisible()
    expect(state.mutations).toEqual([])
    state.verify()
  })
}

test('US4-6: a 400 on the filtered list is that view\'s error, with no unfiltered fallback, and "All" still works', async ({ page }) => {
  const state = await mockUnattached(page, { filteredStatus: 400 })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByText('1 unattached of 2 policies on this page')).toBeVisible()
  const views = page.getByRole('group', { name: 'Managed policy view' })
  await views.getByRole('button', { name: 'Unattached only' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText('CleanupPolicy01', { exact: true })).toHaveCount(0)
  // Only the first "All" read lacks the filter; the filtered view (and its single retry) never fell back.
  expect(state.lists.map(names)[0]).toEqual(['limit'])
  expect(state.lists.slice(1).map(names).every(keys => keys.join() === 'attachment_state,limit')).toBe(true)
  expect(state.lists.length).toBeLessThanOrEqual(3)
  await views.getByRole('button', { name: 'All' }).click()
  await expect(page.getByText('CleanupPolicy01', { exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  state.verify()
})
