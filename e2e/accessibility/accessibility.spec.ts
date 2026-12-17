import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { accessibilityTags } from '../config/playwright.accessibility.config'
import { mockControlApi, mockPolicyLookup, policySummaryFixture } from '../mocked/control-fixtures'

async function expectNoBlockingViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags([...accessibilityTags]).analyze()
  const violations = results.violations.filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
  expect(violations, violations.map(violation => `${violation.id}: ${violation.help}`).join('\n')).toEqual([])
}

/** Tabs (at most 6 times) until the control has focus: proves it is reachable by keyboard. */
async function tabTo(page: Page, control: Locator) {
  for (let step = 0; step < 6 && !(await control.evaluate(element => element === document.activeElement)); step += 1) await page.keyboard.press('Tab')
  return control
}

/** WCAG 2.2 SC 2.4.11 (focus not obscured) and SC 2.5.8 (target size minimum 24 by 24 CSS px), checked explicitly. */
async function expectFocusVisibleAndTargetSize(control: Locator) {
  await expect(control).toBeFocused()
  const box = await control.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.width).toBeGreaterThanOrEqual(24)
  expect(box!.height).toBeGreaterThanOrEqual(24)
  // Polled: the focus scroll and a late layout shift of the page settle within a moment on a slow runner (the first check right after a page load was a race).
  await expect.poll(() => control.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return rect.top >= 0 && rect.bottom <= window.innerHeight && hit !== null && (hit === element || element.contains(hit))
  }), { timeout: 3000 }).toBe(true)
}

test('login is accessible', async ({ page }) => {
  await page.goto('/admin/ui/login')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expectNoBlockingViolations(page)
})

test('authenticated pages and critical dialogs are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route('**/admin/credentials', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 201, json: {
      credential_id: '00000000-0000-4000-8000-000000000099',
      s3_access_key: 'generated-access',
      s3_secret_key: 'synthetic-accessibility-secret',
      s3_endpoint: 'https://synthetic.invalid',
      azure_account: 'testaccount',
      access_mode: 'direct',
      use_managed_identity: true,
      default_backend_id: null,
    } satisfies components['schemas']['CredentialCreatedResponse'] })
    : route.fallback())

  await page.goto('/admin/ui/')
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expectNoBlockingViolations(page)

  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'S3 identities' }).click()
  await expect(page.getByText('fixture-access', { exact: true })).toBeVisible()
  await expectNoBlockingViolations(page)

  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create S3 identity' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()

  await page.getByRole('button', { name: 'Delete fixture-access', exact: true }).click()
  await expect(page.getByRole('alertdialog', { name: 'Delete identity' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()

  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  await page.getByLabel('Azure account').fill('testaccount')
  await page.getByRole('button', { name: 'Create identity', exact: true }).last().click()
  const secretDialog = page.getByRole('dialog', { name: 'One-time S3 credentials' })
  await expect(secretDialog).toContainText('synthetic-accessibility-secret')
  await expectNoBlockingViolations(page)
  await secretDialog.getByRole('button', { name: 'I have stored this securely' }).click()

  verifyRequests()
})

test('policy cleanup summary, selection and confirmation are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await expect(page.getByText('1 unattached of 1 policies on this page')).toBeVisible()
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (1)' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Delete selected (1)' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Delete unattached policies' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  verifyRequests()
})

test('policy "Unattached only" view with a truncated server total is accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route('**/admin/ui/policies/cleanup-summary', route => route.fulfill({ json: { unattached_deletable_count: 10000, truncated: true, count_limit: 10000, evaluated_at: '2026-12-15T14:02:00Z' } satisfies components['schemas']['AdminPolicyCleanupSummary'] }))
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await expect(page.getByText('1 unattached of 1 policies on this page')).toBeVisible()
  const views = page.getByRole('group', { name: 'Managed policy view' })
  await views.getByRole('button', { name: 'Unattached only' }).click()
  await expect(views.getByRole('button', { name: 'Unattached only' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.cleanup-total')).toContainText('more than 10000 unattached policies, as of')
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await page.getByRole('button', { name: 'Delete selected (1)' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Delete unattached policies' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  verifyRequests()
})

test('identity cleanup summary, selection and confirmation are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const base = { credential_id: '00000000-0000-4000-8000-000000000201', s3_access_key: 'cleanup-a11y', azure_account: 'fixtureaccount', access_mode: 'virtual' as const, use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
    items: [base], next_after_id: '00000000-0000-4000-8000-000000000299', default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  // The confirmation reads one deletion review; a capped count exercises the "10000+" markup (US5-8).
  await page.route('**/admin/ui/identities/*/deletion-review', route => route.fulfill({ json: {
    credential_id: base.credential_id, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0,
    active_sts_session_count: 10000, truncated: true, count_limit: 10000, deletable: true, evaluated_at: '2026-12-14T10:00:00Z', impact_token: 'a'.repeat(64),
  } satisfies components['schemas']['AdminIdentityDeletionReview'] }))
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('1 cleanup candidates of 1 identities on this page')).toBeVisible()
  await expect(page.getByText('Other pages may contain more cleanup candidates')).toBeVisible()
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (1)' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Delete selected (1)' }).click()
  await expect(page.getByRole('alertdialog', { name: 'Delete obsolete identities' })).toBeVisible()
  await expect(page.getByText('at least 10000 active STS sessions')).toBeAttached()
  await expect(page.getByRole('button', { name: 'Delete 1 identities' })).toBeEnabled()
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  verifyRequests()
})

test('identity "Unmapped virtual only" view with a truncated server total is accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const base = { credential_id: '00000000-0000-4000-8000-000000000201', s3_access_key: 'unmapped-a11y', azure_account: 'fixtureaccount', access_mode: 'virtual' as const, use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: { items: [base], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['IdentityProjectionPage'] }))
  await page.route('**/admin/ui/identities/cleanup-summary', route => route.fulfill({ json: { unmapped_virtual_count: 10000, truncated: true, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z' } satisfies components['schemas']['AdminIdentityCleanupSummary'] }))
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('1 cleanup candidates of 1 identities on this page')).toBeVisible()
  await page.locator('.identity-view-filter select').selectOption('unmapped')
  await expect(page.locator('.cleanup-total')).toContainText('more than 10000 unmapped virtual identities, as of')
  await expectNoBlockingViolations(page)
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await expectNoBlockingViolations(page)
  verifyRequests()
})

test('identity search is accessible with results, no result, invalid term and error', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const base = { credential_id: '00000000-0000-4000-8000-000000000201', s3_access_key: 'search-a11y', azure_account: 'fixtureaccount', access_mode: 'virtual' as const, use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }
  await page.route('**/admin/ui/identity-pages?*', route => {
    const params = new URL(route.request().url()).searchParams
    const term = params.get('s3_access_key_prefix') ?? params.get('azure_account_prefix')
    if (term === 'BAD') return route.fulfill({ status: 400, json: { code: 'InvalidArgument', message: 'bad prefix' } })
    return route.fulfill({ json: { items: term === 'NONE' ? [] : [base], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['IdentityProjectionPage'] })
  })
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('search-a11y', { exact: true }).first()).toBeVisible()
  await expectNoBlockingViolations(page)
  const search = page.getByRole('textbox', { name: 'Search identities' })
  for (const [term, expected] of [['SEARCH', 'Identities whose access key starts with "SEARCH"'], ['NONE', 'No identities whose access key starts with "NONE".'], ['BAD', 'The search for "BAD" failed'], ['bad term', 'Not searched.']] as const) {
    await search.fill(term)
    await search.press('Enter')
    await expect(page.locator('.identity-search-status')).toContainText(expected)
    await expectNoBlockingViolations(page)
  }
  verifyRequests()
})

test('managed policy exact finder is accessible in every state', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const found = { id: '00000000-0000-4000-8000-000000000001', name: 'fixture-policy', document: { Version: '2012-10-17', Statement: [] }, description: null, created_at: '2026-09-05T00:00:00Z', updated_at: '2026-09-05T00:00:00Z' } satisfies components['schemas']['PolicyResponse']
  const detail = { policy: { id: found.id, name: found.name, description: null, revision: 0, built_in: false, deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: found.updated_at }, document: found.document, impact_token: 'a'.repeat(64) } satisfies components['schemas']['AdminPolicyDetail']
  await page.route('**/admin/policies/*', route => route.request().method() !== 'GET' ? route.fallback()
    : new URL(route.request().url()).pathname === '/admin/policies/fixture-policy' ? route.fulfill({ json: found })
      : route.fulfill({ status: 404, json: { code: 'NotFound', message: 'not found' } }))
  await page.route(`**/admin/ui/policies/${found.id}`, route => route.request().method() === 'GET' ? route.fulfill({ json: detail }) : route.fallback())
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  const finder = page.getByLabel('Find policy by exact name')
  await expect(finder).toBeVisible()
  await expectNoBlockingViolations(page)

  await finder.focus()
  await expectFocusVisibleAndTargetSize(finder)
  await page.keyboard.press('Tab')
  await expectFocusVisibleAndTargetSize(page.getByRole('button', { name: 'Find', exact: true }))

  await finder.fill('not a name')
  await finder.press('Enter')
  await expect(finder).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)

  await finder.fill('missing-policy')
  await finder.press('Enter')
  await expect(page.getByText('No policy is named "missing-policy". The match is exact.')).toBeVisible()
  await expectNoBlockingViolations(page)

  await finder.fill('fixture-policy')
  await finder.press('Enter')
  await expect(page.getByRole('dialog', { name: 'fixture-policy' })).toBeVisible()
  await expectNoBlockingViolations(page)
  verifyRequests()
})

test('identity-attach policy finder and option paging text are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const fixtureId = '00000000-0000-4000-8000-000000000001'
  const policy = { id: fixtureId, name: 'fixture-policy', description: null, revision: 0, built_in: false, deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-09-05T00:00:00Z' } satisfies components['schemas']['AdminPolicySummary']
  await mockPolicyLookup(page, [policy])
  await page.route(`**/admin/ui/identities/${fixtureId}/policies?*`, route => route.fulfill({ json: {
    credential_id: fixtureId, credential_revision: 1, items: [], next_after_id: null, impact_token: 'a'.repeat(64), default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['AdminIdentityPolicyPage'] }))
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(fixtureId)
  await expect(region.getByText('Policies 1–1, ordered by id (not by name).')).toBeVisible()
  await expectNoBlockingViolations(page)

  const finder = region.getByLabel('Find policy by exact name')
  await finder.focus()
  await expectFocusVisibleAndTargetSize(finder)
  await finder.fill('missing-policy')
  await finder.press('Enter')
  await expect(region.getByText('No policy is named "missing-policy". The match is exact.')).toBeVisible()
  await expectNoBlockingViolations(page)

  await finder.fill('fixture-policy')
  await finder.press('Enter')
  const review = region.getByRole('button', { name: 'Review attachment' })
  await expect(review).toBeFocused()
  await expectFocusVisibleAndTargetSize(review)
  await expectNoBlockingViolations(page)
  verifyRequests()
})

test('identity-attach policy typeahead combobox, popup and messages are accessible (T014)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const fixtureId = '00000000-0000-4000-8000-000000000001'
  const policy = { id: fixtureId, name: 'fixture-policy', description: null, revision: 0, built_in: false, deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-09-05T00:00:00Z' } satisfies components['schemas']['AdminPolicySummary']
  await page.route(`**/admin/ui/identities/${fixtureId}/policies?*`, route => route.fulfill({ json: {
    credential_id: fixtureId, credential_revision: 1, items: [], next_after_id: null, impact_token: 'a'.repeat(64), default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['AdminIdentityPolicyPage'] }))
  await page.route(url => url.pathname === '/admin/ui/policies' && url.searchParams.has('name_prefix'), route => {
    const prefix = new URL(route.request().url()).searchParams.get('name_prefix')
    if (prefix === 'bad') return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    return route.fulfill({ json: { items: prefix === 'none' ? [] : [policy], next_after_id: prefix === 'many' ? fixtureId : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
  })
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(fixtureId)
  const field = region.getByRole('combobox', { name: 'Search policies by name' })
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await field.fill('fixture')
  await expect(region.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/)
  await expectNoBlockingViolations(page)
  await field.fill('many')
  await expect(region.getByText('More than 50 policies start with "many". Type more characters.').first()).toBeVisible()
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await expect(region.locator('.policy-typeahead .search-combobox-status')).toContainText('No policy name starts with "none".')
  await expectNoBlockingViolations(page)
  await field.fill('bad')
  await expect(region.locator('.policy-typeahead .search-combobox-status')).toContainText('Search failed.')
  await expectNoBlockingViolations(page)
  await field.fill('fixture')
  await expect(region.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(region.locator('.policy-typeahead .search-combobox-status')).toContainText('Policy "fixture-policy" selected.')
  await expect(field).toBeFocused()
  await expectFocusVisibleAndTargetSize(field)
  await expectNoBlockingViolations(page)
  verifyRequests()
})

test('role attach dialog policy typeahead is accessible: open popup, search error, selected choice (T014)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const id = '00000000-0000-4000-8000-000000000002'
  const stamp = '2026-09-06T00:00:00Z'
  const limits = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 } as const
  const role = { id, role_id: 'AROA0000000000000001', account_id: '123456789012', role_path: '/', role_name: 'Reports', role_arn: 'arn:aws:iam::123456789012:role/Reports', resource_credential_id: id, max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 0, trust_revision: 0, attachment_revision: 0, created_at: stamp, updated_at: stamp } satisfies components['schemas']['AdminIamRole']
  const detail = { role, trust: { statements: [] }, policies: [], impact_token: '1'.padStart(64, '0'), limits, retained_sessions: { count: 0, truncated: false, deletion_eligible: false } } satisfies components['schemas']['AdminIamRoleDetail']
  await page.route(url => url.pathname === '/admin/ui/roles', route => route.fulfill({ json: { items: [role], next_after_id: null, limits } satisfies components['schemas']['AdminIamRolePage'] }))
  await page.route(url => url.pathname === `/admin/ui/roles/${id}`, route => route.fulfill({ json: detail }))
  await page.route(url => url.pathname === '/admin/ui/role-policies', route => {
    const prefix = new URL(route.request().url()).searchParams.get('name_prefix')
    if (prefix === 'bad') return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    return route.fulfill({ json: { items: [{ id, name: 'ReadReports', revision: 7 }], next_after_id: null } satisfies components['schemas']['AdminIamRolePolicyPage'] })
  })
  await page.goto('/admin/ui/iam-roles')
  await page.getByRole('button', { name: 'View Reports', exact: true }).click()
  await page.getByRole('button', { name: 'Actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Attach policy', exact: true }).click()
  const dialog = page.getByRole('dialog').filter({ hasNot: page.getByRole('region', { name: 'Role details' }) })
  const field = dialog.getByRole('combobox', { name: 'Search policies by name' })
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await field.fill('Read')
  await expect(dialog.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/)
  await expectNoBlockingViolations(page)
  await field.fill('bad')
  await expect(dialog.locator('.search-combobox-status')).toContainText('Search failed.')
  await expect(dialog.getByRole('listbox')).toHaveCount(0)
  await expectNoBlockingViolations(page)
  await field.fill('Read')
  await expect(dialog.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.search-combobox-status')).toContainText('Policy "ReadReports" selected.')
  await expect(field).toBeFocused()
  await expectNoBlockingViolations(page)
  verifyRequests()
})

const typeaheadIdentity = (mode: 'direct' | 'virtual') => ({ credential_id: '00000000-0000-4000-8000-000000000001', s3_access_key: 'FIXTUREKEY', azure_account: 'fixtureaccount', access_mode: mode, use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }) satisfies components['schemas']['IdentityProjection']

/** T016: every identity typeahead is exercised through its real surface: keyboard, focus-visible and target size, axe with the list open, the "more" and "none" messages, a real 400 and a confirmed choice. */
async function exerciseIdentityTypeahead(page: Page, scope: Locator, label: string, mode: 'direct' | 'virtual' = 'direct') {
  const identity = typeaheadIdentity(mode)
  await page.route(url => url.pathname === '/admin/ui/identity-pages' && url.searchParams.has('s3_access_key_prefix'), route => {
    const prefix = new URL(route.request().url()).searchParams.get('s3_access_key_prefix')
    if (prefix === 'BAD') return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    return route.fulfill({ json: { items: prefix === 'NONE' ? [] : [identity], next_after_id: prefix === 'MANY' ? identity.credential_id : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['IdentityProjectionPage'] })
  })
  const field = scope.getByRole('combobox', { name: label, exact: true })
  const status = field.locator('xpath=ancestor::*[contains(@class,"search-combobox")][1]').locator('.search-combobox-status')
  await field.scrollIntoViewIfNeeded()
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await field.fill('FIXTURE')
  await expect(scope.getByRole('listbox', { name: label, exact: true })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/)
  await expectNoBlockingViolations(page)
  await field.fill('MANY')
  await expect(scope.getByText('More than 100 identities have access keys that start with "MANY". Type more characters.').first()).toBeVisible()
  await expectNoBlockingViolations(page)
  await field.fill('NONE')
  await expect(status).toContainText('No identity has an access key that starts with "NONE".')
  await field.fill('BAD')
  await expect(status).toContainText('Search failed.')
  await expect(scope.getByRole('listbox', { name: label, exact: true })).toHaveCount(0)
  await expectNoBlockingViolations(page)
  await field.fill('FIXTURE')
  await expect(scope.getByRole('listbox', { name: label, exact: true })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(field).toBeFocused()
  await expectFocusVisibleAndTargetSize(field)
  await expectNoBlockingViolations(page)
  return { field, status }
}

test('identity typeahead of the role dialog (owner) and its trust principals is accessible (T016)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.goto('/admin/ui/iam-roles')
  await page.getByRole('button', { name: 'Create role', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const owner = await exerciseIdentityTypeahead(page, dialog, 'Search identities by prefix (role owner)')
  await expect(owner.status).toContainText('Identity "FIXTUREKEY" selected.')
  // The principal control is disabled until a valid account is entered, then fully operable.
  await expect(dialog.getByRole('combobox', { name: 'Search identities by prefix (statement 1)', exact: true })).toBeDisabled()
  await dialog.getByLabel('Account ID').fill('123456789012')
  const principal = await exerciseIdentityTypeahead(page, dialog, 'Search identities by prefix (statement 1)')
  await expect(principal.status).toContainText('Identity "FIXTUREKEY" added as a principal of statement 1.')
  verifyRequests()
})

test('identity typeahead of identity attachments and policy diagnostics is accessible (T016)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const fixtureId = '00000000-0000-4000-8000-000000000001'
  await page.route(`**/admin/ui/identities/${fixtureId}/policies?*`, route => route.fulfill({ json: {
    credential_id: fixtureId, credential_revision: 1, items: [], next_after_id: null, impact_token: 'a'.repeat(64), default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['AdminIdentityPolicyPage'] }))
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const attachments = page.getByRole('region', { name: 'Identity attachments' })
  const attach = await exerciseIdentityTypeahead(page, attachments, 'Search identities by prefix')
  await expect(attach.status).toContainText('Identity "FIXTUREKEY" selected.')
  await page.getByRole('tab', { name: 'Diagnostics' }).click()
  const diagnostics = page.locator('.policy-diagnostics')
  const diagnose = await exerciseIdentityTypeahead(page, diagnostics, 'Search identities by prefix')
  await expect(diagnose.status).toContainText('Identity "FIXTUREKEY" selected.')
  verifyRequests()
})

test('identity typeahead in the Bucket routing dialog is accessible (T016)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.goto('/admin/ui/buckets')
  await page.getByRole('button', { name: 'Add bucket routing', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add bucket routing' })
  const owner = await exerciseIdentityTypeahead(page, dialog, 'Search identities by prefix', 'virtual')
  await expect(owner.status).toContainText('Identity "FIXTUREKEY" selected.')
  verifyRequests()
})

test('complete-list filters on Azure backends and Admin keys are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.goto('/admin/ui/')
  for (const [section, label, noun, term, other] of [['Azure backends', 'Filter backends', 'backends', 'fixture', 'zzz'], ['Admin keys', 'Filter API keys', 'API keys', 'fixture', 'zzz']]) {
    await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: section, exact: true }).click()
    const filter = page.getByLabel(label)
    await filter.focus()
    await expectFocusVisibleAndTargetSize(filter)
    await expectNoBlockingViolations(page)
    await filter.fill(term)
    await expect(page.getByText(`1 of 1 ${noun} shown`)).toBeVisible()
    await expectNoBlockingViolations(page)
    await filter.fill(other)
    await expect(page.getByText(`No ${noun} match "${other}"`)).toBeVisible()
    const clear = page.getByRole('button', { name: 'Clear filter' })
    await expectNoBlockingViolations(page)
    await clear.focus()
    await expectFocusVisibleAndTargetSize(clear)
  }
  verifyRequests()
})

test('009 PR 2 finders (S3 identities, backend picker, direct bucket policies) are accessible', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const fixtureId = '00000000-0000-4000-8000-000000000001'
  const bucket = 'fixture-bucket-policy'
  await page.route('**/admin/credentials/fixture-access', route => route.fulfill({ json: { access_mode: 'direct', azure_account: 'fixtureaccount', credential_id: fixtureId, credential_scope: null, default_backend_id: null, s3_access_key: 'fixture-access', use_managed_identity: true, versioning_enabled: false } satisfies components['schemas']['CredentialDetail'] }))
  await page.route('**/admin/credentials/missing-key', route => route.fulfill({ status: 404, json: { code: 'NotFound', message: 'No credential' } }))
  await page.route('**/admin/ui/policies', route => route.fulfill({ json: { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] }))
  await page.route(url => url.pathname === '/admin/ui/bucket-policies', route => route.fulfill({ json: { items: [], next_after_key: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminBucketPolicyPage'] }))
  await page.route(`**/admin/ui/bucket-policies/direct/${bucket}`, route => route.fulfill({ json: { policy: { scope: { kind: 'direct', bucket }, revision: 1, updated_at: '2026-09-05T00:00:00Z', review_token: 'd'.repeat(64) }, document: { Version: '2012-10-17', Statement: [] } } satisfies components['schemas']['AdminBucketPolicyDetail'] }))
  await page.goto('/admin/ui/')
  const nav = page.getByRole('navigation', { name: 'Control navigation' })

  // S3 identities: the finder, a not-found status, then the details of the found identity.
  await nav.getByRole('link', { name: 'S3 identities', exact: true }).click()
  const identityFinder = page.getByLabel('Find identity by exact access key')
  await identityFinder.focus()
  await expectFocusVisibleAndTargetSize(identityFinder)
  await identityFinder.fill('missing-key')
  await identityFinder.press('Enter')
  await expect(page.getByText('No identity has the access key "missing-key". The match is exact.')).toBeVisible()
  await expectNoBlockingViolations(page)
  await identityFinder.fill('fixture-access')
  await identityFinder.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Identity details' })).toBeVisible()
  await expectNoBlockingViolations(page)
  await page.keyboard.press('Escape')

  // The backend finder inside the create identity dialog.
  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create S3 identity' })
  const backendFinder = dialog.getByLabel('Find backend by exact name')
  await backendFinder.focus()
  await expectFocusVisibleAndTargetSize(backendFinder)
  await backendFinder.fill('')
  await backendFinder.press('Enter')
  await expect(dialog.getByText('Not looked up. Enter the name exactly as shown')).toBeVisible()
  await expectNoBlockingViolations(page)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

  // Bucket policies: the direct bucket finder and the opened detail.
  await nav.getByRole('link', { name: 'Policies', exact: true }).click()
  await page.getByRole('tab', { name: 'Bucket policies' }).click()
  const bucketFinder = page.getByLabel('Find by exact bucket name')
  await bucketFinder.focus()
  await expectFocusVisibleAndTargetSize(bucketFinder)
  await expectNoBlockingViolations(page)
  await bucketFinder.fill(bucket)
  await bucketFinder.press('Enter')
  await expect(page.getByRole('dialog', { name: `Direct global bucket: ${bucket}` })).toBeVisible()
  await expectNoBlockingViolations(page)
  verifyRequests()
})

test('policy name search field, results and messages are accessible (T013)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route(url => url.pathname === '/admin/ui/policies', route => {
    const query = new URL(route.request().url()).searchParams
    const items = query.has('name_prefix') && query.get('name_prefix') !== 'none' ? [policySummaryFixture(1)] : []
    return route.fulfill({ json: { items, next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
  })
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  const field = page.getByLabel('Search policies by name')
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Search', exact: true })))
  await field.fill('cleanup')
  await field.press('Enter')
  await expect(page.getByText('Policies whose name starts with "cleanup"', { exact: true })).toBeVisible()
  await expect(page.locator('.policy-search [aria-live="polite"]')).toContainText('are listed')
  await expectNoBlockingViolations(page)
  await field.fill('bad term')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(page.getByText('No policy name starts with "none".')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Clear search' })))
  verifyRequests()
})

test('bucket policy search field, results and messages are accessible (T021)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route(url => url.pathname === '/admin/ui/bucket-policies', route => {
    const query = new URL(route.request().url()).searchParams
    const items = query.get('bucket_prefix') === 'none' ? [] : [{ review_token: 'd'.repeat(64), revision: 1, scope: { kind: 'direct' as const, bucket: 'cleanup-bucket' }, updated_at: '2026-12-15T00:00:00Z' }]
    return route.fulfill({ json: { items, next_after_key: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminBucketPolicyPage'] })
  })
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Policies', exact: true }).click()
  await page.getByRole('tab', { name: 'Bucket policies' }).click()
  const field = page.getByLabel('Search bucket policies by bucket name')
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Search', exact: true })))
  await field.fill('cleanup')
  await field.press('Enter')
  await expect(page.getByText('Bucket policies whose bucket name starts with "cleanup"', { exact: true })).toBeVisible()
  await expect(page.locator('.bucket-search [aria-live="polite"]')).toContainText('are listed')
  await expectNoBlockingViolations(page)
  await field.fill('bad term')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(page.getByText('No bucket name starts with "none" in this scope.')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Clear search' })))
  verifyRequests()
})

test('IAM roles name search field, results and messages are accessible (T019)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const limits = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 } as const
  const row: components['schemas']['AdminIamRole'] = { id: '00000000-0000-4000-8000-000000000001', role_id: 'AROA0000000000000001', account_id: '123456789012', role_path: '/', role_name: 'Reports', role_arn: 'arn:aws:iam::123456789012:role/Reports', resource_credential_id: '00000000-0000-4000-8000-000000000002', max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 0, trust_revision: 0, attachment_revision: 0, created_at: '2026-09-06T00:00:00Z', updated_at: '2026-09-06T00:00:00Z' }
  await page.route(url => url.pathname === '/admin/ui/roles', route => {
    const query = new URL(route.request().url()).searchParams
    const items = query.get('role_name_prefix') === 'none' ? [] : [row]
    return route.fulfill({ json: { items, next_after_id: null, limits } satisfies components['schemas']['AdminIamRolePage'] })
  })
  await page.goto('/admin/ui/iam-roles')
  const field = page.getByLabel('Search roles by name')
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Search', exact: true })))
  await field.fill('rep')
  await field.press('Enter')
  await expect(page.getByText('Roles whose name starts with "rep"', { exact: true })).toBeVisible()
  await expect(page.locator('.role-search [aria-live="polite"]')).toContainText('are listed')
  await expectNoBlockingViolations(page)
  await field.fill('bad term')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(page.getByText('No role name starts with "none".')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Clear search' })))
  verifyRequests()
})

test('Temporary credentials role search field, results and messages are accessible (T019)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  const limits = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 } as const
  const row: components['schemas']['AdminIamRole'] = { id: '00000000-0000-4000-8000-000000000001', role_id: 'AROA0000000000000001', account_id: '123456789012', role_path: '/', role_name: 'Reports', role_arn: 'arn:aws:iam::123456789012:role/Reports', resource_credential_id: '00000000-0000-4000-8000-000000000002', max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 0, trust_revision: 0, attachment_revision: 0, created_at: '2026-09-06T00:00:00Z', updated_at: '2026-09-06T00:00:00Z' }
  await page.route(url => url.pathname === '/admin/ui/roles', route => {
    const query = new URL(route.request().url()).searchParams
    const items = query.get('role_name_prefix') === 'none' ? [] : [row]
    return route.fulfill({ json: { items, next_after_id: null, limits } satisfies components['schemas']['AdminIamRolePage'] })
  })
  await page.goto('/admin/ui/temporary-credentials')
  const field = page.getByLabel('Search roles by name')
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Search', exact: true })))
  await field.fill('rep')
  await field.press('Enter')
  await expect(page.getByText('Roles whose name starts with "rep"', { exact: true })).toBeVisible()
  await expect(page.locator('.role-search [aria-live="polite"]')).toContainText('are listed')
  await expectNoBlockingViolations(page)
  await field.fill('bad term')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(page.getByText('No role name starts with "none".')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Clear search' })))
  verifyRequests()
})

test('bucket routing search field, results and messages are accessible (T020)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route(url => url.pathname === '/admin/ui/virtual-buckets', route => {
    const prefix = new URL(route.request().url()).searchParams.get('virtual_bucket_name_prefix')
    const items = prefix === 'none' ? [] : [{ id: '00000000-0000-4000-8000-000000000001', virtual_bucket_name: 'fixture-bucket', azure_container: 'fixturecontainer', credential_id: '00000000-0000-4000-8000-000000000001', credential_access_key: 'fixture-access', backend_id: null, endpoint_prefix: null, enabled: true, created_at: '2026-09-05T00:00:00Z', updated_at: '2026-09-05T00:00:00Z' }]
    return route.fulfill({ json: { items, next_after_id: null } satisfies components['schemas']['VirtualMappingPage'] })
  })
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'Bucket routing', exact: true }).click()
  const field = page.getByLabel('Search bucket routing by virtual bucket name')
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Search', exact: true })))
  await field.fill('fixture')
  await field.press('Enter')
  await expect(page.getByText('Bucket routing whose virtual bucket name starts with "fixture"', { exact: true })).toBeVisible()
  await expect(page.locator('.mapping-search [aria-live="polite"]')).toContainText('are listed')
  await expectNoBlockingViolations(page)
  await field.fill('bad term')
  await field.press('Enter')
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(page.getByText('No virtual bucket name starts with "none".')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, page.getByRole('button', { name: 'Clear search' })))
  verifyRequests()
})

test('backend picker typeahead, results and messages are accessible (T022)', async ({ page }) => {
  const verifyRequests = await mockControlApi(page)
  await page.route(url => url.pathname === '/admin/ui/backend-options', route => {
    const prefix = new URL(route.request().url()).searchParams.get('name_prefix')
    const items = prefix === 'none' ? [] : [{ id: '00000000-0000-4000-8000-000000000001', name: 'fixture-backend', azure_account: 'fixtureaccount', auth_mode: 'managed_identity', enabled: true }]
    return route.fulfill({ json: { items, next_after_id: prefix === 'fixture' ? '00000000-0000-4000-8000-000000000001' : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['StorageBackendOptionPage'] })
  })
  await page.goto('/admin/ui/')
  await page.getByRole('navigation', { name: 'Control navigation' }).getByRole('link', { name: 'S3 identities', exact: true }).click()
  await page.getByRole('button', { name: 'Create identity', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create S3 identity' })
  const field = dialog.getByRole('combobox', { name: 'Search backends by name' })
  await field.focus()
  await expectFocusVisibleAndTargetSize(field)
  await field.fill('fixture')
  await field.press('Enter')
  await expect(dialog.getByRole('listbox')).toBeVisible()
  await expect(dialog.locator('.search-combobox-status')).toContainText('are listed')
  await expect(field).toHaveAttribute('aria-expanded', 'true')
  await field.press('ArrowDown')
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/)
  await expectNoBlockingViolations(page)
  await field.press('Escape')
  await field.fill('bad term')
  await field.press('Enter')
  await expect(dialog.getByText(/^Not searched\./)).toBeVisible()
  await expectNoBlockingViolations(page)
  await field.fill('none')
  await field.press('Enter')
  await expect(dialog.getByText('No backend name starts with "none".')).toBeVisible()
  await expectNoBlockingViolations(page)
  await expectFocusVisibleAndTargetSize(await tabTo(page, dialog.getByRole('button', { name: 'Clear backend search' })))
  verifyRequests()
})
