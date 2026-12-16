import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { accessibilityTags } from '../config/playwright.accessibility.config'
import { mockControlApi, mockPolicyLookup } from '../mocked/control-fixtures'

async function expectNoBlockingViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags([...accessibilityTags]).analyze()
  const violations = results.violations.filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
  expect(violations, violations.map(violation => `${violation.id}: ${violation.help}`).join('\n')).toEqual([])
}

/** WCAG 2.2 SC 2.4.11 (focus not obscured) and SC 2.5.8 (target size minimum 24 by 24 CSS px), checked explicitly. */
async function expectFocusVisibleAndTargetSize(control: Locator) {
  await expect(control).toBeFocused()
  const box = await control.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.width).toBeGreaterThanOrEqual(24)
  expect(box!.height).toBeGreaterThanOrEqual(24)
  const unobscured = await control.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return rect.top >= 0 && rect.bottom <= window.innerHeight && hit !== null && (hit === element || element.contains(hit))
  })
  expect(unobscured).toBe(true)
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
