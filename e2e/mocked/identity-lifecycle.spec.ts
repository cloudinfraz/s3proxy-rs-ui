import { expect, test } from '@playwright/test'
import { collections, mockControlApi, navigateTo } from './control-fixtures'
import type { components } from '../../src/api/schema'

/** Synthetic deletion review (counts only). */
const reviewFor = (credentialId: string, overrides: Partial<components['schemas']['AdminIdentityDeletionReview']> = {}): components['schemas']['AdminIdentityDeletionReview'] => ({
  credential_id: credentialId, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0,
  active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true, evaluated_at: '2026-12-14T10:00:00Z', impact_token: 'd'.repeat(64), ...overrides,
})

test('S3 identities use bounded cursor pagination', async ({ page }) => {
  const verify = await mockControlApi(page)
  const cursor = collections['/admin/ui/identities'].items[0].credential_id
  const second = { ...collections['/admin/ui/identities'].items[0], credential_id: '00000000-0000-4000-8000-000000000002', s3_access_key: 'second-access' }
  const requests: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => {
    const url = new URL(route.request().url())
    requests.push(url.search)
    return route.fulfill({ json: {
      items: url.searchParams.get('after_id') ? [second] : collections['/admin/ui/identities'].items,
      next_after_id: url.searchParams.get('after_id') ? null : cursor,
      default_page_size: 100,
      max_page_size: 200,
    } satisfies components['schemas']['IdentityProjectionPage'] })
  })

  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('fixture-access', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Previous identity page' })).toBeDisabled()
  await page.getByRole('button', { name: 'Next identity page' }).click()
  await expect(page.getByText('second-access', { exact: true })).toBeVisible()
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Previous identity page' }).click()
  await expect(page.getByText('fixture-access', { exact: true })).toBeVisible()

  expect(requests).toEqual([
    '?limit=100',
    `?limit=100&after_id=${cursor}`,
  ])
  verify()
})

test('readiness cleanup deletes selected obsolete identities with existing operations', async ({ page }) => {
  const verify = await mockControlApi(page)
  const obsolete = {
    ...collections['/admin/ui/identities'].items[0],
    credential_id: '00000000-0000-4000-8000-000000000009',
    s3_access_key: 'obsolete-access',
    access_mode: 'virtual' as const,
    virtual_bucket_count: 0,
    policy_attachment_count: 0,
  }
  const deletions: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
    items: [obsolete], next_after_id: null, default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  const token = 'c'.repeat(64)
  const reads: string[] = []
  await page.route(`**/admin/ui/identities/${obsolete.credential_id}/deletion-review`, route => {
    reads.push(route.request().method()) // one review per selected identity, read when the confirmation opens (US5)
    return route.fulfill({ json: reviewFor(obsolete.credential_id, { impact_token: token }) })
  })
  const bodies: unknown[] = []
  await page.route(`**/admin/ui/identities/${obsolete.credential_id}`, route => {
    deletions.push(route.request().method())
    bodies.push(route.request().postDataJSON())
    return route.fulfill({ status: 204 })
  })

  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await expect(page.getByRole('checkbox', { name: 'Select obsolete-access for cleanup' })).toBeChecked()
  await page.getByRole('button', { name: 'Delete selected (1)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  await expect(dialog).toContainText('0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles')
  await dialog.getByRole('button', { name: 'Delete 1 identities' }).click()

  await expect(page.getByRole('status')).toContainText('1 deleted, 0 failed, 0 need verification')
  expect(reads).toEqual(['GET'])
  expect(deletions).toEqual(['DELETE'])
  expect(bodies).toEqual([{ expected_impact_token: token }])
  verify()
})

test('identity cleanup reviews then deletes only the selected access keys, and reports one the backend refuses as changed since review', async ({ page }) => {
  const verify = await mockControlApi(page)
  const base = collections['/admin/ui/identities'].items[0]
  const row = (n: number, mappings: number) => ({
    ...base, credential_id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
    s3_access_key: `cleanup-${n}`, access_mode: 'virtual' as const, virtual_bucket_count: mappings, policy_attachment_count: 0,
  })
  const items = [row(1, 0), row(2, 0), row(3, 2), row(4, 0)]
  const changed = new Set<string>() // identities whose token the backend refuses (changed after the confirmation was shown)
  const log: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
    items, next_after_id: null, default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  const keyOf = (url: string, tail: string) => items.find(item => new URL(url).pathname === `/admin/ui/identities/${item.credential_id}${tail}`)?.s3_access_key
  await page.route('**/admin/ui/identities/*/deletion-review', route => {
    const key = keyOf(route.request().url(), '/deletion-review')
    log.push(`GET ${key}`)
    const found = items.find(item => item.s3_access_key === key)
    return found ? route.fulfill({ json: reviewFor(found.credential_id, { virtual_bucket_count: found.virtual_bucket_count }) }) : route.fulfill({ status: 404 })
  })
  await page.route('**/admin/ui/identities/*', route => {
    const key = keyOf(route.request().url(), '')
    log.push(`${route.request().method()} ${key}`)
    return route.fulfill({ status: changed.has(key ?? '') ? 409 : 204 })
  })

  await page.goto('/admin/ui/credentials')
  await expect(page.getByRole('checkbox', { name: 'Select cleanup-3 for cleanup' })).toHaveCount(0) // has mappings
  await page.getByRole('checkbox', { name: 'Select cleanup-4 for cleanup' }).check()
  await page.getByRole('checkbox', { name: 'Select cleanup-1 for cleanup' }).check()
  await page.getByRole('button', { name: 'Delete selected (2)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  await expect(dialog.getByRole('button', { name: 'Delete 2 identities' })).toBeEnabled() // after both reviews settled
  changed.add('cleanup-4')
  await dialog.getByRole('button', { name: 'Delete 2 identities' }).click()

  await expect(page.getByRole('status')).toContainText('1 deleted, 1 failed, 0 need verification')
  await expect(page.getByRole('status')).toContainText('cleanup-4: changed since review, not deleted')
  // The full request log: one review per selected identity (in any order), then one reviewed delete each, in SELECTION order (009 US4-5; was list order).
  // Nothing is read or sent for unselected identities, and there is no second read.
  expect(log.filter(entry => entry.startsWith('GET ')).sort()).toEqual(['GET cleanup-1', 'GET cleanup-4'])
  expect(log.filter(entry => entry.startsWith('DELETE '))).toEqual(['DELETE cleanup-4', 'DELETE cleanup-1'])
  expect(log.slice(0, 2).every(entry => entry.startsWith('GET '))).toBe(true)
  verify()
})

test('UI070-02 replacement reviews safe settings, validates and retries without changing the original', async ({ page }) => {
  const verify = await mockControlApi(page)
  const bodies: components['schemas']['CreateCredentialRequest'][] = []
  await page.route('**/admin/credentials', route => {
    bodies.push(route.request().postDataJSON())
    if (bodies.length === 1) return route.fulfill({ status: 503 })
    return route.fulfill({ status: 201, json: {
      credential_id: '00000000-0000-4000-8000-000000000002', s3_access_key: 'replacement-access',
      s3_secret_key: 'synthetic-replacement-secret', s3_endpoint: 'https://synthetic.invalid',
      azure_account: 'replacementaccount', access_mode: 'virtual', use_managed_identity: true,
      default_backend_id: null,
    } satisfies components['schemas']['CredentialCreatedResponse'] })
  })
  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Replace fixture-access', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create replacement', exact: true })
  await expect(dialog.getByLabel('Azure account')).toHaveValue('fixtureaccount')
  await expect(dialog.getByLabel('Mode', { exact: true })).toHaveValue('direct')
  expect(bodies).toHaveLength(0)
  await dialog.getByLabel('Azure account').fill('INVALID')
  await dialog.getByRole('button', { name: 'Create replacement', exact: true }).click()
  expect(bodies).toHaveLength(0)
  await dialog.getByLabel('Azure account').fill('replacementaccount')
  await dialog.getByLabel('Mode', { exact: true }).selectOption('virtual')
  await dialog.getByLabel('Versioning enabled', { exact: true }).check()
  await dialog.getByRole('button', { name: 'Create replacement', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('HTTP 503')
  await expect(dialog.getByLabel('Azure account')).toHaveValue('replacementaccount')
  await expect(dialog.getByLabel('Mode', { exact: true })).toHaveValue('virtual')
  await dialog.getByRole('button', { name: 'Create replacement', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('synthetic-replacement-secret')
  await page.getByRole('button', { name: 'I have stored this securely' }).click()
  await expect(page.getByRole('button', { name: 'Edit fixture-access', exact: true })).toBeVisible()
  const expected = { s3_access_key: '', s3_secret_key: '', azure_account: 'replacementaccount',
    access_mode: 'virtual', use_managed_identity: true, versioning_enabled: true, default_backend_id: null }
  expect(bodies).toEqual([expected, expected])
  expect(await page.content()).not.toContain('synthetic-replacement-secret')
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  verify()
})

for (const mode of ['direct', 'virtual'] as const) {
  test(`UI070-02 ${mode} identity details hide stale metadata after failed refresh`, async ({ page }) => {
    const verify = await mockControlApi(page)
    let fail = false
    await page.route('**/admin/ui/identity-pages?*', route => route.fulfill(fail ? { status: 503 } : { json: {
      items: [{ ...collections['/admin/ui/identities'].items[0], access_mode: mode, policy_attachment_count: 0 }],
      next_after_id: null, default_page_size: 100, max_page_size: 200,
    } satisfies components['schemas']['IdentityProjectionPage'] }))
    await page.goto('/admin/ui/credentials')
    await page.getByRole('button', { name: 'View fixture-access', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Identity details', exact: true })
    await expect(dialog.getByText(mode, { exact: true })).toBeVisible()
    await expect(dialog.getByText('00000000-0000-4000-8000-000000000001', { exact: true })).toBeVisible()
    await expect(dialog.getByText('0', { exact: true })).toBeVisible()
    fail = true
    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(dialog.getByRole('status')).toHaveText('Identity metadata unavailable.')
    await expect(dialog.getByText('fixtureaccount', { exact: true })).toHaveCount(0)
    fail = false
    await dialog.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(dialog.getByText('fixtureaccount', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click()
    verify()
  })
}

for (const backendState of ['disabled', 'missing'] as const) {
  test(`UI070-02 edits preserve ${backendState} backend metadata across failures`, async ({ page }) => {
    const verify = await mockControlApi(page)
    const backendId = '00000000-0000-4000-8000-000000000001'
    await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
      items: [{ ...collections['/admin/ui/identities'].items[0], default_backend_id: backendId, enabled: true }],
      next_after_id: null, default_page_size: 100, max_page_size: 200,
    } satisfies components['schemas']['IdentityProjectionPage'] }))
    await page.route('**/admin/ui/backend-options?*', route => route.fulfill({ json: {
      items: backendState === 'missing' ? [] : [{ ...collections['/admin/ui/backend-options'].items[0], enabled: false }],
      next_after_id: null, default_page_size: 100, max_page_size: 200,
    } satisfies components['schemas']['StorageBackendOptionPage'] }))
    await page.route(`**/admin/ui/backend-options/${backendId}`, route => route.fulfill(backendState === 'missing'
      ? { status: 404, body: 'Unavailable' }
      : { json: { ...collections['/admin/ui/backend-options'].items[0], enabled: false } satisfies components['schemas']['StorageBackendOption'] }))
    const updates: unknown[] = []
    let status = 400
    await page.route('**/admin/credentials/fixture-access', route => {
      expect(route.request().method()).toBe('PUT')
      updates.push(route.request().postDataJSON())
      if (status !== 200) return route.fulfill({ status })
      return route.fulfill({ json: {
        credential_id: '00000000-0000-4000-8000-000000000001',
        s3_access_key: 'fixture-access',
        azure_account: 'fixtureaccount',
        access_mode: 'direct',
        use_managed_identity: true,
        versioning_enabled: true,
        default_backend_id: backendId,
        credential_scope: null,
      } satisfies components['schemas']['CredentialDetail'] })
    })
    await page.goto('/admin/ui/credentials')
    await page.getByRole('button', { name: 'Edit fixture-access', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit identity', exact: true })
    await expect(dialog.getByLabel('Default backend')).toHaveValue(backendId)
    await expect(dialog.getByLabel('Enabled', { exact: true })).toBeChecked()
    await dialog.getByLabel('Versioning enabled', { exact: true }).check()
    for (const failure of [400, 403, 404, 409, 503]) {
      status = failure
      await dialog.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(dialog.getByRole('alert')).toContainText(`HTTP ${failure}`)
      await expect(dialog.getByLabel('Versioning enabled', { exact: true })).toBeChecked()
      await expect(dialog.getByLabel('Default backend')).toHaveValue(backendId)
    }
    status = 200
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(updates).toEqual(Array.from({ length: 6 }, () => ({ enabled: true, versioning_enabled: true })))
    await page.getByRole('button', { name: 'Replace fixture-access', exact: true }).click()
    const replacement = page.getByRole('dialog', { name: 'Create replacement', exact: true })
    await expect(replacement.getByLabel('Default backend')).toHaveValue(backendId)
    await replacement.getByRole('button', { name: 'Create replacement', exact: true }).click()
    await expect(replacement.getByRole('alert')).toContainText('Select an enabled backend')
    await replacement.getByRole('button', { name: 'Cancel', exact: true }).click()
    verify()
  })
}

test('UI070-02 failed deletion retains the identity and allows an explicit retry', async ({ page }) => {
  const verify = await mockControlApi(page)
  let deleted = false
  let attempts = 0
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: deleted
    ? { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['IdentityProjectionPage']
    : collections['/admin/ui/identity-pages'] }))
  await page.route('**/admin/credentials/fixture-access', route => {
    expect(route.request().method()).toBe('DELETE')
    attempts += 1
    deleted = attempts > 1
    return route.fulfill({ status: deleted ? 204 : 503 })
  })
  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete identity', exact: true })
  await expect(dialog).toContainText('Azure containers and blobs are retained.')
  await dialog.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('HTTP 503')
  await expect(page.getByRole('button', { name: 'Edit fixture-access', exact: true, includeHidden: true })).toBeAttached()
  expect(attempts).toBe(1)
  await dialog.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Edit fixture-access', exact: true })).toHaveCount(0)
  expect(attempts).toBe(2)
  verify()
})

test('UI070-02b backend 409 on single delete shows the fixed in-use message and does not retry', async ({ page }) => {
  const verify = await mockControlApi(page)
  let attempts = 0
  await page.route('**/admin/credentials/fixture-access', route => {
    expect(route.request().method()).toBe('DELETE')
    attempts += 1
    return route.fulfill({ status: 409, json: { error: 'identity fixture-access is used by role synthetic-role-name' } })
  })
  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete identity', exact: true })
  await dialog.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('This identity is still in use and cannot be deleted.')
  await expect(dialog).not.toContainText('synthetic-role-name')
  await expect(page.getByRole('button', { name: 'Edit fixture-access', exact: true, includeHidden: true })).toBeAttached()
  expect(attempts).toBe(1)
  verify()
})

test('UI070-03 logout rejects a late replacement secret response', async ({ page }) => {
  const verify = await mockControlApi(page)
  let release: () => void = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/admin/session', route => route.request().method() === 'DELETE'
    ? route.fulfill({ status: 204 })
    : route.fulfill({ json: { authenticated: true, csrf_token: 'synthetic-csrf', expires_at: '2099-01-01T00:00:00Z' } satisfies components['schemas']['SessionResponse'] }))
  await page.route('**/admin/credentials', async route => {
    await held
    return route.fulfill({ status: 201, json: { credential_id: '00000000-0000-4000-8000-000000000002',
      s3_access_key: 'late-access', s3_secret_key: 'synthetic-logout-replacement-secret', s3_endpoint: 'https://synthetic.invalid',
      azure_account: 'fixtureaccount', access_mode: 'direct', use_managed_identity: true, default_backend_id: null,
    } satisfies components['schemas']['CredentialCreatedResponse'] })
  })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  await page.getByRole('button', { name: 'Replace fixture-access', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Create replacement', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Creating...', exact: true })).toBeDisabled()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  const menu = page.getByRole('button', { name: 'Open navigation' })
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  const response = page.waitForResponse(reply => reply.url().endsWith('/admin/credentials'))
  release()
  await response
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.content()).not.toContain('synthetic-logout-replacement-secret')
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  verify()
})

test('UI070-01 creates and rotates identities without widening update payloads', async ({ page }) => {
  const verify = await mockControlApi(page)
  const requests: Array<{ path: string; body: unknown }> = []
  await page.route('**/admin/credentials', async route => {
    requests.push({ path: '/admin/credentials', body: route.request().postDataJSON() })
    return route.fulfill({ status: 201, json: { credential_id: '00000000-0000-4000-8000-000000000002', s3_access_key: 'created-access', s3_secret_key: 'synthetic-created-secret', s3_endpoint: 'https://synthetic.invalid', azure_account: 'createdaccount', access_mode: 'direct', use_managed_identity: true, default_backend_id: '00000000-0000-4000-8000-000000000001' } satisfies components['schemas']['CredentialCreatedResponse'] })
  })
  await page.route('**/admin/credentials/00000000-0000-4000-8000-000000000001/rotate-secret', route => {
    requests.push({ path: '/rotate-secret', body: route.request().postData() })
    return route.fulfill({ json: { credential_id: '00000000-0000-4000-8000-000000000001', s3_access_key: 'fixture-access', s3_secret_key: 'synthetic-rotated-secret' } satisfies components['schemas']['RotateCredentialSecretResponse'] })
  })

  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('1 routes / 1 policies')).toBeVisible()
  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  await page.getByLabel('Azure account').fill('createdaccount')
  await page.getByLabel('Default backend').selectOption('00000000-0000-4000-8000-000000000001')
  await page.getByRole('button', { name: 'Create identity', exact: true }).last().click()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toContainText('synthetic-created-secret')
  await page.getByRole('button', { name: 'I have stored this securely', exact: true }).click()
  await expect(page.getByText('synthetic-created-secret')).toHaveCount(0)

  await page.getByRole('button', { name: 'Rotate fixture-access' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate fixture-access', exact: true }).click()
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toContainText('synthetic-rotated-secret')
  await page.getByRole('button', { name: 'I have stored this securely', exact: true }).click()
  expect(requests[0].body).toEqual({ s3_access_key: '', s3_secret_key: '', azure_account: 'createdaccount', use_managed_identity: true, access_mode: 'direct', versioning_enabled: false, default_backend_id: '00000000-0000-4000-8000-000000000001' })
  expect(requests[1]).toEqual({ path: '/rotate-secret', body: null })
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  verify()
})

test('UI070-01 recovers a lost rotation response by explicitly rotating again', async ({ page }) => {
  const verify = await mockControlApi(page)
  const requestBodies: Array<string | null> = []
  await page.route('**/admin/credentials/00000000-0000-4000-8000-000000000001/rotate-secret', route => {
    requestBodies.push(route.request().postData())
    if (requestBodies.length === 1) return route.abort('connectionfailed')
    return route.fulfill({ json: {
      credential_id: '00000000-0000-4000-8000-000000000001',
      s3_access_key: 'fixture-access',
      s3_secret_key: 'synthetic-recovery-secret',
    } satisfies components['schemas']['RotateCredentialSecretResponse'] })
  })

  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Rotate fixture-access' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Rotate secret' })
  await dialog.getByRole('button', { name: 'Rotate fixture-access', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('may have completed')
  await dialog.getByRole('button', { name: 'Rotate again fixture-access', exact: true }).click()

  await expect(page.getByRole('dialog', { name: 'One-time S3 credentials' })).toContainText('synthetic-recovery-secret')
  expect(requestBodies).toEqual([null, null])
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  verify()
})

test('UI070-03 delayed rotation cannot restore a dismissed secret', async ({ page }) => {
  const verify = await mockControlApi(page)
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/admin/credentials/00000000-0000-4000-8000-000000000001/rotate-secret', async route => {
    await gate
    return route.fulfill({ json: { credential_id: '00000000-0000-4000-8000-000000000001', s3_access_key: 'fixture-access', s3_secret_key: 'synthetic-late-identity-secret' } satisfies components['schemas']['RotateCredentialSecretResponse'] })
  })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  await page.getByRole('button', { name: 'Rotate fixture-access' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate fixture-access', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Applying...', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  const response = page.waitForResponse(reply => reply.url().endsWith('/rotate-secret'))
  release()
  await response
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toHaveCount(0)
  await expect(page.getByText('synthetic-late-identity-secret')).toHaveCount(0)
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
  verify()
})
for (const boundary of ['history navigation', 'session end'] as const) {
  test(`UI070-04 a displayed one-time secret is removed on ${boundary}`, async ({ page }) => {
    const verify = await mockControlApi(page)
    const secret = 'synthetic-displayed-boundary-secret'
    let sessionEnded = false
    await page.route('**/admin/session', route => {
      if (route.request().method() !== 'GET') return route.fulfill({ status: 204 })
      if (sessionEnded) return route.fulfill({ status: 403 })
      return route.fulfill({ json: { authenticated: true, csrf_token: 'synthetic-csrf', expires_at: boundary === 'session end' ? new Date(Date.now() + 3_000).toISOString() : '2099-01-01T00:00:00Z' } satisfies components['schemas']['SessionResponse'] })
    })
    await page.route('**/admin/credentials/00000000-0000-4000-8000-000000000001/rotate-secret', route => route.fulfill({ json: { credential_id: '00000000-0000-4000-8000-000000000001', s3_access_key: 'fixture-access', s3_secret_key: secret } satisfies components['schemas']['RotateCredentialSecretResponse'] }))
    await page.goto('/admin/ui/')
    await navigateTo(page, 'S3 identities')
    await page.getByRole('button', { name: 'Rotate fixture-access' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate fixture-access', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(secret)

    if (boundary === 'history navigation') {
      await page.goBack()
      await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
    } else {
      sessionEnded = true
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 })
    }
    await expect(page.getByText(secret)).toHaveCount(0)
    expect(await page.content()).not.toContain(secret)
    expect(page.url()).not.toContain(secret)
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0])
    if (boundary === 'history navigation') await navigateTo(page, 'S3 identities')
    await expect(page.getByText(secret)).toHaveCount(0)
    verify()
  })
}

test('MNC-I8: when every review is unavailable the dialog offers a report with no delete, keeps the selection and moves focus off the closed dialog to the results or the trigger', async ({ page }) => {
  const verify = await mockControlApi(page)
  const base = collections['/admin/ui/identities'].items[0]
  const items = [1, 2].map(n => ({ ...base, credential_id: `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`, s3_access_key: `unavailable-${n}`, access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 }))
  const requests: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
    items, next_after_id: null, default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  await page.route('**/admin/ui/identities/*/deletion-review', route => route.fulfill({ status: 503 }))
  await page.route('**/admin/ui/identities/*', route => { requests.push(route.request().method()); return route.fulfill({ status: 204 }) })

  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await page.getByRole('button', { name: 'Delete selected (2)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  await expect(dialog).toContainText('unavailable-1: review unavailable; will not be deleted')
  await expect(dialog.getByRole('button', { name: /^Delete \d+ identities$/ })).toHaveCount(0) // nothing can be deleted
  await dialog.getByRole('button', { name: 'Report without deleting' }).click()

  const result = page.getByRole('status').filter({ hasText: 'deleted' })
  await expect(result).toContainText('0 deleted, 2 failed, 0 need verification')
  await expect(result).toContainText('unavailable-1: review unavailable, not deleted')
  await expect(result).toContainText('unavailable-2: review unavailable, not deleted')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Select unavailable-1 for cleanup' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Select unavailable-2 for cleanup' })).toBeChecked()
  await expect(page.getByRole('button', { name: 'Delete selected (2)' })).toBeEnabled()
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('role') === 'status' || (document.activeElement?.textContent ?? '').startsWith('Delete selected'))).toBe(true)
  expect(requests).toEqual([])
  verify()
})

test('009 US4: identity selection survives paging; reviews are read only when the confirmation opens, then reviewed deletes in selection order', async ({ page }) => {
  const verify = await mockControlApi(page)
  const base = collections['/admin/ui/identities'].items[0]
  const row = (n: number) => ({ ...base, credential_id: `00000000-0000-4000-8000-0000000004${String(n).padStart(2, '0')}`, s3_access_key: `paged-${n}`, access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 })
  const first = [row(1), row(2), row(3)]
  const second = [row(11), row(12)]
  const cursor = '00000000-0000-4000-8000-000000000778'
  const all = [...first, ...second]
  const log: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => {
    const rows = new URL(route.request().url()).searchParams.get('after_id') === cursor ? second : first
    return route.fulfill({ json: { items: rows, next_after_id: rows === first ? cursor : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['IdentityProjectionPage'] })
  })
  const keyOf = (url: string, tail: string) => all.find(item => new URL(url).pathname === `/admin/ui/identities/${item.credential_id}${tail}`)?.s3_access_key
  await page.route('**/admin/ui/identities/*/deletion-review', route => {
    const item = all.find(candidate => route.request().url().includes(candidate.credential_id))!
    log.push(`GET ${keyOf(route.request().url(), '/deletion-review')}`)
    return route.fulfill({ json: reviewFor(item.credential_id, { impact_token: item.credential_id.replaceAll('-', '') + '0'.repeat(32) }) })
  })
  await page.route(/\/admin\/ui\/identities\/[0-9a-f-]+$/, route => { log.push(`${route.request().method()} ${keyOf(route.request().url(), '')}`); return route.fulfill({ status: 204 }) })

  await page.goto('/admin/ui/credentials')
  await page.getByRole('checkbox', { name: 'Select paged-3 for cleanup' }).check()
  await page.getByRole('checkbox', { name: 'Select paged-1 for cleanup' }).check()
  await page.getByRole('button', { name: 'Next identity page' }).click()
  await expect(page.getByText('Page 2')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Select paged-12 for cleanup' }).check()
  const selected = page.getByRole('region', { name: 'Selected' })
  await expect(selected.getByText('3 selected, limit 20 per run')).toBeVisible()
  await expect(selected.getByRole('listitem')).toHaveText([/^paged-3.*not on this page/, /^paged-1.*not on this page/, /^paged-12/])
  // WCAG 2.5.8 and 2.4.11 on the new controls: target at least 24x24 CSS px and not covered when focused.
  for (const control of await selected.getByRole('button').all()) {
    await control.scrollIntoViewIfNeeded()
    await control.focus()
    const result = await control.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return { big: rect.width >= 24 && rect.height >= 24, top: hit === element || element.contains(hit) }
    })
    expect(result).toEqual({ big: true, top: true })
  }
  expect(log).toEqual([]) // nothing is read before the confirmation opens
  await page.getByRole('button', { name: 'Delete selected (3)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  await dialog.getByRole('button', { name: 'Delete 3 identities' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toContainText('3 deleted, 0 failed, 0 need verification')
  expect(log).toEqual(['GET paged-3', 'GET paged-1', 'GET paged-12', 'DELETE paged-3', 'DELETE paged-1', 'DELETE paged-12'])
  verify()
})
