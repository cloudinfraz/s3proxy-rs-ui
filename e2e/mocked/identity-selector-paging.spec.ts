import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { collections, mockControlApi, navigateTo } from './control-fixtures'

type Identity = components['schemas']['IdentityProjection']
const base = collections['/admin/ui/identities'].items[0] as Identity
const idOne = base.credential_id
const idTwo = '00000000-0000-4000-8000-000000000302'
const one: Identity = { ...base, s3_access_key: 'first-owner', enabled: true }
const two: Identity = { ...base, credential_id: idTwo, s3_access_key: 'second-owner', enabled: true }
const emptyPolicies = { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }

// Two identity pages; the cross-page detail response for the first identity is held until released.
async function pagedIdentities(page: Page) {
  const verify = await mockControlApi(page)
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/admin/ui/**', async route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType()) || request.method() !== 'GET') return route.fallback()
    const path = new URL(request.url()).pathname
    if (path === '/admin/ui/identity-pages') {
      const afterId = new URL(request.url()).searchParams.get('after_id')
      return route.fulfill({ json: afterId ? { items: [two], next_after_id: null, default_page_size: 100, max_page_size: 200 } : { items: [one], next_after_id: idOne, default_page_size: 100, max_page_size: 200 } })
    }
    if (path === `/admin/ui/identities/${idOne}`) { await gate; return route.fulfill({ json: one }) }
    if (path === `/admin/ui/identities/${idTwo}`) return route.fulfill({ json: two })
    if (path === '/admin/ui/policies' || path === '/admin/ui/role-policies') return route.fulfill({ json: emptyPolicies })
    if (path === `/admin/ui/identities/${idOne}/policies` || path === `/admin/ui/identities/${idTwo}/policies`) return route.fulfill({ json: { credential_id: path.split('/')[4], credential_revision: 1, items: [], next_after_id: null, impact_token: 'a'.repeat(64), default_page_size: 100, max_page_size: 200 } })
    return route.fallback()
  })
  return { release, verify }
}

async function pageAndAssertDuringDelay(page: Page, select: ReturnType<Page['getByLabel']>, release: () => void) {
  await select.selectOption(idOne)
  await page.getByRole('button', { name: 'Next identity options page', exact: true }).click()
  await expect(page.getByText('Identity option page 2', { exact: true })).toBeVisible()
  // The first identity's detail response is still held: value and label must already be explicit.
  await expect(select).toHaveValue(idOne)
  await expect(select.locator('option:checked')).toHaveText('first-owner')
  // Supersede the pending detail with a newer selection, then release the stale response.
  await select.selectOption(idTwo)
  release()
  await expect(select).toHaveValue(idTwo)
  await expect(select.locator('option:checked')).toHaveText('second-owner')
}

test('UI018-03 identity attachments keep the selected identity during a delayed or superseded cross-page detail', async ({ page }) => {
  const { release, verify } = await pagedIdentities(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const select = page.getByRole('region', { name: 'Identity attachments' }).getByRole('combobox').first()
  await pageAndAssertDuringDelay(page, select, release)
  verify()
})

test('UI018-04 policy diagnostics keep the selected identity during a delayed or superseded cross-page detail', async ({ page }) => {
  const { release, verify } = await pagedIdentities(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Diagnostics' }).click()
  const select = page.getByRole('region', { name: 'Identity policy simulator' }).getByRole('combobox')
  await pageAndAssertDuringDelay(page, select, release)
  verify()
})

test('UI018-05 role creation keeps the resource owner during a delayed or superseded cross-page detail', async ({ page }) => {
  const { release, verify } = await pagedIdentities(page)
  await page.goto('/admin/ui/iam-roles')
  await page.getByRole('button', { name: 'Create role', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await pageAndAssertDuringDelay(page, dialog.getByLabel('Resource owner'), release)
  verify()
})

test('UI018-06 trust principals selected on one identity page survive paging and further selection', async ({ page }) => {
  const { release, verify } = await pagedIdentities(page)
  release()
  await page.goto('/admin/ui/iam-roles')
  await page.getByRole('button', { name: 'Create role', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Account ID').fill('123456789012')
  const principals = dialog.getByLabel('Statement 1 principals')
  const arn = (id: string) => `arn:aws:iam::123456789012:user/s3proxy/${id}`
  await principals.selectOption(arn(idOne))
  await dialog.getByRole('button', { name: 'Next identity options page', exact: true }).click()
  await expect(page.getByText('Identity option page 2', { exact: true })).toBeVisible()
  await expect(principals).toHaveValues([arn(idOne)])
  await principals.selectOption([arn(idOne), arn(idTwo)])
  await expect(principals).toHaveValues([arn(idOne), arn(idTwo)])
  verify()
})

// T016 (#243, 009 US5-5): typeahead in the identity pickers; real request serialization, no page walking, the choice survives ordinary paging.
async function identityTypeahead(page: Page, options: { reject?: boolean } = {}) {
  const { release, verify } = await pagedIdentities(page)
  release()
  const log: string[] = []
  page.on('request', request => { const url = new URL(request.url()); if (url.pathname === '/admin/ui/identity-pages' || url.pathname.startsWith('/admin/ui/identities/')) log.push(`${url.pathname}${url.search}`) })
  await page.route(url => url.pathname === '/admin/ui/identity-pages' && url.searchParams.has('s3_access_key_prefix'), route => {
    if (options.reject) return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    const prefix = new URL(route.request().url()).searchParams.get('s3_access_key_prefix')!.toLowerCase()
    return route.fulfill({ json: { items: [one, two].filter(item => item.s3_access_key.startsWith(prefix)), next_after_id: null, default_page_size: 100, max_page_size: 200 } })
  })
  return { log, verify }
}

test('T016 US5-5: identity attachments typeahead sends one prefixed request, keeps the keyboard choice through ordinary paging with no detail read', async ({ page }) => {
  const { log, verify } = await identityTypeahead(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await expect(region.getByText('Identity option page 1')).toBeVisible()
  const field = region.getByRole('combobox', { name: 'Search identities by prefix' })
  await field.focus()
  const before = log.length
  await page.keyboard.type('second')
  await expect(region.getByRole('listbox', { name: 'Search identities by prefix' }).getByRole('option', { name: 'second-owner' })).toBeVisible()
  expect(log.slice(before)).toEqual(['/admin/ui/identity-pages?limit=100&s3_access_key_prefix=second'])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const select = region.locator('.policy-selector select')
  await expect(select).toHaveValue(idTwo)
  await expect(field).toBeFocused()
  await expect(region.locator('.search-combobox-status').first()).toHaveText('Identity "second-owner" selected.')
  await region.getByRole('button', { name: 'Next identity options page', exact: true }).click()
  await expect(region.getByText('Identity option page 2')).toBeVisible()
  await expect(select).toHaveValue(idTwo)
  await expect(select.locator('option:checked')).toHaveText('second-owner')
  expect(log.filter(entry => /^\/admin\/ui\/identities\/[^/?]+$/.test(entry))).toEqual([])
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), url: location.href }))).toMatchObject({ local: [], session: [] })
  expect(page.url()).not.toContain('second')
  verify()
})

test('T016 US5-7: a 400 is shown for the search, nothing is offered and Escape clears it', async ({ page }) => {
  const { verify } = await identityTypeahead(page, { reject: true })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  const field = region.getByRole('combobox', { name: 'Search identities by prefix' })
  await field.fill('first')
  await expect(region.locator('.search-combobox-status').first()).toContainText('Search failed.')
  await expect(region.getByRole('listbox', { name: 'Search identities by prefix' })).toHaveCount(0)
  await field.press('Escape')
  await expect(region.locator('.search-combobox-status').first()).toHaveText('')
  await expect(field).toHaveValue('')
  verify()
})

test('T016: in the real role dialog Escape closes the list first, clears the field second and only then the dialog; the owner choice survives paging', async ({ page }) => {
  const { verify } = await identityTypeahead(page)
  await page.goto('/admin/ui/iam-roles')
  await page.getByRole('button', { name: 'Create role', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const field = dialog.getByRole('combobox', { name: 'Search identities by prefix (role owner)' })
  await field.focus()
  await page.keyboard.type('first')
  await expect(dialog.getByRole('listbox', { name: 'Search identities by prefix (role owner)' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('listbox', { name: 'Search identities by prefix (role owner)' })).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(field).toHaveValue('first')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('Resource owner')).toHaveValue(idOne)
  await dialog.getByRole('button', { name: 'Next identity options page', exact: true }).click()
  await expect(dialog.getByLabel('Resource owner')).toHaveValue(idOne)
  await field.fill('zzz')
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('')
  await expect(dialog).toBeVisible()
  // The owner is chosen, so the dialog is dirty: the third Escape asks before discarding, it never drops the choice silently.
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('button', { name: /discard/i }).first()).toBeVisible()
  verify()
})
