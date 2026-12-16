// @vitest-environment jsdom
// US6 (T016 #195): "Unmapped virtual only" view and bounded server total on S3 identities.
// Page-level: real page, real components, real router; only invokeOperation is replaced by the synthetic backend. Synthetic data only.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

import { active, backend, checkedKeys, clickConfirm, confirmRun, deleteSelected, id, identityRow, loaded, renderPage, resetBackend, selectListed, settle } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const summary = (overrides: Record<string, unknown> = {}) => ({ unmapped_virtual_count: 235, truncated: false, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z', ...overrides })
const localTime = (iso: string) => { const date = new Date(iso); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` }
const TOTAL = /unmapped virtual identities, as of/
const viewSelect = () => screen.getByLabelText('View', { selector: 'select' }) as HTMLSelectElement
const chooseView = (value: 'all' | 'direct' | 'unmapped') => fireEvent.change(viewSelect(), { target: { value } })
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
const previous = () => fireEvent.click(screen.getByRole('button', { name: 'Previous identity page' }))
const lists = () => backend.of('listIdentityProjectionPage').map(call => call.query)
const counts = () => backend.of('getAdminIdentityCleanupSummary')
const filtered = { limit: 100, after_id: undefined, access_mode: undefined, mapping_state: 'unmapped_virtual' }
const key = (n: number) => `KEY${String(n).padStart(3, '0')}`

/** All view: 3 rows, 2 candidates. Filtered view: three server pages; page 1 also has a stale row that now has a mapping. */
function seed() {
  backend.page(null, [identityRow(1), active(2), identityRow(3)], null)
  backend.unmapped(null, [identityRow(11), identityRow(12), identityRow(13, { virtual_bucket_count: 2 }), identityRow(14)], id(100))
  backend.unmapped(id(100), [identityRow(111), identityRow(112), identityRow(113)], id(200))
  backend.unmapped(id(200), [identityRow(211), identityRow(212)], null)
}
async function go(direction: typeof next) {
  const name = direction === next ? 'Next identity page' : 'Previous identity page'
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  direction()
}

describe('characterization: the old views are unchanged (MNC-I1, MNC-I3)', () => {
  it('the All view sends no mapping_state, no count and has no total', async () => {
    seed()
    renderPage()
    await loaded()
    expect(lists()).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }])
    expect(counts()).toEqual([])
    expect(screen.queryByText(TOTAL)).toBeNull()
  })

  it('the Direct view still sends access_mode=direct only', async () => {
    seed()
    renderPage()
    await loaded()
    chooseView('direct')
    await screen.findByRole('heading', { name: 'Direct mappings' })
    expect(lists().at(-1)).toEqual({ limit: 100, after_id: undefined, access_mode: 'direct' })
    expect(counts()).toEqual([])
  })
})

describe('US6-1: the "Unmapped virtual only" view', () => {
  it('offers the view as a third option of the existing View control', async () => {
    seed()
    renderPage()
    await loaded()
    expect(Array.from(viewSelect().options).map(option => option.textContent)).toEqual(['All identities', 'Direct mappings', 'Unmapped virtual only'])
  })

  it('sends exactly one mapping_state=unmapped_virtual and no access_mode, from the first page, and opens from the URL', async () => {
    seed()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    expect(lists()).toEqual([filtered])
    expect(viewSelect().value).toBe('unmapped')
    expect(screen.getByRole('heading', { name: 'S3 identities' })).toBeTruthy()
  })

  it('pages with its own cursor history and returns to the first page of each view on a switch', async () => {
    seed()
    renderPage()
    await loaded()
    chooseView('unmapped')
    await screen.findAllByText(key(11))
    await go(next)
    await screen.findByText(key(111))
    await go(next)
    await screen.findByText(key(211))
    expect(screen.getByText('Page 3')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next identity page' }) as HTMLButtonElement).disabled).toBe(true)
    await go(previous)
    await screen.findByText(key(111))
    expect(lists().slice(1)).toEqual([filtered, { ...filtered, after_id: id(100) }, { ...filtered, after_id: id(200) }, { ...filtered, after_id: id(100) }])
    chooseView('all')
    await screen.findByText(key(3))
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toEqual({ limit: 100, after_id: undefined, access_mode: undefined })
    chooseView('unmapped')
    await screen.findAllByText(key(11))
    expect(screen.getByText('Page 1')).toBeTruthy()
    // FR-063: only opened pages were requested; nothing walked ahead.
    expect(lists().every(query => [undefined, id(100), id(200)].includes(query?.after_id as string | undefined))).toBe(true)
  })

  it('applies the client predicate to every filtered row: a stale row with a mapping is never selectable', async () => {
    seed()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    expect(screen.getByText(key(13))).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: `Select ${key(13)} for cleanup` })).toBeNull()
    selectListed()
    expect(checkedKeys()).toEqual([key(11), key(12), key(14)])
  })

  it('does not reuse filtered rows in the All view (own query key)', async () => {
    seed()
    renderPage()
    await loaded()
    chooseView('unmapped')
    await screen.findAllByText(key(11))
    chooseView('all')
    await screen.findByText(key(3))
    expect(screen.queryByText(key(11))).toBeNull()
  })

  it.each([400, 403, 503])('shows HTTP %s as an error of the filtered view, never falls back to an unfiltered list, and can switch back to All', async status => {
    seed()
    backend.unmappedListStatus = status
    renderPage()
    await loaded()
    chooseView('unmapped')
    await screen.findByRole('alert')
    expect(screen.queryByText(key(1))).toBeNull()
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(lists().filter(query => query?.mapping_state === undefined)).toHaveLength(1)
    chooseView('all')
    await screen.findByText(key(3))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('US6-1: selection, view change and runs (destructive path)', () => {
  const selected = () => within(screen.getByRole('region', { name: 'Selected' }))

  it('a view change clears the selection, off-page items included, and sends nothing; a page change in the filtered view keeps it', async () => {
    seed()
    renderPage()
    await loaded()
    selectListed()
    expect(deleteSelected(2)).toBeTruthy()
    chooseView('unmapped')
    await screen.findAllByText(key(11))
    expect(deleteSelected(0).disabled).toBe(true)
    selectListed()
    await go(next)
    await screen.findByText(key(111))
    expect(deleteSelected(3)).toBeTruthy()
    expect(selected().getAllByText('not on this page')).toHaveLength(3)
    chooseView('all')
    await screen.findByText(key(3))
    expect(deleteSelected(0).disabled).toBe(true)
    expect(screen.queryByText('not on this page')).toBeNull()
    expect(backend.reviewCalls()).toEqual([])
    expect(backend.deletes()).toEqual([])
  })

  it('a view change closes an open confirmation without sending', async () => {
    seed()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    selectListed()
    fireEvent.click(deleteSelected(3))
    await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    chooseView('all')
    await screen.findByText(key(3))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(backend.deletes()).toEqual([])
  })

  it('deletes exactly the selected and confirmed ids, restarts at the first filtered page, updates the total and never continues', async () => {
    seed()
    backend.summary = () => summary({ unmapped_virtual_count: 9 - backend.deletes().length })
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    await screen.findByText(`9 unmapped virtual identities, as of ${localTime('2026-12-16T10:00:00Z')}`)
    await go(next)
    await screen.findByText(key(111))
    selectListed()
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${key(112)} for cleanup` }))
    expect(checkedKeys()).toEqual([key(111), key(113)])
    const calls = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(calls)).toEqual([`GET ${id(111)}`, `GET ${id(113)}`, `DELETE ${id(111)}`, `DELETE ${id(113)}`])
    expect(backend.reviewedBodies).toEqual([{ expected_impact_token: backend.tokenOf(id(111)) }, { expected_impact_token: backend.tokenOf(id(113)) }])
    expect(backend.deletes()).toEqual([key(111), key(113)])
    expect(backend.legacyDeletes()).toEqual([])
    await screen.findAllByText(key(11))
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toEqual(filtered)
    await screen.findByText(`7 unmapped virtual identities, as of ${localTime('2026-12-16T10:00:00Z')}`)
    expect(counts()).toHaveLength(2)
    expect(deleteSelected(0).disabled).toBe(true)
    await settle()
    expect(backend.deletes()).toHaveLength(2)
    selectListed()
    fireEvent.click(deleteSelected(3))
    await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    expect(backend.deletes()).toHaveLength(2)
  })

  it('failed items stay selected and the view still restarts at its first page', async () => {
    seed()
    backend.deleteOutcome.set(key(12), '500')
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    selectListed()
    await confirmRun(3)
    await screen.findByText('2 deleted, 1 failed, 0 need verification.')
    expect(checkedKeys()).toEqual([key(12)])
    expect(screen.getByText('Page 1')).toBeTruthy()
  })

  it('refresh in the filtered view refetches the open page and the count only', async () => {
    seed()
    backend.summary = () => summary()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    await screen.findByText(TOTAL)
    await go(next)
    await screen.findByText(key(111))
    const before = { lists: lists().length, counts: counts().length, all: backend.calls.length }
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(counts().length).toBe(before.counts + 1))
    await waitFor(() => expect(lists().length).toBe(before.lists + 1))
    expect(lists().at(-1)).toEqual({ ...filtered, after_id: id(100) })
    expect(screen.getByText('Page 2')).toBeTruthy()
    expect(backend.calls.slice(before.all).map(call => call.operation).sort()).toEqual(['getAdminIdentityCleanupSummary', 'listIdentityProjectionPage'])
  })

  it('a selection survives a refresh in the filtered view', async () => {
    seed()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    selectListed()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await settle()
    expect(checkedKeys()).toEqual([key(11), key(12), key(14)])
  })
})

describe('US6-1, US6-2: server total', () => {
  it('shows an exact count with its "as of" time when truncated is false, and keeps the page summary', async () => {
    seed()
    backend.summary = () => summary({ unmapped_virtual_count: 137, evaluated_at: '2026-12-16T09:41:00Z' })
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    expect(await screen.findByText(`137 unmapped virtual identities, as of ${localTime('2026-12-16T09:41:00Z')}`)).toBeTruthy()
    expect(counts()).toHaveLength(1)
    expect(counts()[0].query).toBeUndefined()
    expect(screen.getByText('3 cleanup candidates of 4 identities on this page')).toBeTruthy()
  })

  it('shows a truncated count as "10000+", never as exact, with accessible text "more than 10000" and no run estimate', async () => {
    seed()
    backend.summary = () => summary({ unmapped_virtual_count: 10000, truncated: true })
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    const total = await screen.findByText(TOTAL)
    expect(total.textContent).toBe(`10000+more than 10000 unmapped virtual identities, as of ${localTime('2026-12-16T10:00:00Z')}`)
    expect(within(total).getByText('10000+').getAttribute('aria-hidden')).toBe('true')
    expect(within(total).getByText('more than 10000').className).toBe('visually-hidden')
    const text = document.body.textContent!
    expect(text.match(/10000/g)).toHaveLength(2)
    expect(text).not.toMatch(/runs\b|remaining/i)
  })

  it('reads count_limit from the response instead of hard-coding it', async () => {
    seed()
    backend.summary = () => summary({ unmapped_virtual_count: 5000, truncated: true, count_limit: 5000 })
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    const total = await screen.findByText(TOTAL)
    expect(within(total).getByText('5000+')).toBeTruthy()
    expect(within(total).getByText('more than 5000')).toBeTruthy()
  })

  const laterFailures: Array<[string, () => unknown]> = [
    ['HTTP 500', () => { throw new ApiError(500, 'server error') }],
    ['an invalid response', () => summary({ unmapped_virtual_count: 10001 })],
  ]
  it.each(laterFailures)('drops the previous total when a refresh of the count ends with %s, keeping the page-scoped view usable', async (_, failure) => {
    seed()
    let answer: () => unknown = () => summary({ unmapped_virtual_count: 137 })
    backend.summary = () => answer()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    await screen.findByText(`137 unmapped virtual identities, as of ${localTime('2026-12-16T10:00:00Z')}`)
    answer = failure
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(counts()).toHaveLength(2))
    await waitFor(() => expect(screen.queryByText(TOTAL)).toBeNull())
    expect(document.body.textContent).not.toMatch(/137/)
    expect(screen.queryByRole('alert')).toBeNull()
    selectListed()
    expect(deleteSelected(3)).toBeTruthy()
    fireEvent.click(deleteSelected(3))
    expect(await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })).toBeTruthy()
    expect(backend.deletes()).toEqual([])
  })

  const fallbacks: Array<[string, () => unknown]> = [
    ['400', () => { throw new ApiError(400, 'unknown parameter') }],
    ['403', () => { throw new ApiError(403, 'forbidden') }],
    ['404', () => { throw new ApiError(404, 'not found') }],
    ['500', () => { throw new ApiError(500, 'server error') }],
    ['503', () => { throw new ApiError(503, 'unavailable') }],
    ['an invalid response', () => { throw new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response') }],
    ['a count above the limit', () => summary({ unmapped_virtual_count: 10001 })],
    ['a missing truncated flag', () => { const { truncated: _, ...rest } = summary(); return rest }],
    ['an invalid evaluated_at', () => summary({ evaluated_at: 'not a time' })],
  ]
  it.each(fallbacks)('falls back to the page-scoped view on %s, without a cross-page number, a blocking error or a lost selection', async (_, answer) => {
    seed()
    backend.summary = answer
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    await waitFor(() => expect(counts()).toHaveLength(1))
    await settle()
    expect(screen.queryByText(TOTAL)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toMatch(/10001|235|10000/)
    expect(screen.getByText('3 cleanup candidates of 4 identities on this page')).toBeTruthy()
    selectListed()
    expect(deleteSelected(3)).toBeTruthy()
  })

  it('never uses the readiness candidate as a count and reads no other count operation', async () => {
    seed()
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 0 }))
    backend.summary = () => summary({ unmapped_virtual_count: 42 })
    renderPage(`/?mode=unmapped&finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    await screen.findAllByText(key(11))
    await screen.findByText(/^42 unmapped virtual identities/)
    expect(new Set(backend.calls.map(call => call.operation))).toEqual(new Set(['listIdentityProjectionPage', 'getIdentityProjection', 'getAdminIdentityCleanupSummary', 'listBackendOptions', 'getCapabilities']))
    expect(screen.getByText('Readiness candidate:')).toBeTruthy()
  })

  it('is not shown, and not requested, outside the filtered view', async () => {
    seed()
    backend.summary = () => summary()
    renderPage()
    await loaded()
    chooseView('direct')
    await screen.findByRole('heading', { name: 'Direct mappings' })
    expect(counts()).toEqual([])
    expect(screen.queryByText(TOTAL)).toBeNull()
  })
})

describe('FR-063: the pinned contract decides', () => {
  it('a confirmed delete of an unmapped identity sends only the reviewed operations', async () => {
    seed()
    renderPage('/?mode=unmapped')
    await screen.findAllByText(key(11))
    selectListed()
    fireEvent.click(deleteSelected(3))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await clickConfirm(open, 'Delete 3 identities')
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    const operations = new Set(backend.calls.map(call => call.operation))
    expect(operations.has('deleteCredential')).toBe(false)
    expect(operations.has('deleteReviewedAdminIdentity')).toBe(true)
  })
})
