import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo } from './control-fixtures'

// T020 (#247, 009 US6-1): "Search bucket routing by virtual bucket name", in a real browser with the real request
// serialization. Synthetic data: 130 "logs-NNN" mappings and "photos"; pages of 100 by lower-case name then id.
type Summary = components['schemas']['VirtualMappingSummary']
const timestamp = '2026-12-15T00:00:00Z'
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const row = (index: number, name: string): Summary => ({ id: idFor(index), virtual_bucket_name: name, azure_container: 'fixturecontainer', credential_id: idFor(9000), credential_access_key: 'fixture-access', backend_id: null, endpoint_prefix: null, enabled: true, created_at: timestamp, updated_at: timestamp })
const rows: Summary[] = [...Array.from({ length: 130 }, (_, index) => row(2000 + index + 1, `logs-${String(index + 1).padStart(3, '0')}`)), row(1, 'photos')]

async function fixture(page: Page, options: { vanishCursor?: boolean } = {}) {
  const verify = await mockControlApi(page)
  const requests: { method: string; path: string; query: URLSearchParams }[] = []
  page.on('request', request => {
    if (!['fetch', 'xhr'].includes(request.resourceType())) return
    const url = new URL(request.url())
    requests.push({ method: request.method(), path: url.pathname, query: url.searchParams })
  })
  await page.route(url => url.pathname === '/admin/ui/virtual-buckets', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const query = new URL(route.request().url()).searchParams
    const prefix = query.get('virtual_bucket_name_prefix')?.toLowerCase()
    if (prefix === undefined) return route.fulfill({ json: { items: [rows.at(-1)!], next_after_id: null } satisfies components['schemas']['VirtualMappingPage'] })
    const matching = rows.filter(item => item.virtual_bucket_name.startsWith(prefix)).sort((a, b) => (a.virtual_bucket_name < b.virtual_bucket_name ? -1 : 1))
    const cursor = query.get('after_id')
    if (cursor && options.vanishCursor) return route.fulfill({ status: 409, json: { code: 'Conflict', message: 'The cursor row no longer exists' } })
    const from = cursor ? matching.findIndex(item => item.id === cursor) + 1 : 0
    const items = matching.slice(from, from + 100)
    return route.fulfill({ json: { items, next_after_id: from + 100 < matching.length ? items.at(-1)!.id : null } satisfies components['schemas']['VirtualMappingPage'] })
  })
  const lists = () => requests.filter(request => request.path === '/admin/ui/virtual-buckets')
  return { requests, lists, verify }
}

test('T020 US6-1: typing searches after the idle time, Enter at once, pages with the cursor, clears to the normal list', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Bucket routing')
  await expect(page.getByRole('button', { name: 'View photos' })).toBeVisible()
  expect(state.lists().map(request => `${request.method} ${request.query.toString()}`)).toEqual(['GET limit=100'])

  const field = page.getByLabel('Search bucket routing by virtual bucket name')
  await field.focus()
  await page.keyboard.type('logs-0')
  await expect(page.getByText('Bucket routing whose virtual bucket name starts with "logs-0"', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View logs-001' })).toBeVisible()
  expect(state.lists().map(request => request.query.toString())).toEqual(['limit=100', 'limit=100&virtual_bucket_name_prefix=logs-0'])
  await expect(page.getByText('Ordered by virtual bucket name, ignoring upper and lower case, then by id.')).toBeVisible()

  await field.fill('LOGS')
  await field.press('Enter')
  await expect(page.getByRole('button', { name: 'View logs-100' })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('button', { name: 'View logs-101' })).toBeVisible()
  expect(state.lists().at(-1)!.query.toString()).toBe(`limit=100&after_id=${rows[99].id}&virtual_bucket_name_prefix=LOGS`)

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(field).toBeFocused()
  await expect(page.getByRole('button', { name: 'View photos' })).toBeVisible()
  expect(state.requests.every(request => request.method === 'GET')).toBe(true)
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toMatchObject({ local: [], session: [], fits: true })
  expect(page.url()).not.toContain('LOGS')
  state.verify()
})

test('T020 US6-1: an invalid term sends nothing, no match is said politely, a vanished cursor restarts at page 1 once', async ({ page }) => {
  const state = await fixture(page, { vanishCursor: true })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Bucket routing')
  await expect(page.getByRole('button', { name: 'View photos' })).toBeVisible()
  const field = page.getByLabel('Search bucket routing by virtual bucket name')
  await field.fill('no_match')
  await field.press('Enter')
  await expect(page.getByText(/^Not searched\./)).toBeVisible()
  await page.getByRole('button', { name: /Refresh/ }).click()
  expect(state.lists()).toHaveLength(1)
  await field.fill('zzz')
  await field.press('Enter')
  await expect(page.getByText('No virtual bucket name starts with "zzz".')).toBeVisible()
  await field.fill('logs')
  await field.press('Enter')
  await expect(page.getByRole('button', { name: 'View logs-001' })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('The list changed while you were paging, so the search restarted at page 1.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'View logs-001' })).toBeVisible()
  expect(state.lists().map(request => `${request.query.get('virtual_bucket_name_prefix')}|${request.query.get('after_id')}`)).toEqual(['null|null', 'zzz|null', 'logs|null', `logs|${rows[99].id}`, 'logs|null'])
  state.verify()
})

test('T020 review: a new search that removes the opener row keeps the dialog open and focus returns to the search field', async ({ page }) => {
  const state = await fixture(page)
  // A controlled clock keeps "typed, then opened before the idle time ends" deterministic on a loaded machine.
  await page.clock.install()
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Bucket routing')
  await page.route(`**/admin/ui/virtual-buckets/${rows.at(-1)!.id}`, route => route.fulfill({ json: { ...rows.at(-1)!, credential_default_backend_id: null, impact_token: 'a'.repeat(64) } satisfies components['schemas']['AdminVirtualMapping'] }))
  const opener = page.getByRole('button', { name: 'View photos' })
  const field = page.getByLabel('Search bucket routing by virtual bucket name')
  // The term is typed and the dialog opened before the 300 ms idle time ends, so the commit lands while the dialog is open.
  await field.fill('logs')
  await opener.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.clock.runFor(400)
  await expect(opener).toHaveCount(0)
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(field).toBeFocused()
  state.verify()
})
