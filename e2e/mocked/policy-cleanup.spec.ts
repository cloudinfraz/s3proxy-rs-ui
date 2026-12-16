import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, navigateTo, policySummaryFixture } from './control-fixtures'

type Summary = components['schemas']['AdminPolicySummary']

// Page order: 1 unattached, 2 attached to an identity, 3 unattached, 4 built in, 5 unattached, 6 attached to a role, 7 unattached.
const rows: Summary[] = [
  policySummaryFixture(1),
  policySummaryFixture(2, { credential_attachment_count: 2 }),
  policySummaryFixture(3),
  policySummaryFixture(4, { built_in: true, deletable: false, name: 'BuiltInSynthetic' }),
  policySummaryFixture(5),
  policySummaryFixture(6, { role_attachment_count: 1 }),
  policySummaryFixture(7),
]

const token = (row: Summary) => String(Number(row.id.slice(-4)) - 400).padStart(64, 'a')

async function mockPolicyCleanup(page: Page, pageRows: Summary[] = rows, nextAfterId: string | null = null, script: { recheckGone?: Set<string>; attachedAtRecheck?: Set<string>; holdRead?: Set<string>; holdDelete?: Set<string> } = {}) {
  const verify = await mockControlApi(page)
  const deleted = new Set<string>()
  const gate = Promise.withResolvers<void>()
  const requests: string[] = []
  /** Every policy request in arrival order, list reads included; never filtered. */
  const log: string[] = []
  const unexpected: string[] = []
  await page.route('**/admin/ui/policies**', async route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.fallback()
    const url = new URL(request.url())
    const method = request.method()
    log.push(`${method} ${url.pathname}`)
    if (url.pathname === '/admin/ui/policies' && method === 'GET') {
      return route.fulfill({ json: { items: pageRows.filter(row => !deleted.has(row.id)), next_after_id: nextAfterId, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
    }
    const id = url.pathname.replace('/admin/ui/policies/', '')
    const row = pageRows.find(candidate => candidate.id === id)
    if (!row) { unexpected.push(`${method} ${url.pathname}`); return route.abort() }
    requests.push(`${method} ${url.pathname}`)
    if (method === 'GET' && script.holdRead?.has(row.id)) await gate.promise
    if (method === 'GET' && script.recheckGone?.has(row.id)) return route.fulfill({ status: 404, json: { error: 'not found' } })
    if (method === 'GET') return route.fulfill({ json: { policy: script.attachedAtRecheck?.has(row.id) ? { ...row, credential_attachment_count: 1 } : row, document: { Version: '2012-10-17', Statement: [] }, impact_token: token(row) } satisfies components['schemas']['AdminPolicyDetail'] })
    if (method === 'DELETE') {
      if (script.holdDelete?.has(row.id)) await gate.promise
      expect(request.headers()['x-csrf-token']).toBe('synthetic-csrf')
      expect(request.postDataJSON()).toEqual({ expected_impact_token: token(row) })
      deleted.add(row.id)
      return route.fulfill({ json: { changed: true, deleted: true, detail: null } satisfies components['schemas']['AdminPolicyMutationResult'] })
    }
    unexpected.push(`${method} ${url.pathname}`)
    return route.abort()
  })
  return { requests, log, gate, deleted, hide(id: string) { deleted.add(id) }, show(id: string) { deleted.delete(id) }, verify() { expect(unexpected).toEqual([]); verify() } }
}

test('policy bulk cleanup rechecks then deletes exactly the selected policies in order', async ({ page }) => {
  const state = await mockPolicyCleanup(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByRole('checkbox')).toHaveCount(4)
  await expect(page.getByRole('checkbox', { name: 'Select BuiltInSynthetic for cleanup' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Select CleanupPolicy02 for cleanup' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (4)' })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Select CleanupPolicy05 for cleanup' }).uncheck()
  await expect(page.getByRole('button', { name: 'Delete selected (3)' })).toBeVisible()

  await page.getByRole('button', { name: 'Delete selected (3)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  await expect(dialog.getByRole('listitem')).toHaveText([
    'CleanupPolicy01: 0 identity attachments, 0 role attachments',
    'CleanupPolicy03: 0 identity attachments, 0 role attachments',
    'CleanupPolicy07: 0 identity attachments, 0 role attachments',
  ])
  expect(state.requests).toEqual([])
  await dialog.getByRole('button', { name: 'Delete 3 policies' }).click()

  await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toHaveText('3 deleted, 0 failed, 0 need verification.')
  const path = (index: number) => `/admin/ui/policies/${policySummaryFixture(index).id}`
  expect(state.requests).toEqual([1, 3, 7].flatMap(index => [`GET ${path(index)}`, `DELETE ${path(index)}`]))
  expect([...state.deleted]).toEqual([1, 3, 7].map(index => policySummaryFixture(index).id))
  await expect(page.getByText('CleanupPolicy05', { exact: true })).toBeVisible()
  await expect(page.getByText('CleanupPolicy01', { exact: true })).toHaveCount(0)
  state.verify()
})

async function openPolicies(page: Page) {
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
}

test('page summary is labelled for this page and the other-pages hint follows next_after_id', async ({ page }) => {
  const state = await mockPolicyCleanup(page, rows, '00000000-0000-4000-8000-000000000999')
  await openPolicies(page)
  await expect(page.getByText('4 unattached of 7 policies on this page')).toBeVisible()
  await expect(page.getByText('attached to identities: 1, attached to roles: 1, built in: 1')).toBeVisible()
  await expect(page.getByText('Up to 20 per run', { exact: true })).toBeVisible()
  await expect(page.getByText('Other pages may contain more unattached policies')).toBeVisible()
  state.verify()
})

test('more candidates than the per-run limit: partial-selection notice and an announced refusal of the 21st', async ({ page }) => {
  const many = Array.from({ length: 34 }, (_, index) => policySummaryFixture(index + 1))
  const state = await mockPolicyCleanup(page, many)
  await openPolicies(page)
  await expect(page.getByText('34 unattached of 34 policies on this page')).toBeVisible()
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (20)' })).toBeVisible()
  await expect(page.getByText('20 added. 20 of 20 per run selected; 14 more on this page can be selected after this run.')).toBeVisible()
  await expect(page.getByText('20 selected, limit 20 per run')).toBeVisible()
  const twentyFirst = page.getByRole('checkbox', { name: 'Select CleanupPolicy21 for cleanup' })
  await twentyFirst.check({ force: true }).catch(() => {})
  await expect(twentyFirst).not.toBeChecked()
  await expect(page.getByText('Limit of 20 per run reached; the policy was not selected.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete selected (20)' })).toBeVisible()
  expect(state.requests).toEqual([])
  state.verify()
})

test('a page without candidates shows no selection controls', async ({ page }) => {
  const state = await mockPolicyCleanup(page, rows.filter(row => row.credential_attachment_count > 0 || row.role_attachment_count > 0 || !row.deletable), '00000000-0000-4000-8000-000000000999')
  await openPolicies(page)
  await expect(page.getByText('No unattached policies on this page')).toBeVisible()
  await expect(page.getByText('Other pages may contain more unattached policies')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select unattached on this page' })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  state.verify()
})

test('keyboard only: select, open the confirmation, cancel, and focus returns to the trigger', async ({ page }) => {
  const state = await mockPolicyCleanup(page)
  await openPolicies(page)
  const selectAll = page.getByRole('button', { name: 'Select unattached on this page' })
  await selectAll.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Delete selected (4)' })).toBeVisible()
  const first = page.getByRole('checkbox', { name: 'Select CleanupPolicy01 for cleanup' })
  await first.focus()
  await page.keyboard.press('Space')
  await expect(first).not.toBeChecked()
  await page.keyboard.press('Space')
  await expect(first).toBeChecked()
  const trigger = page.getByRole('button', { name: 'Delete selected (4)' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: /Delete 4 policies/ })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(state.requests).toEqual([])
  state.verify()
})

test('WCAG 2.2: new and selection controls meet target size (2.5.8) and are not obscured when focused (2.4.11)', async ({ page }) => {
  const state = await mockPolicyCleanup(page)
  await openPolicies(page)
  // Settle first: rows rendered and the summary shown, then the top bar and the last row hold the same
  // position over several frames, so no late layout shift can move a control after it is checked.
  await expect(page.getByText('4 unattached of 7 policies on this page')).toBeVisible()
  await expect(page.getByRole('checkbox')).toHaveCount(4)
  await expect.poll(() => page.evaluate(() => new Promise<string>(resolve => {
    const sample = () => [document.querySelector('.topbar'), document.querySelector('.policy-section')]
      .map(element => JSON.stringify(element?.getBoundingClientRect())).join('|')
    const before = sample()
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(before === sample() ? 'stable' : 'moving'))))
  })), { message: 'layout settles before controls are measured' }).toBe('stable')
  const controls = [page.getByRole('button', { name: 'Select unattached on this page' }), ...(await page.getByRole('checkbox').all())]
  // 2.5.8 over every visible target in the policy section (adjacent rows, toolbar, row actions, pagination):
  // a target is at least 24x24 CSS px, or a 24px circle on its center touches no other target (or that target's own circle).
  const violations = await page.locator('.policy-section').evaluate(section => {
    const targets = [...section.querySelectorAll<HTMLElement>('button, input, a[href], [role="button"]')]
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
    // scrollIntoViewIfNeeded leaves a control that is only partly under the sticky bar where it is; centre it
    // in the viewport instead (as a user scrolling to it would), then focus it and assert it is topmost.
    await control.evaluate(element => element.scrollIntoView({ block: 'center' }))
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

test('a policy missing during a refresh does not reclaim its slot when it returns: selection never exceeds 20', async ({ page }) => {
  const many = Array.from({ length: 34 }, (_, index) => policySummaryFixture(index + 1))
  const state = await mockPolicyCleanup(page, many)
  await openPolicies(page)
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  state.hide(many[0].id)
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('button', { name: 'Delete selected (19)' })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Select CleanupPolicy21 for cleanup' }).check()
  await expect(page.getByRole('button', { name: 'Delete selected (20)' })).toBeVisible()
  state.show(many[0].id)
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(page.getByRole('checkbox', { name: 'Select CleanupPolicy01 for cleanup' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Select CleanupPolicy01 for cleanup' })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Delete selected (20)' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /for cleanup/ }).and(page.locator(':checked'))).toHaveCount(20)
  expect(state.requests).toEqual([])
  state.verify()
})

test('US3: a run announces progress, reports already-deleted and no-longer-candidate items, and focuses the result', async ({ page }) => {
  const state = await mockPolicyCleanup(page, rows, null, { recheckGone: new Set([policySummaryFixture(3).id]), attachedAtRecheck: new Set([policySummaryFixture(5).id]) })
  await openPolicies(page)
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  const trigger = page.getByRole('button', { name: 'Delete selected (4)' })
  await trigger.focus()
  await trigger.click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  await dialog.getByRole('button', { name: 'Delete 4 policies' }).click()

  const result = page.getByRole('status').filter({ hasText: 'deleted' })
  await expect(result).toContainText('2 deleted, 1 failed, 0 need verification, 1 already deleted.')
  await expect(result.getByRole('listitem')).toHaveText(['CleanupPolicy05: no longer an unattached cleanup candidate'])
  await expect(dialog).toHaveCount(0)
  // Focus lands on the result region or the still-enabled trigger, never on the document body.
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false)
  const path = (index: number) => `/admin/ui/policies/${policySummaryFixture(index).id}`
  expect(state.log).toEqual([
    'GET /admin/ui/policies',
    `GET ${path(1)}`, `DELETE ${path(1)}`,
    `GET ${path(3)}`,
    `GET ${path(5)}`,
    `GET ${path(7)}`, `DELETE ${path(7)}`,
    'GET /admin/ui/policies',
  ])
  // Nothing continues by itself: the failed policy stays selected and no further request arrives.
  await expect(page.getByRole('button', { name: 'Delete selected (1)' })).toBeVisible()
  await page.waitForTimeout(300)
  expect(state.log).toHaveLength(8)
  state.verify()
})

test('US3-1/FR-035: keyboard focus stays on the confirm control while progress is held, then lands on the result region or the enabled trigger', async ({ page }) => {
  const state = await mockPolicyCleanup(page, rows, null, { holdDelete: new Set([policySummaryFixture(1).id]), recheckGone: new Set([policySummaryFixture(3).id]) })
  await openPolicies(page)
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  const trigger = page.getByRole('button', { name: 'Delete selected (4)' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  const confirm = dialog.getByRole('button', { name: 'Delete 4 policies' })
  await confirm.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('status')).toHaveText('Deleting 1 of 4', { timeout: 1_000 })
  const applying = dialog.getByRole('button', { name: 'Applying...' })
  await expect(applying).toBeFocused()
  // A second activation while the run is held starts nothing.
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  await expect(applying).toBeFocused()
  const path = (index: number) => `/admin/ui/policies/${policySummaryFixture(index).id}`
  await expect.poll(() => state.log).toEqual(['GET /admin/ui/policies', `GET ${path(1)}`, `DELETE ${path(1)}`])
  state.gate.resolve()
  const result = page.getByRole('status').filter({ hasText: 'deleted' })
  await expect(result).toContainText('3 deleted, 0 failed, 0 need verification, 1 already deleted.')
  await expect(dialog).toHaveCount(0)
  // Nothing stays selected, so the trigger is disabled: focus must be on the result region.
  await expect(result).toBeFocused()
  state.verify()
})

test('FR-038: leaving the page while the first recheck read is in flight sends no delete and no later item', async ({ page }) => {
  const state = await mockPolicyCleanup(page, rows, null, { holdRead: new Set([policySummaryFixture(1).id]) })
  await openPolicies(page)
  await page.getByRole('button', { name: 'Select unattached on this page' }).click()
  await page.getByRole('button', { name: 'Delete selected (4)' }).click()
  await page.getByRole('alertdialog', { name: 'Delete unattached policies' }).getByRole('button', { name: 'Delete 4 policies' }).click()
  const path = (index: number) => `/admin/ui/policies/${policySummaryFixture(index).id}`
  await expect.poll(() => state.log).toEqual(['GET /admin/ui/policies', `GET ${path(1)}`])
  await page.goBack()
  await expect(page).toHaveURL(/\/admin\/ui\/$/)
  state.gate.resolve()
  await page.waitForTimeout(350)
  expect(state.log).toEqual(['GET /admin/ui/policies', `GET ${path(1)}`])
  state.verify()
})

test('009 US4: selection survives paging; one confirmation; ids sent equal ids selected in selection order; no read of off-page policies before the run', async ({ page }) => {
  const verify = await mockControlApi(page)
  const first = [policySummaryFixture(1), policySummaryFixture(2), policySummaryFixture(3, { credential_attachment_count: 1 })]
  const second = [policySummaryFixture(11), policySummaryFixture(12)]
  const all = [...first, ...second]
  const cursor = '00000000-0000-4000-8000-000000000777'
  const log: string[] = []
  const deleted = new Set<string>()
  await page.route('**/admin/ui/policies**', route => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.fallback()
    const url = new URL(request.url())
    log.push(`${request.method()} ${url.pathname}${url.search}`)
    if (url.pathname === '/admin/ui/policies') {
      const rows = url.searchParams.get('after_id') === cursor ? second : first
      return route.fulfill({ json: { items: rows.filter(row => !deleted.has(row.id)), next_after_id: rows === first ? cursor : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
    }
    const row = all.find(candidate => url.pathname === `/admin/ui/policies/${candidate.id}`)!
    if (request.method() === 'GET') return route.fulfill({ json: { policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: token(row) } satisfies components['schemas']['AdminPolicyDetail'] })
    deleted.add(row.id)
    return route.fulfill({ json: { changed: true, deleted: true, detail: null } satisfies components['schemas']['AdminPolicyMutationResult'] })
  })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('checkbox', { name: `Select ${first[1].name} for cleanup` }).check()
  await page.getByRole('checkbox', { name: `Select ${first[0].name} for cleanup` }).check()
  await page.getByRole('button', { name: 'Next policy page' }).click()
  await expect(page.getByText('Page 2')).toBeVisible()
  await page.getByRole('checkbox', { name: `Select ${second[1].name} for cleanup` }).check()
  await expect(page.getByRole('button', { name: 'Delete selected (3)' })).toBeVisible()
  const selected = page.getByRole('region', { name: 'Selected' })
  await expect(selected.getByText('3 selected, limit 20 per run')).toBeVisible()
  await expect(selected.getByRole('listitem')).toHaveText([new RegExp(`^${first[1].name}.*not on this page`), new RegExp(`^${first[0].name}.*not on this page`), new RegExp(`^${second[1].name}`)])
  await expect(selected.getByText('not on this page')).toHaveCount(2)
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
  expect(log.filter(entry => !entry.startsWith('GET /admin/ui/policies?'))).toEqual([]) // no read of any policy before the run
  await page.getByRole('button', { name: 'Delete selected (3)' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Delete unattached policies' })
  await expect(dialog.getByText('Each policy is rechecked immediately before it is deleted.')).toBeVisible()
  await expect(dialog.getByRole('listitem')).toHaveText([new RegExp(`^${first[1].name}`), new RegExp(`^${first[0].name}`), new RegExp(`^${second[1].name}`)])
  await dialog.getByRole('button', { name: 'Delete 3 policies' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'deleted' })).toContainText('3 deleted, 0 failed, 0 need verification')
  const mutations = log.filter(entry => !entry.includes('/admin/ui/policies?') && entry !== 'GET /admin/ui/policies/cleanup-summary')
  expect(mutations).toEqual([first[1], first[0], second[1]].flatMap(row => [`GET /admin/ui/policies/${row.id}`, `DELETE /admin/ui/policies/${row.id}`]))
  verify()
})
