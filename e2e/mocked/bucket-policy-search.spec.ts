import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo } from './control-fixtures'

// T021 (#248, 009 US6): "Search bucket policies by bucket name" on Bucket policies, in a real browser (desktop and mobile) with the
// real request serialization. Synthetic data: 130 "search-NNN" direct buckets, "other-bucket", and three virtual buckets.
type Summary = components['schemas']['AdminBucketPolicySummary']
const timestamp = '2026-12-15T00:00:00Z'
const pad = (value: number) => String(value).padStart(3, '0')
const direct = (bucket: string): Summary => ({ review_token: 'd'.repeat(64), revision: 1, scope: { kind: 'direct', bucket }, updated_at: timestamp })
const virtual = (bucket: string, n: number): Summary => ({ review_token: 'e'.repeat(64), revision: 1, scope: { kind: 'virtual', bucket, bucket_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, credential_id: `00000000-0000-4000-8000-0001${String(n).padStart(8, '0')}` }, updated_at: timestamp })
const directs = [direct('other-bucket'), ...Array.from({ length: 130 }, (_, index) => direct(`search-${pad(index + 1)}`))]
const virtuals = [virtual('search-virtual', 1), virtual('plain-virtual', 2)]
const keyOf = (row: Summary) => row.scope.kind === 'direct' ? row.scope.bucket : row.scope.bucket_id

async function fixture(page: Page) {
  const verify = await mockControlApi(page)
  const lists: URLSearchParams[] = []
  const background: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (['fetch', 'xhr'].includes(request.resourceType()) && url.pathname.startsWith('/admin/ui/bucket-policies') && request.method() !== 'GET') background.push(`${request.method()} ${url.pathname}`)
  })
  await page.route(url => url.pathname === '/admin/ui/bucket-policies', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const query = new URL(route.request().url()).searchParams
    lists.push(query)
    const prefix = query.get('bucket_prefix')?.toLowerCase()
    const rows = (query.get('scope_kind') === 'virtual' ? virtuals : directs).filter(row => prefix === undefined || (row.scope.bucket as string).toLowerCase().startsWith(prefix))
    const cursor = query.get('after_key')
    const from = cursor === null ? 0 : rows.findIndex(row => keyOf(row) > cursor)
    const start = from < 0 ? rows.length : from
    const items = rows.slice(start, start + 100)
    return route.fulfill({ json: { items, next_after_key: start + 100 < rows.length ? keyOf(items.at(-1)!) : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminBucketPolicyPage'] })
  })
  return { lists, background, verify }
}

test('T021 US6: typing searches after the idle time, Enter at once, pages with after_key, composes with the scope; the exact finder stays', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Bucket policies' }).click()
  await expect(page.getByRole('button', { name: 'View Direct global bucket: other-bucket' })).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100&scope_kind=direct'])

  const field = page.getByLabel('Search bucket policies by bucket name')
  await field.focus()
  await page.keyboard.type('search-0')
  await expect(page.getByText('Bucket policies whose bucket name starts with "search-0"', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View Direct global bucket: search-001' })).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100&scope_kind=direct', 'limit=100&scope_kind=direct&bucket_prefix=search-0'])
  await expect(page.getByLabel('Find by exact bucket name')).toBeVisible()

  await field.fill('SEARCH')
  await field.press('Enter')
  await expect(page.getByText('Page 1')).toBeVisible()
  await expect(page.getByRole('button', { name: 'View Direct global bucket: search-100' })).toBeVisible()
  await page.getByRole('button', { name: 'Next bucket policy page' }).click()
  await expect(page.getByRole('button', { name: 'View Direct global bucket: search-101' })).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe('limit=100&scope_kind=direct&after_key=search-100&bucket_prefix=SEARCH')

  await page.getByRole('button', { name: 'Virtual scoped' }).click()
  await expect(page.getByText(/Virtual bucket: search-virtual/)).toBeVisible()
  await expect(page.getByText(/plain-virtual/)).toHaveCount(0)
  await expect(page.getByText('Page 1')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe('limit=100&scope_kind=virtual&bucket_prefix=SEARCH')
  await expect(page.getByLabel('Find by exact bucket name')).toHaveCount(0)

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(field).toBeFocused()
  await expect(page.getByText(/plain-virtual/)).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe('limit=100&scope_kind=virtual')
  const before = state.lists.length
  await page.waitForTimeout(500)
  expect(state.lists).toHaveLength(before)
  expect(state.background).toEqual([])
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toEqual({ local: [], session: [], fits: true })
  expect(page.url()).not.toContain('SEARCH')
  state.verify()
})

test('T021: an invalid term sends nothing and Refresh stays blocked; no match is said politely', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Bucket policies' }).click()
  await expect(page.getByRole('button', { name: 'View Direct global bucket: other-bucket' })).toBeVisible()
  const field = page.getByLabel('Search bucket policies by bucket name')
  await field.fill('bad_term')
  await field.press('Enter')
  await expect(page.getByText(/^Not searched\./)).toBeVisible()
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click()
  await page.waitForTimeout(300)
  expect(state.lists).toHaveLength(1)
  await field.fill('zzz')
  await field.press('Enter')
  await expect(page.getByText('No bucket name starts with "zzz" in this scope.')).toBeVisible()
  expect(state.lists.map(query => query.get('bucket_prefix'))).toEqual([null, 'zzz'])
  state.verify()
})
