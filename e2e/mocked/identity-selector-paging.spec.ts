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
