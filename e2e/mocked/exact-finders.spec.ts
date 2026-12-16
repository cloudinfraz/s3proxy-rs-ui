import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo } from './control-fixtures'

// 009 PR 2 (T004, T006): exact finders for identities, the backend picker and direct bucket policies.
// Synthetic data only. The wanted items are never part of any list the page requests.
const timestamp = '2026-12-16T00:00:00Z'
const wantedKey = 'AKIASMOKE1216'
const wantedId = '00000000-0000-4000-8000-000000000217'
const wantedBackend = 'archive-eu-west'
const wantedBackendId = '00000000-0000-4000-8000-000000000317'
const wantedBucket = 'smoke-direct-bucket'

/** Logs every control request of the finder surfaces, in order. */
function logRequests(page: Page) {
  const log: string[] = []
  page.on('request', request => {
    if (!['fetch', 'xhr'].includes(request.resourceType())) return
    const url = new URL(request.url())
    if (/^\/admin\/(credentials\/|ui\/backends\/|ui\/backend-options|ui\/bucket-policies|ui\/identity-pages|ui\/identities\/)/.test(url.pathname)) log.push(`${request.method()} ${url.pathname}${url.search}`)
  })
  return log
}

async function expectMemoryOnly(page: Page, secret: string) {
  expect(page.url()).not.toContain(secret)
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toEqual({ local: [], session: [], fits: true })
}

test('US1-1: S3 identities opens the details of an identity that is not on the list, by exact access key, from the keyboard', async ({ page }) => {
  const verify = await mockControlApi(page)
  const log = logRequests(page)
  const projection = { credential_id: wantedId, s3_access_key: wantedKey, azure_account: 'wantedaccount', access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 } satisfies components['schemas']['IdentityProjection']
  await page.route(`**/admin/credentials/${wantedKey}`, route => route.fulfill({ json: { access_mode: 'virtual', azure_account: 'wantedaccount', credential_id: wantedId, credential_scope: null, default_backend_id: null, s3_access_key: wantedKey, use_managed_identity: true, versioning_enabled: false } satisfies components['schemas']['CredentialDetail'] }))
  await page.route(`**/admin/ui/identities/${wantedId}`, route => route.fulfill({ json: projection }))
  await page.route('**/admin/credentials/AKIAMISSING', route => route.fulfill({ status: 404, json: { code: 'NotFound', message: 'No credential' } }))
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  const finder = page.getByLabel('Find identity by exact access key')
  await expect(page.getByText('fixture-access').first()).toBeVisible()
  await finder.fill('AKIAMISSING')
  await finder.press('Enter')
  await expect(page.getByText('No identity has the access key "AKIAMISSING". The match is exact.')).toBeVisible()
  await expect(finder).toBeFocused()
  const before = log.length
  await finder.fill(wantedKey)
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Identity details' })
  await expect(dialog).toContainText(wantedKey)
  await expect(dialog).toContainText(wantedId)
  expect(log.slice(before)).toEqual([`GET /admin/credentials/${wantedKey}`, `GET /admin/ui/identities/${wantedId}`])
  expect(log.filter(entry => entry.includes('identity-pages'))).not.toContain('GET /admin/ui/identity-pages?limit=100&after_id=x')
  await expectMemoryOnly(page, wantedKey)
  verify()
})

test('US1-2: the default-backend picker of the create identity dialog selects a backend found by exact name', async ({ page }) => {
  const verify = await mockControlApi(page)
  const log = logRequests(page)
  const option = { id: wantedBackendId, name: wantedBackend, azure_account: 'wantedaccount', auth_mode: 'managed_identity', enabled: true } satisfies components['schemas']['StorageBackendOption']
  await page.route(`**/admin/ui/backends/${wantedBackend}`, route => route.fulfill({ json: { ...option, credential_default_count: 0, has_secret_ref: false, impact_token: 'a'.repeat(32), managed_identity_client_id: null, region_label: null, user_delegation_sas_enabled: false, virtual_bucket_count: 0 } satisfies components['schemas']['StorageBackendProjection'] }))
  await page.route(`**/admin/ui/backend-options/${wantedBackendId}`, route => route.fulfill({ json: option }))
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create S3 identity' })
  const finder = dialog.getByLabel('Find backend by exact name')
  const before = log.length
  await finder.fill(wantedBackend)
  await finder.press('Enter')
  await expect(dialog.getByText(`Backend "${wantedBackend}" found and selected.`)).toBeVisible()
  await expect(dialog.getByLabel('Default backend')).toHaveValue(wantedBackendId)
  await expect(dialog.getByRole('dialog')).toHaveCount(0)
  expect(log.slice(before)).toEqual([`GET /admin/ui/backends/${wantedBackend}`, `GET /admin/ui/backend-options/${wantedBackendId}`])
  await expectMemoryOnly(page, wantedBackend)
  verify()
})

test('US1-1: Bucket policies finds a direct policy by exact bucket name; the finder is hidden in the Virtual scope', async ({ page }) => {
  const verify = await mockControlApi(page)
  const log = logRequests(page)
  const scope = { kind: 'direct', bucket: wantedBucket } as const
  await page.route('**/admin/ui/policies', route => route.fulfill({ json: { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] }))
  await page.route(url => url.pathname === '/admin/ui/bucket-policies', route => route.fulfill({ json: { items: [], next_after_key: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminBucketPolicyPage'] }))
  await page.route(`**/admin/ui/bucket-policies/direct/${wantedBucket}`, route => route.fulfill({ json: { policy: { scope, revision: 3, updated_at: timestamp, review_token: 'd'.repeat(64) }, document: { Version: '2012-10-17', Statement: [] } } satisfies components['schemas']['AdminBucketPolicyDetail'] }))
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Bucket policies' }).click()
  const finder = page.getByLabel('Find by exact bucket name')
  await expect(finder).toBeVisible()
  const before = log.length
  await finder.fill(wantedBucket)
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })
  await expect(dialog).toContainText('3')
  expect(log.slice(before)).toEqual([`GET /admin/ui/bucket-policies/direct/${wantedBucket}`])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Virtual scoped' }).click()
  await expect(finder).toHaveCount(0)
  await expectMemoryOnly(page, wantedBucket)
  verify()
})
