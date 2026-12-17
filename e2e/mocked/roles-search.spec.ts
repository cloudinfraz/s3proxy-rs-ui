import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi } from './control-fixtures'

// T019 (#246, 009 US6-1): "Search roles by name" on the IAM roles page, in a real browser with the real request serialization.
// Synthetic data: 130 "Search-NNN" roles, "ci+deploy" and "Zeta"; pages of 100 by lower-case name when searching.
type Role = components['schemas']['AdminIamRole']
type RolePage = components['schemas']['AdminIamRolePage']
const limits = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 } as const
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const role = (n: number, name: string): Role => ({ id: uuid(n), role_id: `AROA${String(n).padStart(16, '0')}`, account_id: '123456789012', role_path: '/', role_name: name, role_arn: `arn:aws:iam::123456789012:role/${name}`, resource_credential_id: uuid(9999), max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 0, trust_revision: 0, attachment_revision: 0, created_at: '2026-09-06T00:00:00Z', updated_at: '2026-09-06T00:00:00Z' })
const rows: Role[] = [...Array.from({ length: 130 }, (_, index) => role(100 + index, `Search-${String(index + 1).padStart(3, '0')}`)), role(1, 'ci+deploy'), role(2, 'Zeta')]

async function fixture(page: Page, options: { vanishCursor?: boolean; badRequest?: boolean } = {}) {
  const verifyControl = await mockControlApi(page)
  const lists: URLSearchParams[] = []
  const other: string[] = []
  await page.route(url => url.pathname.startsWith('/admin/ui/roles'), route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname !== '/admin/ui/roles') { other.push(`${request.method()} ${url.pathname}`); return route.fallback() }
    if (request.method() !== 'GET') { other.push(`${request.method()} ${url.pathname}`); return route.fallback() }
    const query = url.searchParams
    lists.push(query)
    const prefix = query.get('role_name_prefix')?.toLowerCase()
    if (prefix !== undefined && options.badRequest && prefix === 'bad') return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    const cursor = query.get('after_id')
    if (prefix === undefined) return route.fulfill({ json: { items: [rows[130]], next_after_id: null, limits } satisfies RolePage })
    const matching = rows.filter(row => row.role_name.toLowerCase().startsWith(prefix)).sort((a, b) => (a.role_name.toLowerCase() < b.role_name.toLowerCase() ? -1 : 1))
    if (cursor && options.vanishCursor) return route.fulfill({ status: 409, json: { code: 'Conflict', message: 'The cursor row no longer exists' } })
    const from = cursor ? matching.findIndex(row => row.id === cursor) + 1 : 0
    const items = matching.slice(from, from + 100)
    return route.fulfill({ json: { items, next_after_id: from + 100 < matching.length ? items.at(-1)!.id : null, limits } satisfies RolePage })
  })
  return { lists, other, verify: verifyControl }
}

const field = (page: Page) => page.getByLabel('Search roles by name')

test('T019 US6-1: typing searches after the idle time, Enter at once, pages with the cursor, + is sent encoded, clearing restores the list', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/admin/ui/iam-roles')
  await expect(page.getByText('/ci+deploy')).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100'])

  await field(page).focus()
  await page.keyboard.type('search-0')
  await expect(page.getByText('Roles whose name starts with "search-0"', { exact: true })).toBeVisible()
  await expect(page.getByText('/Search-001')).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100', 'limit=100&role_name_prefix=search-0'])
  await expect(page.getByText('Ordered by role name, ignoring upper and lower case, then by id.')).toBeVisible()

  await field(page).fill('Search')
  await field(page).press('Enter')
  await expect(page.getByText('Page 1')).toBeVisible()
  await expect(page.getByText('/Search-100', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Next role page' }).click()
  await expect(page.getByText('/Search-101')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe(`limit=100&after_id=${rows[99].id}&role_name_prefix=Search`)
  await expect(page.getByText('Page 2')).toBeVisible()

  await field(page).fill('ci+dep')
  await field(page).press('Enter')
  await expect(page.getByText('/ci+deploy')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe('limit=100&role_name_prefix=ci%2Bdep')

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(field(page)).toBeFocused()
  await expect(page.getByText('/ci+deploy')).toBeVisible()
  expect(await page.evaluate(() => ({ url: location.href, local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toMatchObject({ local: [], session: [], fits: true })
  expect(page.url()).not.toContain('Search')
  // No background or prefetch request: every list request above was caused by a typed term, Enter, paging or clear (clear reuses the cached page).
  expect(state.lists.map(query => query.get('role_name_prefix'))).toEqual([null, 'search-0', 'Search', 'Search', 'ci+dep'])
  expect(state.other).toEqual([])
  state.verify()
})

test('T019 invalid term sends nothing, 400 shows the search error, a vanished cursor restarts at page 1 once', async ({ page }) => {
  const state = await fixture(page, { vanishCursor: true, badRequest: true })
  await page.goto('/admin/ui/iam-roles')
  await expect(page.getByText('/ci+deploy')).toBeVisible()
  await field(page).fill('no match')
  await field(page).press('Enter')
  await expect(page.getByText(/^Not searched\./)).toBeVisible()
  await page.getByRole('button', { name: 'Refresh' }).click()
  expect(state.lists).toHaveLength(1)
  await field(page).fill('zzz')
  await field(page).press('Enter')
  await expect(page.getByText('No role name starts with "zzz".')).toBeVisible()
  await field(page).fill('bad')
  await field(page).press('Enter')
  await expect(page.getByRole('alert')).toContainText('The request is invalid')
  await expect(page.getByText('/ci+deploy')).toHaveCount(0)
  await field(page).fill('search')
  await field(page).press('Enter')
  await expect(page.getByText('/Search-001')).toBeVisible()
  await page.getByRole('button', { name: 'Next role page' }).click()
  await expect(page.getByText('The list changed while you were paging, so the search restarted at page 1.')).toBeVisible()
  await expect(page.getByText('/Search-001')).toBeVisible()
  expect(state.lists.map(query => `${query.get('role_name_prefix')}|${query.get('after_id')}`)).toEqual(['null|null', 'zzz|null', 'bad|null', 'search|null', `search|${rows[99].id}`, 'search|null'])
  state.verify()
})

test('T019 Temporary credentials role list: same search, exact queries, no request on tab focus, other flows unaffected', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/admin/ui/temporary-credentials')
  await expect(page.getByText('/ci+deploy')).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100'])
  await field(page).fill('Search')
  await field(page).press('Enter')
  await expect(page.getByText('Roles whose name starts with "Search"', { exact: true })).toBeVisible()
  await expect(page.getByText('/Search-100', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Next role page' }).click()
  await expect(page.getByText('/Search-101')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe(`limit=100&after_id=${rows[99].id}&role_name_prefix=Search`)
  // Returning to the tab must not send the current search page again (FR-182).
  const before = state.lists.length
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')) })
  await page.waitForTimeout(500)
  expect(state.lists).toHaveLength(before)
  await field(page).fill('bad term')
  await field(page).press('Enter')
  await expect(page.getByText(/^Not searched\./)).toBeVisible()
  expect(state.lists).toHaveLength(before)
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByRole('link', { name: 'Review role' }).first()).toBeVisible()
  expect(state.other).toEqual([])
  state.verify()
})
