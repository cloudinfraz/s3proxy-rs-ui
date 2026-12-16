// @vitest-environment jsdom
// T013 (#240, 009 US5): "Search policies by name" on Managed policies. Rendered page, real React Query, real typing,
// request log of every invokeOperation call with the EXACT query. API mocked only at invokeOperation. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { page, policy } from './ManagedPolicies.cleanup.fixtures'
import type { PolicySummary } from './policy-state'
import { cleanupSummary } from './ManagedPolicies.unattached.fixtures'

// Synthetic data only. The fixtures live in this test file because the contract guards scan production-named files for the parameters.
const pad = (value: number) => String(value).padStart(3, '0')

/** 130 "Smoke-NNN" policies (every 10th is attached to an identity), one "smart-one", and three others, in id order. */
export function searchCatalog(): PolicySummary[] {
  const smoke = Array.from({ length: 130 }, (_, index) => policy({ id: `s-${pad(index + 1)}`, name: `Smoke-${pad(index + 1)}`, credential_attachment_count: (index + 1) % 10 === 0 ? 1 : 0 }))
  return [
    policy({ id: 'a-001', name: 'Alpha_policy' }),
    policy({ id: 'a-002', name: 'smart-one' }),
    policy({ id: 'a-003', name: 'x_y' }),
    policy({ id: 'a-004', name: 'xzy' }),
    ...smoke,
  ]
}

export type SearchQuery = { limit?: number; after_id?: string; attachment_state?: string; name_prefix?: string }

/** What the pinned contract says `listAdminPolicies` does: case-insensitive prefix, order by lower-case name then id, 409 for a vanished cursor. */
export function searchBackend(rows: PolicySummary[], deleted: ReadonlySet<string> = new Set()) {
  const live = rows.filter(row => !deleted.has(row.id))
  return (query: SearchQuery) => {
    const limit = query.limit ?? 100
    const prefix = query.name_prefix?.toLowerCase()
    let matching = live.filter(row => (prefix === undefined || row.name.toLowerCase().startsWith(prefix)) && (query.attachment_state === undefined || (row.deletable && row.credential_attachment_count === 0 && row.role_attachment_count === 0)))
    if (prefix !== undefined) matching = [...matching].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : a.id < b.id ? -1 : 1))
    let from = 0
    if (query.after_id !== undefined) {
      if (prefix !== undefined) {
        const at = matching.findIndex(row => row.id === query.after_id)
        if (at < 0) return { status: 409 as const }
        from = at + 1
      } else from = matching.findIndex(row => row.id > query.after_id!) < 0 ? matching.length : matching.findIndex(row => row.id > query.after_id!)
    }
    const items = matching.slice(from, from + limit)
    return { status: 200 as const, body: page(items, from + limit < matching.length ? items[items.length - 1].id : null) }
  }
}

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string>; query?: SearchQuery }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>

let handler: (query: SearchQuery, signal?: AbortSignal) => Promise<unknown> | unknown
const calls: Array<{ op: string; query?: SearchQuery; at: number }> = []
function install(custom?: typeof handler) {
  calls.length = 0
  const backend = searchBackend(searchCatalog())
  handler = custom ?? (query => backend(query))
  api.mockImplementation(async (op, input) => {
    calls.push({ op, query: input?.parameters?.query, at: performance.now() })
    if (op === 'listAdminPolicies') {
      const answer = await handler(input?.parameters?.query ?? {}, input?.signal) as ReturnType<typeof backend>
      if (answer.status === 409) throw new ApiError(409, 'The request conflicts with the current state. Refresh and try again.')
      return answer.body as never
    }
    if (op === 'getAdminPolicyCleanupSummary') return cleanupSummary({ unattached_deletable_count: 7 }) as never
    throw new Error(`unexpected request ${op}`)
  })
  return backend
}
const render_ = (staleTime = 0) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })}><ManagedPolicies /></QueryClientProvider>)
/** The query as sent on the wire: undefined values are not serialized. */
const wire = (query?: SearchQuery) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listAdminPolicies').map(call => wire(call.query))
const field = () => screen.getByLabelText('Search policies by name') as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const listed = () => waitFor(() => expect(live().textContent).toMatch(/are listed\.|No policy name/))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const live = () => field().closest('.policy-search')!.querySelector('[aria-live="polite"]')!
const checked = () => screen.queryAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked).map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
const next = () => screen.getByRole('button', { name: 'Next policy page' }) as HTMLButtonElement
async function go(name: 'Next policy page' | 'Previous policy page') {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}
const view = (name: 'All' | 'Unattached only') => within(screen.getByRole('group', { name: 'Managed policy view' })).getByRole('button', { name })
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(done => { resolve = done }); return { promise, resolve } }

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

// Characterization: these hold on the OLD code and must stay green (MNC-F1, MNC-F6 wiring).
describe('Managed policies list without a search term (MNC-F1)', () => {
  it('sends exactly { limit: 100 } on page 1 and the returned cursor on page 2', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await go('Next policy page')
    await screen.findByText('Smoke-097')
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, after_id: 's-096' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
  })
  it('keeps the exact finder and the unattached view request unchanged', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    expect(screen.getByLabelText('Find policy by exact name')).toBeTruthy()
    fireEvent.click(view('Unattached only'))
    await waitFor(() => expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, attachment_state: 'unattached_deletable' }]))
  })
})

describe('US5-1: typing, debounce and Enter', () => {
  it('sends nothing before 300 ms idle, then one request with exactly name_prefix, limit and no cursor', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    const typed = performance.now()
    type('smo')
    type('smoke')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await listed()
    expect(calls.at(-1)!.at - typed).toBeGreaterThanOrEqual(295)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, name_prefix: 'smoke' }])
    expect(screen.queryByText('Alpha_policy')).toBeNull()
    expect(screen.queryByText('smart-one')).toBeNull()
  })
  it('Enter sends at once and the pending timer does not send it a second time', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smart')
    enter()
    await listed()
    await screen.findByText('smart-one')
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, name_prefix: 'smart' }])
  })
  it('matches case-insensitively as the contract says and labels the results with the term and the order, without a count', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('SMART')
    enter()
    await listed()
    await screen.findByText('smart-one')
    const label = await screen.findByText('Policies whose name starts with "SMART"')
    expect(label.textContent).toBe('Policies whose name starts with "SMART"')
    expect(screen.getByText(/ordered by name/i)).toBeTruthy()
    await waitFor(() => expect(live().textContent).toMatch(/Policies whose name starts with "SMART"/))
    expect(document.body.textContent).not.toMatch(/\d+ (?:policies )?(?:match|found|result)/i)
  })
  it('the field is labelled, takes 128 characters at most, and keeps no term in the URL or storage', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    expect(field().maxLength).toBe(128)
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    expect(window.location.search + window.location.hash).toBe('')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('smoke')
  })
})

describe('US5-2: paging and term changes', () => {
  it('pages with the same prefix and the returned cursor; a changed term restarts at page 1 without a cursor', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    await go('Next policy page')
    await screen.findByText('Smoke-101')
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, name_prefix: 'smoke' }, { limit: 100, name_prefix: 'smoke', after_id: 's-100' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
    type('smoke-01')
    enter()
    await listed()
    await screen.findByText('Smoke-010')
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toStrictEqual({ limit: 100, name_prefix: 'smoke-01' })
  })
  it('does not offer a next page when the server says there is none and requests no page the operator did not open', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smart')
    enter()
    await listed()
    await screen.findByText('smart-one')
    expect(next().disabled).toBe(true)
    await wait(100)
    expect(lists()).toHaveLength(2)
  })
})

describe('US5-3: composition with "Unattached only"', () => {
  it('sends both parameters, keeps the server total labelled as all unattached policies, and rejects non-candidates client side', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    fireEvent.click(view('Unattached only'))
    await screen.findByText(/unattached policies, as of/)
    type('smoke-0')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    expect(lists().at(-1)).toStrictEqual({ limit: 100, name_prefix: 'smoke-0', attachment_state: 'unattached_deletable' })
    expect(screen.getByText(/^7 unattached policies, as of/)).toBeTruthy()
    expect(screen.queryByText('Smoke-010')).toBeNull()
    expect(screen.queryByLabelText('Select Smoke-010 for cleanup')).toBeNull()
    expect(screen.getByLabelText('Select Smoke-001 for cleanup')).toBeTruthy()
  })
  it('a server row that is attached is never selectable even if the server returned it', async () => {
    install(() => ({ status: 200, body: { items: searchCatalog().filter(row => row.name === 'Smoke-010' || row.name === 'Smoke-011'), next_after_id: null, default_page_size: 100, max_page_size: 200 } }))
    render_()
    await screen.findByText('Smoke-011')
    type('smoke')
    enter()
    await waitFor(() => expect(lists()).toHaveLength(2))
    await screen.findByText('Smoke-010')
    expect(screen.queryByLabelText('Select Smoke-010 for cleanup')).toBeNull()
    expect(screen.getByLabelText('Select Smoke-011 for cleanup')).toBeTruthy()
  })
})

describe('US5-6: empty and invalid terms', () => {
  it('clearing the field returns to the normal list with the unchanged request and no search request', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    type('')
    await screen.findByText('Alpha_policy')
    expect(lists().at(-1)).toStrictEqual({ limit: 100 })
    expect(lists().filter(query => 'name_prefix' in query)).toHaveLength(1)
    expect(screen.queryByText(/Policies whose name starts with/)).toBeNull()
  })
  it('the Clear search button empties the field and restores the list', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field().value).toBe('')
    await screen.findByText('Alpha_policy')
  })
  it('Escape clears a non-empty field', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('')
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }])
  })
  it('a term the contract would reject sends nothing, says why in the live region and shows no list as a result', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke 1')
    enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByText('Alpha_policy')).toBeNull()
    expect(screen.queryByText(/Policies whose name starts with/)).toBeNull()
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    expect(field().getAttribute('aria-invalid')).toBeNull()
  })
})

describe('invalid term: nothing is requested, summarized or selectable', () => {
  it('Refresh sends no list request, no hidden candidate can be added, and clearing returns to normal', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('bad term')
    enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await wait(150)
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(screen.queryByRole('button', { name: 'Select unattached on this page' })).toBeNull()
    expect(screen.queryByText(/policies on this page/)).toBeNull()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByLabelText('Select Alpha_policy for cleanup')
    expect(screen.getByRole('button', { name: 'Select unattached on this page' })).toBeTruthy()
    expect(screen.getByText(/policies on this page/)).toBeTruthy()
  })
})

describe('US5-7 and no-result handling', () => {
  it('no match: a polite message names the term and no rows are shown', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    type('nomatch')
    enter()
    await waitFor(() => expect(live().textContent).toBe('No policy name starts with "nomatch".'))
    expect(screen.queryByText('Alpha_policy')).toBeNull()
  })
  it('a 400 shows the error for the search, never an unfiltered list, and clearing it restores the list', async () => {
    install()
    api.mockImplementation(async (op, input) => {
      calls.push({ op, query: input?.parameters?.query, at: performance.now() })
      if (op === 'getAdminPolicyCleanupSummary') return cleanupSummary() as never
      if (input?.parameters?.query?.name_prefix) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
      return searchBackend(searchCatalog())(input?.parameters?.query ?? {}).body as never
    })
    render_()
    await screen.findByText('Alpha_policy')
    type('smoke')
    enter()
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    expect(screen.queryByText('Alpha_policy')).toBeNull()
    expect(lists().filter(query => !('name_prefix' in query))).toHaveLength(1)
    await wait(100)
    expect(lists().filter(query => 'name_prefix' in query)).toHaveLength(1) // an answer the server meant is not repeated
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText('Alpha_policy')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('late results and aborts', () => {
  it('only one search is in flight: the earlier one is aborted and its late answer is never shown', async () => {
    const backend = searchBackend(searchCatalog())
    const slow = deferred<unknown>()
    const signals: Record<string, AbortSignal | undefined> = {}
    install(async (query, signal) => {
      if (query.name_prefix) signals[query.name_prefix] = signal
      if (query.name_prefix === 'sm') return slow.promise
      return backend(query)
    })
    render_()
    await screen.findByText('Alpha_policy')
    type('sm')
    enter()
    await waitFor(() => expect(lists()).toHaveLength(2))
    type('smart')
    enter()
    await listed()
    await screen.findByText('smart-one')
    expect(signals.sm?.aborted).toBe(true)
    slow.resolve(backend({ limit: 100, name_prefix: 'sm' }))
    await wait(50)
    expect(screen.queryByText('Smoke-001')).toBeNull()
    expect(screen.getByText('smart-one')).toBeTruthy()
    expect(screen.getByText('Policies whose name starts with "smart"')).toBeTruthy()
  })
})

describe('409 for a vanished cursor', () => {
  it('restarts from page 1 with a clear message, once, without a loop', async () => {
    const backend = searchBackend(searchCatalog())
    let vanish = false
    install(query => (vanish && query.after_id ? { status: 409 } : backend(query)))
    render_(10_000)
    await screen.findByText('Alpha_policy')
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    vanish = true
    await go('Next policy page')
    await screen.findByText(/changed while you were paging/i)
    await screen.findByText('Smoke-001')
    expect(screen.getByText('Page 1')).toBeTruthy()
    await wait(100)
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, name_prefix: 'smoke' }, { limit: 100, name_prefix: 'smoke', after_id: 's-100' }, { limit: 100, name_prefix: 'smoke' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('FR-140: the cleanup selection survives search', () => {
  it('keeps the selection across term changes, paging and clearing, and does not change what is sent', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    fireEvent.click(screen.getByLabelText('Select Alpha_policy for cleanup'))
    expect(checked()).toEqual(['Alpha_policy'])
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    fireEvent.click(screen.getByLabelText('Select Smoke-001 for cleanup'))
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    await go('Next policy page')
    await screen.findByText('Smoke-101')
    type('smart')
    enter()
    await listed()
    await screen.findByText('smart-one')
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    expect(screen.getAllByText('Alpha_policy').length + screen.getAllByText('Smoke-001').length).toBeGreaterThanOrEqual(2)
    type('')
    await screen.findByLabelText('Select Alpha_policy for cleanup')
    expect(checked()).toEqual(['Alpha_policy', 'Smoke-001'])
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
  })
  it('a view change still clears it', async () => {
    install()
    render_()
    await screen.findByText('Alpha_policy')
    fireEvent.click(screen.getByLabelText('Select Alpha_policy for cleanup'))
    type('smoke')
    enter()
    await listed()
    await screen.findByText('Smoke-001')
    fireEvent.click(view('Unattached only'))
    await screen.findByText('Smoke-001')
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
  })
})
