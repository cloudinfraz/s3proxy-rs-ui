// @vitest-environment jsdom
// US4 (T011 #190, T012 #191): "Unattached only" view and server total on Managed policies.
// Page-level: real components, real interactions, API mocked only at invokeOperation. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { allPages, cleanupSummary, localTime, unattachedPages, unattachedTotal } from './ManagedPolicies.unattached.fixtures'
import { policyKeys, type PolicySummary } from './policy-state'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Query = { limit?: number; after_id?: string; attachment_state?: string }
type Input = { parameters?: { path?: Record<string, string>; query?: Query }; body?: unknown }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>

type World = {
  all: ReturnType<typeof allPages>
  unattached: ReturnType<typeof unattachedPages>
  deleted: Set<string>
  /** answer of the filtered list; an Error is thrown */
  filteredError?: Error
  /** answer of the count; a function result or a thrown Error */
  summary: () => unknown
}
let world: World
const calls: Array<{ op: string; id?: string; query?: Query; body?: unknown }> = []

function install(overrides: Partial<World> = {}) {
  world = { all: allPages(), unattached: unattachedPages(), deleted: new Set(), summary: () => cleanupSummary({ unattached_deletable_count: unattachedTotal - world.deleted.size }), ...overrides }
  calls.length = 0
  api.mockImplementation(async (op, input) => {
    const id = input?.parameters?.path?.policy_id
    calls.push({ op, id, query: input?.parameters?.query, body: input?.body })
    if (op === 'listAdminPolicies') {
      const query = input?.parameters?.query ?? {}
      if (query.attachment_state !== undefined && world.filteredError) throw world.filteredError
      const pages = query.attachment_state === 'unattached_deletable' ? world.unattached : world.all
      const current = pages[query.after_id ?? '']
      return { ...current, items: current.items.filter(row => !world.deleted.has(row.id)) } as never
    }
    if (op === 'getAdminPolicyCleanupSummary') return world.summary() as never
    if (op === 'getAdminPolicy') {
      const row = [...Object.values(world.unattached), ...Object.values(world.all)].flatMap(current => current.items).find(item => item.id === id)!
      return { policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: `fresh-${id}` } as never
    }
    if (op === 'deleteReviewedAdminPolicy') { world.deleted.add(id!); return { detail: null } as never }
    throw new Error(`unexpected request ${op}`)
  })
}

let client: QueryClient
function renderView() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
}
const lists = () => calls.filter(call => call.op === 'listAdminPolicies')
const counts = () => calls.filter(call => call.op === 'getAdminPolicyCleanupSummary')
const mutations = () => calls.filter(call => call.op === 'getAdminPolicy' || call.op === 'deleteReviewedAdminPolicy')
const viewButton = (name: 'All' | 'Unattached only') => within(screen.getByRole('group', { name: 'Managed policy view' })).getByRole('button', { name })
const checkboxNames = () => screen.queryAllByRole('checkbox').map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
const checked = () => screen.queryAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked).map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
const filtered = { limit: 100, after_id: undefined, attachment_state: 'unattached_deletable' }
const TOTAL = /unattached policies, as of/
async function showUnattached() {
  await screen.findByText('Unattached007')
  fireEvent.click(viewButton('Unattached only'))
  await screen.findByText('Free001')
}
async function go(name: 'Next policy page' | 'Previous policy page') {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}
async function confirm(count: number) {
  fireEvent.click(screen.getByRole('button', { name: `Delete selected (${count})` }))
  fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })).getByRole('button', { name: `Delete ${count} policies` }))
}
const pad = (value: number) => String(value).padStart(3, '0')

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('US4-1, US4-6: the "Unattached only" view (T011)', () => {
  it('starts in "All" with the unchanged request and no count request', async () => {
    install()
    renderView()
    await screen.findByText('Unattached007')
    expect(viewButton('All').getAttribute('aria-pressed')).toBe('true')
    expect(viewButton('Unattached only').getAttribute('aria-pressed')).toBe('false')
    expect(lists().map(call => call.query)).toEqual([{ limit: 100, after_id: undefined }])
    expect(counts()).toEqual([])
    expect(screen.queryByText(TOTAL)).toBeNull()
  })

  it('sends exactly one attachment_state=unattached_deletable and no other new parameter, from the first page', async () => {
    install()
    renderView()
    await showUnattached()
    expect(viewButton('Unattached only').getAttribute('aria-pressed')).toBe('true')
    expect(lists().map(call => call.query)).toEqual([{ limit: 100, after_id: undefined }, filtered])
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(screen.queryByText('Unattached007')).toBeNull()
  })

  it('pages with its own cursor history and returns to the first page of each view on a switch', async () => {
    install()
    renderView()
    await screen.findByText('Unattached007')
    await go('Next policy page')
    await screen.findByText('Tail001')
    expect(screen.getByText('Page 2')).toBeTruthy()

    fireEvent.click(viewButton('Unattached only'))
    await screen.findByText('Free001')
    expect(screen.getByText('Page 1')).toBeTruthy()
    await go('Next policy page')
    await screen.findByText('Free101')
    await go('Next policy page')
    await screen.findByText('Free237')
    expect(screen.getByText('Page 3')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next policy page' }) as HTMLButtonElement).disabled).toBe(true)
    expect(lists().slice(1).map(call => call.query)).toEqual([
      { limit: 100, after_id: 'mixed-100' },
      filtered,
      { ...filtered, after_id: 'free-098' },
      { ...filtered, after_id: 'free-200' },
    ])

    fireEvent.click(viewButton('All'))
    await screen.findByText('Unattached007')
    expect(screen.getByText('Page 1')).toBeTruthy()
    fireEvent.click(viewButton('Unattached only'))
    await screen.findByText('Free001')
    expect(screen.getByText('Page 1')).toBeTruthy()
    // FR-083: only pages the operator opened were ever requested; nothing walked ahead.
    expect(lists().every(call => [undefined, 'mixed-100', 'free-098', 'free-200'].includes(call.query?.after_id))).toBe(true)
  })

  it('applies the client predicate to every filtered row: a stale attached or built-in row is never selectable', async () => {
    install()
    renderView()
    await showUnattached()
    expect(screen.getByText('StaleAttached')).toBeTruthy()
    expect(within(screen.getByText('StaleAttached').closest('tr')!).queryByRole('checkbox')).toBeNull()
    expect(within(screen.getByText('StaleBuiltIn').closest('tr')!).queryByRole('checkbox')).toBeNull()
    expect(checkboxNames()).toHaveLength(98)
    expect(checkboxNames()).not.toContain('StaleAttached')
    expect(screen.getByText('98 unattached of 100 policies on this page')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(checked()).toEqual(Array.from({ length: 20 }, (_, index) => `Free${pad(index + 1)}`))
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
  })

  it('keeps the Identity policies cache untouched: filtered pages live under their own key', async () => {
    install()
    renderView()
    await showUnattached()
    const allPage = client.getQueryData<{ items: PolicySummary[] }>(policyKeys.managedList(null))!
    expect(allPage.items.map(row => row.name)).toContain('Unattached007')
    expect(allPage.items.some(row => row.name.startsWith('Free'))).toBe(false)
    const filteredKeys = client.getQueryCache().findAll().map(query => query.queryKey).filter(key => JSON.stringify(key).includes('unattached'))
    expect(filteredKeys.length).toBeGreaterThan(0)
    expect(filteredKeys.some(key => key[3] === 'list')).toBe(false)
  })

  it('US4-9: a view change clears the selection, also off-page items; a page change in the filtered view keeps it (009; was: cleared on page change)', async () => {
    install()
    renderView()
    await screen.findByText('Unattached007')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    fireEvent.click(viewButton('Unattached only'))
    await screen.findByText('Free001')
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    await go('Next policy page')
    await screen.findByText('Free101')
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    expect(checked()).toEqual([])
    const selected = within(screen.getByRole('region', { name: 'Selected' }))
    expect(selected.getAllByText('not on this page')).toHaveLength(20)
    // Back to All: nothing of the filtered view's selection, off-page or not, is kept or sent.
    fireEvent.click(viewButton('All'))
    await screen.findByText('Unattached007')
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
    expect(screen.queryByText('not on this page')).toBeNull()
    expect(mutations()).toEqual([])
  })

  it('shows a 400 as an error of the filtered view, never falls back to an unfiltered list, and can switch back to "All"', async () => {
    install({ filteredError: new ApiError(400, 'attachment_state is invalid') })
    renderView()
    await screen.findByText('Unattached007')
    fireEvent.click(viewButton('Unattached only'))
    expect((await screen.findByRole('alert')).textContent).toContain('attachment_state is invalid')
    expect(screen.queryByText('Unattached007')).toBeNull()
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(lists().map(call => call.query)).toEqual([{ limit: 100, after_id: undefined }, filtered])
    fireEvent.click(viewButton('All'))
    await screen.findByText('Unattached007')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('US4-3: a run in the filtered view (T011, T012)', () => {
  it('deletes exactly the selected and confirmed ids, restarts at the first filtered page, updates the total and never continues', async () => {
    install()
    renderView()
    await showUnattached()
    await screen.findByText(`${unattachedTotal} unattached policies, as of ${localTime('2026-12-15T14:02:00Z')}`)
    await go('Next policy page')
    await screen.findByText('Free101')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Free105 for cleanup' }))
    const selected = checked()
    expect(selected).toHaveLength(19)
    expect(selected).not.toContain('Free105')
    await confirm(19)
    await screen.findByText('19 deleted, 0 failed, 0 need verification.')

    const ids = selected.map(name => `free-${name.slice(4)}`)
    expect(mutations()).toEqual(ids.flatMap(id => [
      { op: 'getAdminPolicy', id, query: undefined, body: undefined },
      { op: 'deleteReviewedAdminPolicy', id, query: undefined, body: { expected_impact_token: `fresh-${id}` } },
    ]))
    expect([...world.deleted]).toEqual(ids)
    expect(world.deleted.has('free-105')).toBe(false)

    await screen.findByText('Free001')
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)?.query).toEqual(filtered)
    await screen.findByText(`${unattachedTotal - 19} unattached policies, as of ${localTime('2026-12-15T14:02:00Z')}`)
    expect(counts().length).toBe(2)
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
    expect(checked()).toEqual([])

    // No auto-continue: nothing more is sent until a new selection is confirmed.
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(mutations()).toHaveLength(38)
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (20)' }))
    expect(await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })).toBeTruthy()
    expect(mutations()).toHaveLength(38)
  })

  it('refresh in the filtered view refetches the open page and the count only', async () => {
    install()
    renderView()
    await showUnattached()
    await screen.findByText(TOTAL)
    await go('Next policy page')
    await screen.findByText('Free101')
    const before = { lists: lists().length, counts: counts().length }
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(counts().length).toBe(before.counts + 1))
    await waitFor(() => expect(lists().length).toBe(before.lists + 1))
    expect(lists().at(-1)?.query).toEqual({ ...filtered, after_id: 'free-098' })
    expect(screen.getByText('Page 2')).toBeTruthy()
  })
})

describe('US4-2, US4-5: server total (T012)', () => {
  it('shows an exact count with its "as of" time when truncated is false', async () => {
    install({ summary: () => cleanupSummary({ unattached_deletable_count: 137, evaluated_at: '2026-12-15T09:41:00Z' }) })
    renderView()
    await showUnattached()
    expect(await screen.findByText(`137 unattached policies, as of ${localTime('2026-12-15T09:41:00Z')}`)).toBeTruthy()
    expect(counts()).toHaveLength(1)
    expect(counts()[0].query).toBeUndefined()
    // The page-scoped summary of US1 stays.
    expect(screen.getByText('98 unattached of 100 policies on this page')).toBeTruthy()
  })

  it('shows a truncated count as "10000+", never as exact, with accessible text "more than 10000" and no run estimate', async () => {
    install({ summary: () => cleanupSummary({ unattached_deletable_count: 10000, truncated: true }) })
    renderView()
    await showUnattached()
    const total = await screen.findByText(TOTAL)
    const time = localTime('2026-12-15T14:02:00Z')
    expect(total.textContent).toBe(`10000+more than 10000 unattached policies, as of ${time}`)
    const visible = within(total).getByText('10000+')
    expect(visible.getAttribute('aria-hidden')).toBe('true')
    expect(within(total).getByText('more than 10000').className).toBe('visually-hidden')
    // Every "10000" on the page is either "10000+" or "more than 10000".
    const text = document.body.textContent!
    expect(text.match(/10000/g)).toHaveLength(2)
    expect(text).not.toMatch(/10000(?![+\s]| unattached)|(?<!more than )10000 unattached/)
    expect(text).not.toMatch(/runs\b|remaining/i)
    expect(text).not.toMatch(/500/)
  })

  it('reads count_limit from the response instead of hard-coding it', async () => {
    install({ summary: () => cleanupSummary({ unattached_deletable_count: 5000, truncated: true, count_limit: 5000 }) })
    renderView()
    await showUnattached()
    const total = await screen.findByText(TOTAL)
    expect(within(total).getByText('5000+')).toBeTruthy()
    expect(within(total).getByText('more than 5000')).toBeTruthy()
  })

  // Review round 1 (FR-061): a later failed or invalid count must not keep the cached total on screen.
  const laterFailures: Array<[string, () => unknown]> = [
    ['HTTP 500', () => { throw new ApiError(500, 'server error') }],
    ['an invalid response', () => cleanupSummary({ unattached_deletable_count: 10001 })],
  ]
  it.each(laterFailures)('drops the previous total when a refresh of the count ends with %s, keeping the page-scoped view usable', async (_, failure) => {
    let answer: () => unknown = () => cleanupSummary({ unattached_deletable_count: 137 })
    install({ summary: () => answer() })
    renderView()
    await showUnattached()
    await screen.findByText(`137 unattached policies, as of ${localTime('2026-12-15T14:02:00Z')}`)
    answer = failure
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(counts()).toHaveLength(2))
    await waitFor(() => expect(screen.queryByText(TOTAL)).toBeNull())
    expect(document.body.textContent).not.toMatch(/137/)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('98 unattached of 100 policies on this page')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (20)' }))
    expect(await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })).toBeTruthy()
    expect(mutations()).toEqual([])
  })

  const fallbacks: Array<[string, () => unknown]> = [
    ['400', () => { throw new ApiError(400, 'unknown parameter') }],
    ['404', () => { throw new ApiError(404, 'not found') }],
    ['500', () => { throw new ApiError(500, 'server error') }],
    ['an invalid response', () => { throw new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response') }],
    ['a count above the limit', () => cleanupSummary({ unattached_deletable_count: 10001 })],
    ['a missing truncated flag', () => { const { truncated: _, ...rest } = cleanupSummary(); return rest }],
    ['an invalid evaluated_at', () => cleanupSummary({ evaluated_at: 'not a time' })],
  ]
  it.each(fallbacks)('falls back to the page-scoped view on %s, without a cross-page number or a blocking error', async (_, summary) => {
    install({ summary })
    renderView()
    await showUnattached()
    await waitFor(() => expect(counts()).toHaveLength(1))
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(screen.queryByText(TOTAL)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.body.textContent).not.toMatch(/10001|235|10000/)
    expect(screen.getByText('98 unattached of 100 policies on this page')).toBeTruthy()
    expect(screen.getByText('Other pages may contain more unattached policies')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    await confirm(20)
    await screen.findByText('20 deleted, 0 failed, 0 need verification.')
    expect(mutations().filter(call => call.op === 'deleteReviewedAdminPolicy').map(call => call.id)).toEqual(Array.from({ length: 20 }, (_, index) => `free-${pad(index + 1)}`))
  })
})
