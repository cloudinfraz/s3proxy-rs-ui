import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo } from './control-fixtures'

// T022 (#249, 009 US6-1): typeahead in the backend picker of the create identity dialog, in a real browser with the real request
// serialization. Synthetic data: 130 "archive-NNN" backends and "zeta"; search pages of 100 by lower-case name then id.
type Option = components['schemas']['StorageBackendOption']
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const option = (index: number, name: string): Option => ({ id: idFor(index), name, azure_account: `account${index}`, auth_mode: 'managed_identity', enabled: true })
const backends: Option[] = [...Array.from({ length: 130 }, (_, index) => option(index + 1, `archive-${String(index + 1).padStart(3, '0')}`)), option(900, 'zeta')]

async function fixture(page: Page, options: { vanishCursor?: boolean } = {}) {
  const verify = await mockControlApi(page)
  const requests: { method: string; path: string; query: URLSearchParams }[] = []
  page.on('request', request => {
    if (!['fetch', 'xhr'].includes(request.resourceType())) return
    const url = new URL(request.url())
    requests.push({ method: request.method(), path: url.pathname, query: url.searchParams })
  })
  await page.route(url => url.pathname === '/admin/ui/backend-options', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const query = new URL(route.request().url()).searchParams
    const prefix = query.get('name_prefix')?.toLowerCase()
    const page_ = { default_page_size: 100, max_page_size: 200 } as const
    if (prefix === undefined) return route.fulfill({ json: { items: [backends.at(-1)!], next_after_id: null, ...page_ } satisfies components['schemas']['StorageBackendOptionPage'] })
    const matching = backends.filter(item => item.name.startsWith(prefix))
    const cursor = query.get('after_id')
    if (cursor && options.vanishCursor) return route.fulfill({ status: 409, json: { code: 'Conflict', message: 'The cursor row no longer exists' } })
    const from = cursor ? matching.findIndex(item => item.id === cursor) + 1 : 0
    const items = matching.slice(from, from + 100)
    return route.fulfill({ json: { items, next_after_id: from + 100 < matching.length ? items.at(-1)!.id : null, ...page_ } satisfies components['schemas']['StorageBackendOptionPage'] })
  })
  // The one detail read of a chosen backend that is no longer on the shown page (FR-121).
  await page.route(url => url.pathname.startsWith('/admin/ui/backend-options/'), route => {
    const found = backends.find(item => route.request().url().endsWith(`/${item.id}`))
    return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404, json: { code: 'NotFound', message: 'No backend' } })
  })
  const lists = () => requests.filter(request => request.path === '/admin/ui/backend-options')
  return { requests, lists, verify }
}

async function openDialog(page: Page) {
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  const opener = page.getByRole('button', { name: 'Create identity', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Create S3 identity' })
  return { dialog, opener, field: dialog.getByRole('combobox', { name: 'Search backends by name' }) }
}

test('T022 US6-1: typing searches after the idle time, Enter at once, a chosen match stays selected across pages, clearing shows the normal page', async ({ page }) => {
  const state = await fixture(page)
  const { dialog, field } = await openDialog(page)
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'zeta' })).toBeAttached()
  expect(state.lists().map(request => `${request.method} ${request.query.toString()}`)).toEqual(['GET limit=100'])

  await field.focus()
  await page.keyboard.type('archive-0')
  await expect(dialog.getByText('Backends whose name starts with "archive-0" are listed.')).toBeVisible()
  expect(state.lists().map(request => request.query.toString())).toEqual(['limit=100', 'limit=100&name_prefix=archive-0'])
  await expect(dialog.getByText(/ordered by name, ignoring upper and lower case, then by id/)).toBeVisible()

  await field.fill('ARCHIVE')
  await field.press('Enter')
  await expect(dialog.getByRole('listbox')).toBeVisible()
  await expect(dialog.getByText('More backends start with "ARCHIVE" than shown.')).toBeVisible()
  await field.press('ArrowDown')
  await field.press('ArrowDown')
  await field.press('Enter')
  await expect(dialog.getByLabel('Default backend')).toHaveValue(idFor(2))
  await expect(field).toBeFocused()
  await dialog.getByRole('button', { name: 'Next backend options page' }).click()
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'archive-101' })).toBeAttached()
  expect(state.lists().at(-1)!.query.toString()).toBe(`limit=100&after_id=${backends[99].id}&name_prefix=ARCHIVE`)
  await expect(dialog.getByLabel('Default backend')).toHaveValue(idFor(2))

  await dialog.getByRole('button', { name: 'Clear backend search' }).click()
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'zeta' })).toBeAttached()
  expect(state.requests.every(request => request.method === 'GET')).toBe(true)
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toMatchObject({ local: [], session: [], fits: true })
  expect(page.url()).not.toContain('ARCHIVE')
  state.verify()
})

test('T022 US6-1: an invalid term sends nothing, no match is said politely, a vanished cursor restarts at page 1 once', async ({ page }) => {
  const state = await fixture(page, { vanishCursor: true })
  const { dialog, field } = await openDialog(page)
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'zeta' })).toBeAttached()
  await field.fill('bad term')
  await field.press('Enter')
  await expect(dialog.getByText(/^Not searched\./)).toBeVisible()
  expect(state.lists()).toHaveLength(1)
  await field.fill('zzz')
  await field.press('Enter')
  await expect(dialog.getByText('No backend name starts with "zzz".')).toBeVisible()
  await field.fill('archive')
  await field.press('Enter')
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'archive-001' })).toBeAttached()
  await dialog.getByRole('button', { name: 'Next backend options page' }).click()
  await expect(dialog.getByText('The list changed while you were paging, so the search restarted at page 1.')).toBeVisible()
  await expect(dialog.getByLabel('Default backend').getByRole('option', { name: 'archive-001' })).toBeAttached()
  expect(state.lists().map(request => `${request.query.get('name_prefix')}|${request.query.get('after_id')}`)).toEqual(['null|null', 'zzz|null', 'archive|null', `archive|${backends[99].id}`, 'archive|null'])
  state.verify()
})

test('T022 FR-182/FR-180: no search request on window focus; closing the dialog returns focus to its opener and drops the term', async ({ page }) => {
  const state = await fixture(page)
  const { dialog, opener, field } = await openDialog(page)
  await field.fill('archive')
  await field.press('Enter')
  await expect(dialog.getByText('Backends whose name starts with "archive" are listed.')).toBeVisible()
  const sent = state.lists().length
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')) })
  await page.waitForTimeout(300)
  expect(state.lists()).toHaveLength(sent)
  await page.keyboard.press('Escape') // popup
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()
  await opener.click()
  await expect(page.getByRole('dialog', { name: 'Create S3 identity' }).getByRole('combobox', { name: 'Search backends by name' })).toHaveValue('')
  state.verify()
})
