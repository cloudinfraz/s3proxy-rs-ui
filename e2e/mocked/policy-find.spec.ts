import { expect, test, type Page } from '@playwright/test'
import type { components } from '../../src/api/schema'
import { mockControlApi, mockPolicyLookup, navigateTo } from './control-fixtures'

// 009 slice 1 (T002, T003): find a policy by exact name. Synthetic data only: seven option pages of
// policies in ascending id order, the wanted "smoke-1215b-b" on page 7 (the owner's case).
type Summary = components['schemas']['AdminPolicySummary']
const timestamp = '2026-12-15T00:00:00Z'
const wantedName = 'smoke-1215b-b'
const identityId = '00000000-0000-4000-8000-000000000a01'
const pad = (value: number) => String(value).padStart(12, '0')
const idFor = (index: number) => `00000000-0000-4000-8000-${pad(index)}`
const summary = (index: number): Summary => ({ id: idFor(index), name: index === 617 ? wantedName : `policy-${String(index).padStart(4, '0')}`, description: null, revision: index === 617 ? 5 : 1, built_in: false, deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: timestamp })
const wanted = summary(617)

function policyPage(afterId: string | null): components['schemas']['AdminPolicyPage'] {
  const page = afterId === null ? 1 : Number(afterId.slice(-12)) / 100 + 1
  const size = page === 7 ? 40 : 100
  return { items: Array.from({ length: size }, (_, offset) => summary((page - 1) * 100 + 1 + offset)), next_after_id: page < 7 ? idFor(page * 100) : null, default_page_size: 100, max_page_size: 200 }
}

/** Mocks the policy list pages, the identity attach endpoints and the lookups; logs every control request in order. */
async function findFixture(page: Page) {
  const verifyControl = await mockControlApi(page)
  const log: string[] = []
  page.on('request', request => {
    if (!['fetch', 'xhr'].includes(request.resourceType())) return
    const url = new URL(request.url())
    if (url.pathname.startsWith('/admin/policies/') || url.pathname.startsWith('/admin/ui/policies') || url.pathname.startsWith('/admin/ui/identities/')) log.push(`${request.method()} ${url.pathname}${url.search}`)
  })
  let attachBody: components['schemas']['ReviewCredentialPolicyRequest'] | null = null
  await page.route(url => url.pathname === '/admin/ui/policies', route => route.request().method() === 'GET'
    ? route.fulfill({ json: policyPage(new URL(route.request().url()).searchParams.get('after_id')) })
    : route.fallback())
  await page.route(url => url.pathname === '/admin/ui/identity-pages', route => route.fulfill({ json: {
    items: [{ credential_id: identityId, s3_access_key: 'find-owner', azure_account: 'fixtureaccount', access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }],
    next_after_id: null, default_page_size: 100, max_page_size: 200,
  } satisfies components['schemas']['IdentityProjectionPage'] }))
  await page.route(url => url.pathname === `/admin/ui/identities/${identityId}/policies`, async route => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: { credential_id: identityId, credential_revision: 3, items: [], next_after_id: null, impact_token: 'a'.repeat(64), default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminIdentityPolicyPage'] })
    expect(request.headers()['x-csrf-token']).toBe('synthetic-csrf')
    attachBody = request.postDataJSON()
    const attachments = [{ policy_id: wanted.id, policy_name: wanted.name, policy_revision: wanted.revision, attached_at: timestamp }]
    return route.fulfill({ json: { changed: true, detail: { credential_id: identityId, credential_revision: 4, attachments, impact_token: 'b'.repeat(64) } } satisfies components['schemas']['AdminIdentityPolicyMutationResult'] })
  })
  await mockPolicyLookup(page, [summary(5), wanted])
  return { log, attachBody: () => attachBody, verify: verifyControl }
}

async function expectMemoryOnly(page: Page) {
  expect(page.url()).not.toContain(wantedName)
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toEqual({ local: [], session: [], fits: true })
}

test('SC-101: an operator finds a policy on option page 7 by exact name and attaches it to an identity by keyboard', async ({ page }) => {
  const state = await findFixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(identityId)
  await expect(region.getByText('Policies 1–100, ordered by id (not by name). More on the next page.')).toBeVisible()
  await expect(region.getByLabel('Managed policy').locator('option').first()).toHaveText('Select policy (this page)')
  await expect(region.getByRole('button', { name: 'Next policy options page' })).toBeEnabled()

  // Keyboard only: Tab from the identity select reaches the finder.
  const finder = region.getByLabel('Find policy by exact name')
  await region.getByRole('combobox').first().focus()
  for (let step = 0; step < 12 && !(await finder.evaluate(element => element === document.activeElement)); step += 1) await page.keyboard.press('Tab')
  await expect(finder).toBeFocused()
  const before = state.log.length
  await page.keyboard.type(wantedName)
  await page.keyboard.press('Enter')
  await expect(region.getByText(`Policy "${wantedName}" found and selected. Review the attachment.`)).toBeVisible()
  await expect(region.getByLabel('Managed policy')).toHaveValue(wanted.id)
  const review = region.getByRole('button', { name: 'Review attachment' })
  await expect(review).toBeFocused()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
  await expect(dialog).toContainText(wantedName)
  expect(state.log.slice(before)).toEqual([
    `GET /admin/policies/${wantedName}`,
    `GET /admin/ui/policies/${wanted.id}`,
    `GET /admin/ui/identities/${identityId}/policies?limit=100`,
  ])
  await dialog.getByRole('button', { name: 'Attach policy' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.attachBody()).toEqual({ expected_impact_token: 'a'.repeat(64), expected_credential_revision: 3, policy: { policy_id: wanted.id, expected_policy_revision: 5 } })
  // Page 1 only (the shared list key refetches it on mount and after the attach); never a later option page.
  const listRequests = state.log.filter(entry => entry.startsWith('GET /admin/ui/policies?'))
  expect(listRequests.length).toBeGreaterThan(0)
  expect(new Set(listRequests)).toEqual(new Set(['GET /admin/ui/policies?limit=100']))
  await expectMemoryOnly(page)
  state.verify()
})

test('US1-3 and US1-1: Managed policies reports a missing name, then opens a policy from page 7 without requesting a list page', async ({ page }) => {
  const state = await findFixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  const finder = page.getByLabel('Find policy by exact name')
  await expect(page.getByRole('button', { name: 'View policy-0001' })).toBeVisible()
  const before = state.log.length
  await finder.fill('Smoke-1215B-B')
  await finder.press('Enter')
  await expect(page.getByText('No policy is named "Smoke-1215B-B". The match is exact.')).toBeVisible()
  await expect(finder).toBeFocused()
  await finder.fill(wantedName)
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(page.getByRole('dialog', { name: wantedName })).toBeVisible()
  await expect(page.getByRole('dialog', { name: wantedName })).toContainText(wanted.id)
  expect(state.log.slice(before)).toEqual([
    'GET /admin/policies/Smoke-1215B-B',
    `GET /admin/policies/${wantedName}`,
    `GET /admin/ui/policies/${wanted.id}`,
  ])
  await expectMemoryOnly(page)
  state.verify()
})

test('the attach uses the revision just found when the found policy is also on the shown option page with an older revision', async ({ page }) => {
  const state = await findFixture(page)
  const fresh = { ...summary(5), revision: 9 }
  await mockPolicyLookup(page, [fresh])
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(identityId)
  await expect(region.getByLabel('Managed policy').locator('option', { hasText: fresh.name })).toHaveCount(1)
  const finder = region.getByLabel('Find policy by exact name')
  await finder.fill(fresh.name)
  await finder.press('Enter')
  await expect(region.getByLabel('Managed policy')).toHaveValue(fresh.id)
  await region.getByRole('button', { name: 'Review attachment' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
  await expect(dialog.locator('dt', { hasText: 'Policy revision' }).locator('xpath=following-sibling::dd[1]')).toHaveText('9')
  await dialog.getByRole('button', { name: 'Attach policy' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.attachBody()?.policy).toEqual({ policy_id: fresh.id, expected_policy_revision: 9 })
  state.verify()
})

test('a manual pick back to the found id after picking another policy attaches the option page revision', async ({ page }) => {
  const state = await findFixture(page)
  const fresh = { ...summary(5), revision: 9 }
  await mockPolicyLookup(page, [fresh])
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(identityId)
  const picker = region.getByLabel('Managed policy')
  await expect(picker.locator('option', { hasText: fresh.name })).toHaveCount(1)
  const finder = region.getByLabel('Find policy by exact name')
  await finder.fill(fresh.name)
  await finder.press('Enter')
  await expect(picker).toHaveValue(fresh.id)
  await picker.selectOption(summary(6).id)
  await picker.selectOption(fresh.id)
  await region.getByRole('button', { name: 'Review attachment' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
  await expect(dialog.locator('dt', { hasText: 'Policy revision' }).locator('xpath=following-sibling::dd[1]')).toHaveText('1')
  await dialog.getByRole('button', { name: 'Attach policy' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.attachBody()?.policy).toEqual({ policy_id: fresh.id, expected_policy_revision: 1 })
  state.verify()
})

for (const phase of ['getPolicy', 'getAdminPolicy'] as const) {
  test(`a page change while the find waits on ${phase} drops the late result; the manual choice on the new page is attached`, async ({ page }) => {
    const state = await findFixture(page)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let held = false
    const matcher = phase === 'getPolicy' ? `**/admin/policies/${wantedName}` : `**/admin/ui/policies/${wanted.id}`
    await page.route(matcher, async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      held = true
      await gate
      try { await route.fallback() } catch { /* the browser aborted the request */ }
    })
    await page.goto('/admin/ui/')
    await navigateTo(page, 'Policies')
    await page.getByRole('tab', { name: 'Identity attachments' }).click()
    const region = page.getByRole('region', { name: 'Identity attachments' })
    await region.getByRole('combobox').first().selectOption(identityId)
    const picker = region.getByLabel('Managed policy')
    await expect(region.getByText('Policies 1–100, ordered by id (not by name). More on the next page.')).toBeVisible()
    const finder = region.getByLabel('Find policy by exact name')
    await finder.fill(wantedName)
    await finder.press('Enter')
    await expect.poll(() => held).toBe(true)
    await region.getByRole('button', { name: 'Next policy options page' }).click()
    await expect(region.getByText('Policies 101–200, ordered by id (not by name). More on the next page.')).toBeVisible()
    const manual = summary(105)
    await picker.selectOption(manual.id)
    release()
    await page.waitForTimeout(300)
    await expect(picker).toHaveValue(manual.id)
    await expect(picker.locator('option', { hasText: `${wantedName} (chosen)` })).toHaveCount(0)
    await region.getByRole('button', { name: 'Review attachment' }).click()
    const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
    await expect(dialog).toContainText(manual.name)
    await dialog.getByRole('button', { name: 'Attach policy' }).click()
    await expect(dialog).toHaveCount(0)
    expect(state.attachBody()?.policy).toEqual({ policy_id: manual.id, expected_policy_revision: manual.revision })
    state.verify()
  })
}

test('009 T008: a policy chosen on page 1 stays chosen and visible while paging the options, and is the one attached', async ({ page }) => {
  const state = await findFixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(identityId)
  const picker = region.getByLabel('Managed policy')
  const chosen = summary(5)
  await picker.selectOption(chosen.id)
  await region.getByRole('button', { name: 'Next policy options page' }).click()
  await expect(region.getByText('Policies 101–200, ordered by id (not by name). More on the next page.')).toBeVisible()
  await expect(picker).toHaveValue(chosen.id)
  await expect(picker.locator('option', { hasText: `${chosen.name} (chosen)` })).toHaveCount(1)
  await region.getByRole('button', { name: 'Review attachment' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
  await expect(dialog).toContainText(chosen.name)
  await dialog.getByRole('button', { name: 'Attach policy' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.attachBody()?.policy).toEqual({ policy_id: chosen.id, expected_policy_revision: chosen.revision })
  state.verify()
})

// T013 (#240, 009 US5): "Search policies by name" on Managed policies, in a real browser with the real request serialization.
// Synthetic data: 130 "Search-NNN" policies (every 10th attached to an identity) and "other-policy", pages of 100 by lower-case name.
const searchRows: Summary[] = [
  ...Array.from({ length: 130 }, (_, index) => ({ ...summary(2000 + index + 1), name: `Search-${String(index + 1).padStart(3, '0')}`, credential_attachment_count: (index + 1) % 10 === 0 ? 1 : 0 })),
  { ...summary(1), name: 'other-policy' },
]

async function searchFixture(page: Page, options: { vanishCursor?: boolean } = {}) {
  const verifyControl = await mockControlApi(page)
  const lists: URLSearchParams[] = []
  await page.route('**/admin/ui/policies/cleanup-summary', route => route.fulfill({ json: { unattached_deletable_count: 7, truncated: false, count_limit: 10000, evaluated_at: '2026-12-15T14:02:00Z' } satisfies components['schemas']['AdminPolicyCleanupSummary'] }))
  await page.route(url => url.pathname === '/admin/ui/policies', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const query = new URL(route.request().url()).searchParams
    lists.push(query)
    const prefix = query.get('name_prefix')?.toLowerCase()
    if (prefix === undefined) return route.fulfill({ json: { items: [searchRows.at(-1)!], next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
    const matching = searchRows.filter(row => row.name.toLowerCase().startsWith(prefix)).filter(row => !query.has('attachment_state') || row.credential_attachment_count === 0)
    const cursor = query.get('after_id')
    if (cursor && options.vanishCursor) return route.fulfill({ status: 409, json: { code: 'Conflict', message: 'The cursor row no longer exists' } })
    const from = cursor ? matching.findIndex(row => row.id === cursor) + 1 : 0
    const items = matching.slice(from, from + 100)
    return route.fulfill({ json: { items, next_after_id: from + 100 < matching.length ? items.at(-1)!.id : null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
  })
  return { lists, verify: verifyControl }
}

test('T013 US5-1..3: typing searches after the idle time, Enter at once, pages with the cursor, composes with Unattached only, keeps the selection', async ({ page }) => {
  const state = await searchFixture(page)
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByText('other-policy')).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100'])
  await page.getByLabel('Select other-policy for cleanup').check()

  const field = page.getByLabel('Search policies by name')
  await field.focus()
  await page.keyboard.type('search-0')
  await expect(page.getByText('Policies whose name starts with "search-0"', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Select Search-001 for cleanup')).toBeVisible()
  expect(state.lists.map(query => query.toString())).toEqual(['limit=100', 'limit=100&name_prefix=search-0'])
  await expect(page.getByText('Ordered by name, ignoring upper and lower case, then by id.')).toBeVisible()

  await field.fill('Search')
  await field.press('Enter')
  await expect(page.getByText('Page 1')).toBeVisible()
  await expect(page.getByLabel('Select Search-099 for cleanup')).toBeVisible()
  await page.getByRole('button', { name: 'Next policy page' }).click()
  await expect(page.getByLabel('Select Search-101 for cleanup')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe(`limit=100&after_id=${searchRows[99].id}&name_prefix=Search`)
  await expect(page.getByRole('button', { name: 'Delete selected (1)' })).toBeVisible()

  await page.getByRole('group', { name: 'Managed policy view' }).getByRole('button', { name: 'Unattached only' }).click()
  await expect(page.getByLabel('Select Search-001 for cleanup')).toBeVisible()
  expect(state.lists.at(-1)!.toString()).toBe('limit=100&attachment_state=unattached_deletable&name_prefix=Search')
  await expect(page.getByLabel('Select Search-010 for cleanup')).toHaveCount(0)
  await expect(page.getByText('Page 1')).toBeVisible()

  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(field).toBeFocused()
  expect(await page.evaluate(() => ({ url: location.href, local: Object.keys(localStorage), session: Object.keys(sessionStorage), fits: document.documentElement.scrollWidth <= window.innerWidth }))).toMatchObject({ local: [], session: [], fits: true })
  expect(page.url()).not.toContain('Search')
  state.verify()
})

test('T013 US5-7 and 409: an invalid term sends nothing, no match is said politely, a vanished cursor restarts at page 1 once', async ({ page }) => {
  const state = await searchFixture(page, { vanishCursor: true })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await expect(page.getByText('other-policy')).toBeVisible()
  const field = page.getByLabel('Search policies by name')
  await field.fill('no match')
  await field.press('Enter')
  await expect(page.getByText(/^Not searched\./)).toBeVisible()
  expect(state.lists).toHaveLength(1)
  await field.fill('zzz')
  await field.press('Enter')
  await expect(page.getByText('No policy name starts with "zzz".')).toBeVisible()
  await field.fill('search')
  await field.press('Enter')
  await expect(page.getByLabel('Select Search-001 for cleanup')).toBeVisible()
  await page.getByRole('button', { name: 'Next policy page' }).click()
  await expect(page.getByText('The list changed while you were paging, so the search restarted at page 1.')).toBeVisible()
  await expect(page.getByLabel('Select Search-001 for cleanup')).toBeVisible()
  expect(state.lists.map(query => `${query.get('name_prefix')}|${query.get('after_id')}`)).toEqual(['null|null', 'zzz|null', 'search|null', `search|${searchRows[99].id}`, 'search|null'])
  state.verify()
})

// T014 (#241, 009 US5-4/6/7): typeahead in the identity-attach policy picker; real request serialization, no page walking.
async function typeaheadFixture(page: Page, options: { reject?: boolean } = {}) {
  const state = await findFixture(page)
  await page.route(url => url.pathname === '/admin/ui/policies' && url.searchParams.has('name_prefix'), route => {
    const prefix = new URL(route.request().url()).searchParams.get('name_prefix')!.toLowerCase()
    if (options.reject) return route.fulfill({ status: 400, json: { code: 'InvalidRequest', message: 'The request is invalid' } })
    const items = [summary(5), wanted].filter(item => item.name.toLowerCase().startsWith(prefix))
    return route.fulfill({ json: { items, next_after_id: null, default_page_size: 100, max_page_size: 200 } satisfies components['schemas']['AdminPolicyPage'] })
  })
  await page.goto('/admin/ui/')
  await navigateTo(page, 'Policies')
  await page.getByRole('tab', { name: 'Identity attachments' }).click()
  const region = page.getByRole('region', { name: 'Identity attachments' })
  await region.getByRole('combobox').first().selectOption(identityId)
  await expect(region.getByText('Policies 1–100, ordered by id (not by name). More on the next page.')).toBeVisible()
  return { state, region, field: region.getByRole('combobox', { name: 'Search policies by name' }) }
}

test('T014 US5-4: typing in the identity-attach picker sends one prefixed request, the keyboard choice is attached with its revision', async ({ page }) => {
  const { state, region, field } = await typeaheadFixture(page)
  const before = state.log.length
  await field.focus()
  await page.keyboard.type('Smoke-1215')
  await expect(region.getByRole('listbox', { name: 'Search policies by name' }).getByRole('option', { name: wantedName })).toBeVisible()
  expect(state.log.slice(before)).toEqual(['GET /admin/ui/policies?limit=50&name_prefix=Smoke-1215'])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(region.getByLabel('Managed policy')).toHaveValue(wanted.id)
  await expect(field).toBeFocused()
  await expect(region.getByRole('listbox')).toHaveCount(0)
  await region.getByRole('button', { name: 'Review attachment' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm: attach policy' })
  await dialog.getByRole('button', { name: 'Attach policy' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.attachBody()?.policy).toEqual({ policy_id: wanted.id, expected_policy_revision: 5 })
  // No page was walked: only the one search request carries a name_prefix, no list request beyond page 1 appears.
  expect(state.log.filter(entry => entry.includes('name_prefix'))).toHaveLength(1)
  expect(state.log.filter(entry => entry.includes('after_id'))).toEqual([])
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), url: location.href }))).toMatchObject({ local: [], session: [] })
  expect(page.url()).not.toContain('Smoke')
  state.verify()
})

test('T014 US5-7: a 400 is shown for the search, nothing is offered, and Escape clears it', async ({ page }) => {
  const { region, field } = await typeaheadFixture(page, { reject: true })
  await field.fill('smoke')
  await expect(region.locator('.policy-typeahead .search-combobox-status')).toContainText('Search failed.')
  await expect(region.getByRole('listbox')).toHaveCount(0)
  await field.press('Escape')
  await expect(region.locator('.policy-typeahead .search-combobox-status')).toHaveText('')
  await expect(field).toHaveValue('')
})
