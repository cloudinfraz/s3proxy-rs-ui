import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { collections, mockControlApi, navigateTo } from './control-fixtures'

type Identity = components['schemas']['IdentityProjection']

const row = (n: number, mappings = 0): Identity => ({
  ...collections['/admin/ui/identities'].items[0],
  credential_id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`,
  s3_access_key: `summary-${String(n).padStart(2, '0')}`, access_mode: 'virtual', virtual_bucket_count: mappings, policy_attachment_count: 0,
})

/** Synthetic deletion review (counts only). */
const reviewFor = (credentialId: string): components['schemas']['AdminIdentityDeletionReview'] => ({
  credential_id: credentialId, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0,
  active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true, evaluated_at: '2026-12-14T10:00:00Z', impact_token: 'e'.repeat(64),
})

async function mockIdentities(page: Page, items: Identity[], next: string | null = null) {
  const verify = await mockControlApi(page)
  const mutations: string[] = []
  await page.route('**/admin/ui/identity-pages?*', route => route.fulfill({ json: {
    items, next_after_id: next, default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  await page.route('**/admin/credentials/*', route => { mutations.push(route.request().method()); return route.fulfill({ status: 204 }) })
  return { mutations, verify }
}

test('summary, limit, partial-selection notice and announced refusal of the 21st identity', async ({ page }) => {
  const many = Array.from({ length: 34 }, (_, index) => row(index + 1))
  const state = await mockIdentities(page, many, '00000000-0000-4000-8000-000000000999')
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('34 cleanup candidates of 34 identities on this page')).toBeVisible()
  await expect(page.getByText('Up to 20 per run', { exact: true })).toBeVisible()
  await expect(page.getByText('Other pages may contain more cleanup candidates')).toBeVisible()
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (20)' })).toBeVisible()
  await expect(page.getByText('20 added. 20 of 20 per run selected; 14 more on this page can be selected after this run.')).toBeVisible()
  await expect(page.getByText('20 selected, limit 20 per run')).toBeVisible()
  const twentyFirst = page.getByRole('checkbox', { name: 'Select summary-21 for cleanup' })
  await twentyFirst.check({ force: true }).catch(() => {})
  await expect(twentyFirst).not.toBeChecked()
  await expect(page.getByText('Limit of 20 per run reached; the identity was not selected.')).toBeVisible()
  expect(state.mutations).toEqual([])
  state.verify()
})

test('a page without candidates says so; the Direct view shows no cleanup summary', async ({ page }) => {
  const state = await mockIdentities(page, [row(1, 2), row(2, 1)])
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('No cleanup candidates on this page')).toBeVisible()
  await expect(page.getByText('0 cleanup candidates of 2 identities on this page')).toBeVisible()
  await expect(page.getByText('Other pages may contain more cleanup candidates')).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await page.locator('.identity-view-filter select').selectOption('direct')
  await expect(page.getByText('Up to 20 per run', { exact: true })).toHaveCount(0)
  await expect(page.getByText(/on this page/)).toHaveCount(0)
  state.verify()
})

test('WCAG 2.2: cleanup controls meet target size (2.5.8) and are not obscured when focused (2.4.11)', async ({ page }) => {
  const state = await mockIdentities(page, Array.from({ length: 12 }, (_, index) => row(index + 1)))
  await page.goto('/admin/ui/credentials')
  await expect(page.getByText('12 cleanup candidates of 12 identities on this page')).toBeVisible()
  const controls = [page.getByRole('button', { name: 'Select listed candidates on this page' }), ...(await page.getByRole('checkbox').all())]
  const violations = await page.locator('main').evaluate(section => {
    const targets = [...section.querySelectorAll<HTMLElement>('button, input, select, a[href], [role="button"]')]
      .map(element => ({ label: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName, rect: element.getBoundingClientRect() }))
      .filter(target => target.rect.width > 0 && target.rect.height > 0)
    const found: string[] = []
    for (const target of targets) {
      if (target.rect.width >= 24 && target.rect.height >= 24) continue
      const cx = target.rect.left + target.rect.width / 2
      const cy = target.rect.top + target.rect.height / 2
      for (const other of targets) {
        if (other === target) continue
        const small = other.rect.width < 24 || other.rect.height < 24
        const distance = small
          ? Math.hypot(cx - (other.rect.left + other.rect.width / 2), cy - (other.rect.top + other.rect.height / 2))
          : Math.hypot(Math.max(other.rect.left - cx, 0, cx - other.rect.right), Math.max(other.rect.top - cy, 0, cy - other.rect.bottom)) + 12
        if (distance < 24) found.push(`${target.label} / ${other.label}`)
      }
    }
    return { count: targets.length, found }
  })
  expect(violations.count).toBeGreaterThan(10)
  expect(violations.found, 'undersized targets without 24px spacing').toEqual([])
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded()
    await control.focus()
    const unobscured = await control.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      return hit === element || element.contains(hit)
    })
    expect(unobscured, 'focused control is the topmost element at its center').toBe(true)
  }
  state.verify()
})

test('FR-035: keyboard focus stays on the confirm control while progress is held, then lands on the result region (identity page)', async ({ page }) => {
  const items = [row(1), row(2)]
  const state = await mockIdentities(page, items)
  const gate = Promise.withResolvers<void>()
  const log: string[] = []
  await page.route('**/admin/ui/identities/*/deletion-review', route => {
    const found = items.find(item => new URL(route.request().url()).pathname.includes(item.credential_id))
    log.push(`GET ${found?.s3_access_key}`)
    return route.fulfill({ json: reviewFor(found!.credential_id) })
  })
  await page.route('**/admin/ui/identities/*', async route => {
    const key = items.find(item => new URL(route.request().url()).pathname.endsWith(item.credential_id))?.s3_access_key
    log.push(`DELETE ${key}`)
    if (key === 'summary-01') await gate.promise
    return route.fulfill({ status: 204 })
  })
  await page.goto('/admin/ui/credentials')
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  const trigger = page.getByRole('button', { name: 'Delete selected (2)' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('alertdialog', { name: 'Delete obsolete identities' })
  const confirm = dialog.getByRole('button', { name: 'Delete 2 identities' })
  await expect(confirm).toBeEnabled() // after both deletion reviews settled
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('status')).toHaveText('Deleting 1 of 2', { timeout: 1_000 })
  const applying = dialog.getByRole('button', { name: 'Applying...' })
  await expect(applying).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await expect(applying).toBeFocused()
  await expect.poll(() => log.slice().sort()).toEqual(['DELETE summary-01', 'GET summary-01', 'GET summary-02'])
  gate.resolve()
  const result = page.getByRole('status').filter({ hasText: 'deleted' })
  await expect(result).toContainText('2 deleted, 0 failed, 0 need verification.')
  await expect(dialog).toHaveCount(0)
  await expect(result).toBeFocused()
  await expect.poll(() => log.filter(entry => entry.startsWith('DELETE '))).toEqual(['DELETE summary-01', 'DELETE summary-02'])
  state.verify()
})

test('FR-069: leaving the page while the reviews are loading sends no delete (identity page)', async ({ page }) => {
  const items = [row(1), row(2), row(3)]
  const state = await mockIdentities(page, items)
  const gate = Promise.withResolvers<void>()
  const log: string[] = []
  await page.route('**/admin/ui/identities/*/deletion-review', async route => {
    const found = items.find(item => new URL(route.request().url()).pathname.includes(item.credential_id))
    log.push(`GET ${found?.s3_access_key}`)
    await gate.promise
    return route.fulfill({ json: reviewFor(found!.credential_id) })
  })
  await page.route('**/admin/ui/identities/*', route => { log.push(`DELETE ${new URL(route.request().url()).pathname.split('/').at(-1)}`); return route.fulfill({ status: 204 }) })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'S3 identities')
  await page.getByRole('button', { name: 'Select listed candidates on this page' }).click()
  await page.getByRole('button', { name: 'Delete selected (3)' }).click()
  await expect.poll(() => log.slice().sort()).toEqual(['GET summary-01', 'GET summary-02', 'GET summary-03'])
  await page.goBack()
  await expect(page).toHaveURL(/\/admin\/ui\/$/)
  gate.resolve()
  await page.waitForTimeout(350)
  expect(log.slice().sort()).toEqual(['GET summary-01', 'GET summary-02', 'GET summary-03'])
  state.verify()
})
