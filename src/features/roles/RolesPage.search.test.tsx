// @vitest-environment jsdom
// T019 (#246, 009 US6-1): "Search roles by name" on the IAM roles page. Rendered page, real React Query, real typing, request log of
// every invokeOperation call with the EXACT query. API mocked only at invokeOperation. Synthetic data only. The synthetic backend lives
// here (a test file) because the contract guard scans production-named files for the parameter.
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query'
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import RolesPage from './RolesPage'
import { roleCatalog, rolePage } from './RolesPage.fixtures'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Query = { limit?: number; after_id?: string; role_name_prefix?: string }
type Input = { parameters?: { path?: Record<string, string>; query?: Query }; signal?: AbortSignal }
const api = vi.mocked(invokeOperation) as unknown as { mockImplementation: (fn: (op: string, input?: Input) => Promise<unknown>) => void }

/** What the pinned contract says `listAdminRoles` does: case-insensitive prefix, order by lower-case name then id, 409 for a vanished cursor. */
function backendOf(rows: Schema['AdminIamRole'][]) {
  return (query: Query) => {
    const prefix = query.role_name_prefix?.toLowerCase()
    let matching = rows.filter(row => prefix === undefined || row.role_name.toLowerCase().startsWith(prefix))
    if (prefix !== undefined) matching = [...matching].sort((a, b) => (a.role_name.toLowerCase() < b.role_name.toLowerCase() ? -1 : a.role_name.toLowerCase() > b.role_name.toLowerCase() ? 1 : a.id < b.id ? -1 : 1))
    let from = 0
    if (query.after_id !== undefined) {
      const at = prefix === undefined ? matching.findIndex(row => row.id > query.after_id!) - 1 : matching.findIndex(row => row.id === query.after_id)
      if (prefix !== undefined && at < 0) return { status: 409 as const }
      from = prefix === undefined && at < -1 ? matching.length : at + 1
    }
    const items = matching.slice(from, from + (query.limit ?? 100))
    return { status: 200 as const, body: rolePage(items, from + (query.limit ?? 100) < matching.length ? items[items.length - 1].id : null) }
  }
}

let handler: (query: Query, signal?: AbortSignal) => Promise<unknown> | unknown
const calls: Array<{ op: string; query?: Query; at: number }> = []
function install(custom?: typeof handler) {
  calls.length = 0
  const backend = backendOf(roleCatalog())
  handler = custom ?? (query => backend(query))
  api.mockImplementation(async (op, input) => {
    calls.push({ op, query: input?.parameters?.query, at: performance.now() })
    if (op === 'listAdminRoles') {
      const answer = await handler(input?.parameters?.query ?? {}, input?.signal) as ReturnType<typeof backend>
      if (answer.status === 409) throw new ApiError(409, 'The request conflicts with the current state. Refresh and try again.')
      return answer.body as never
    }
    if (op === 'getCapabilities') return { assume_role_ready: true }
    if (op === 'getAdminRole') { const role = roleCatalog().find(row => row.id === input?.parameters?.path?.role_id)!; return { role, trust: { statements: [] }, policies: [], retained_sessions: { count: 0, truncated: false, deletion_eligible: false }, impact_token: 't', limits: rolePage([], null).limits } }
    throw new Error(`unexpected request ${op}`)
  })
  return backend
}
// The production cache time of ControlApp.tsx (staleTime 10 s) is the default here: a returning key must not be served from the cache unseen.
const render_ = (staleTime = 10_000) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime, refetchOnWindowFocus: 'always' } } })}><RolesPage /></QueryClientProvider>)
const wire = (query?: Query) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listAdminRoles').map(call => wire(call.query))
const field = () => screen.getByLabelText('Search roles by name') as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const live = () => field().closest('.role-search')!.querySelector('[aria-live="polite"]')!
const listed = () => waitFor(() => expect(live().textContent).toMatch(/are listed\.|No role name/))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const go = async (name: 'Next role page' | 'Previous role page') => {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}
const deferred = <Value,>() => { let resolve!: (value: Value) => void; const promise = new Promise<Value>(done => { resolve = done }); return { promise, resolve } }

beforeEach(() => { Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) }) })
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('typing, debounce and Enter', () => {
  it('sends nothing before 300 ms idle, then one request with exactly role_name_prefix, limit and no cursor', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    const typed = performance.now()
    type('rep'); type('report')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await listed()
    expect(calls.at(-1)!.at - typed).toBeGreaterThanOrEqual(295)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, role_name_prefix: 'report' }])
    expect(screen.queryByText('/Admin_ops')).toBeNull()
  })
  it('Enter sends at once and the pending timer does not send it a second time', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('zeta'); enter()
    await listed()
    await screen.findByText('/Zeta')
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, role_name_prefix: 'zeta' }])
  })
  it('keeps role name characters such as + = , . @ - _ in the term', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('ci+dep'); enter()
    await listed()
    await screen.findByText('/ci+deploy')
    expect(lists().at(-1)).toStrictEqual({ limit: 100, role_name_prefix: 'ci+dep' })
  })
  it('labels the results with the term and the declared order, with no count, in the polite region, and keeps no term in URL or storage', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('ADMIN'); enter()
    await listed()
    await screen.findByText('/Admin_ops')
    expect((await screen.findByText('Roles whose name starts with "ADMIN"')).textContent).toBe('Roles whose name starts with "ADMIN"')
    expect(screen.getByText(/Ordered by role name, ignoring upper and lower case, then by id/)).toBeTruthy()
    expect(live().textContent).toMatch(/Roles whose name starts with "ADMIN" are listed\./)
    expect(document.body.textContent).not.toMatch(/\d+ (?:roles )?(?:match|found|result)/i)
    expect(field().maxLength).toBe(64)
    expect(window.location.search + window.location.hash).toBe('')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('ADMIN')
  })
})

describe('paging and term changes', () => {
  it('pages with the same prefix and the returned cursor; a changed term restarts at page 1 without a cursor', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    await listed()
    await screen.findByText('/Report-001')
    await go('Next role page')
    await screen.findByText('/Report-101')
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, role_name_prefix: 'report' }, { limit: 100, role_name_prefix: 'report', after_id: 'r-100' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
    type('report-01'); enter()
    await listed()
    await screen.findByText('/Report-010')
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toStrictEqual({ limit: 100, role_name_prefix: 'report-01' })
  })
  it('requests no page the operator did not open', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('zeta'); enter()
    await listed()
    expect((screen.getByRole('button', { name: 'Next role page' }) as HTMLButtonElement).disabled).toBe(true)
    await wait(100)
    expect(lists()).toHaveLength(2)
  })
})

describe('empty and invalid terms', () => {
  it('clearing returns to the normal list with the unchanged request, by typing, Escape and the Clear button', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    await listed()
    await screen.findByText('/Report-001')
    type('')
    await screen.findByText('/Admin_ops')
    expect(lists().filter(query => !('role_name_prefix' in query))).toStrictEqual([{ limit: 100 }]) // the fresh cached first page is shown again, nothing else is sent
    expect(screen.queryByText(/Roles whose name starts with/)).toBeNull()
    type('report'); fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('')
    type('zeta'); enter()
    await listed()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field().value).toBe('')
    await screen.findByText('/Admin_ops')
    await wait(400)
    expect(lists().filter(query => 'role_name_prefix' in query).map(query => query.role_name_prefix)).toStrictEqual(['report', 'zeta'])
  })
  it('a term the contract would reject sends nothing, says why, shows no list as a result, and Refresh does not send either', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('bad term'); enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(field().getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByText('/Admin_ops')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next role page' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect((screen.getByRole('button', { name: /Create role/ }) as HTMLButtonElement).disabled).toBe(true)
    type('zeta'); enter()
    await listed()
    await screen.findByText('/Zeta')
    expect(field().getAttribute('aria-invalid')).toBeNull()
  })
  it('a term longer than 64 characters or with a character outside the alphabet is not sent', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    for (const bad of ['a/b', 'é', 'a#', ' a']) { type(bad); enter(); await waitFor(() => expect(live().textContent).toMatch(/Not searched/)) }
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }])
  })
})

describe('no match, errors, late results', () => {
  it('no match: a polite message names the term and no rows are shown', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('nomatch'); enter()
    await waitFor(() => expect(live().textContent).toBe('No role name starts with "nomatch".'))
    expect(screen.queryByText('/Admin_ops')).toBeNull()
  })
  it('a 400 shows the error for the search, never an unfiltered list, is not repeated, and Clear restores the list', async () => {
    const backend = backendOf(roleCatalog())
    install(query => { if (query.role_name_prefix) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.'); return backend(query) })
    render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    expect(screen.queryByText('/Admin_ops')).toBeNull()
    expect(live().textContent).not.toMatch(/are listed|No role name/)
    await wait(100)
    expect(lists().filter(query => 'role_name_prefix' in query)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText('/Admin_ops')
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('a 5xx on a search shows the error and Retry repeats the same search, not the unfiltered list', async () => {
    const backend = backendOf(roleCatalog())
    let fail = true
    install(query => { if (query.role_name_prefix && fail) throw new ApiError(503, 'The service is unavailable. Try again.'); return backend(query) })
    render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    await screen.findByRole('alert')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await screen.findByText('/Report-001')
    expect(lists().at(-1)).toStrictEqual({ limit: 100, role_name_prefix: 'report' })
  })
  it('only one search is in flight: the earlier one is aborted and its late answer is never shown', async () => {
    const backend = backendOf(roleCatalog())
    const slow = deferred<unknown>()
    const signals: Record<string, AbortSignal | undefined> = {}
    install(async (query, signal) => {
      if (query.role_name_prefix) signals[query.role_name_prefix] = signal
      if (query.role_name_prefix === 'r') return slow.promise
      return backend(query)
    })
    render_()
    await screen.findByText('/Admin_ops')
    type('r'); enter()
    await waitFor(() => expect(lists()).toHaveLength(2))
    type('zet'); enter()
    await listed()
    await screen.findByText('/Zeta')
    expect(signals.r?.aborted).toBe(true)
    slow.resolve(backend({ limit: 100, role_name_prefix: 'r' }))
    await wait(50)
    expect(screen.queryByText('/Report-001')).toBeNull()
    expect(screen.getByText('Roles whose name starts with "zet"')).toBeTruthy()
  })
})

describe('409 for a vanished cursor (10 s production cache time)', () => {
  it('restarts from the FIRST page under the same search, reading it again, with a message, once, without a loop', async () => {
    const backend = backendOf(roleCatalog())
    let vanish = false
    install(query => (vanish && query.after_id ? { status: 409 } : backend(query)))
    render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    await listed()
    await screen.findByText('/Report-001')
    vanish = true
    await go('Next role page')
    await screen.findByText(/changed while you were paging/i)
    await screen.findByText('/Report-001')
    expect(screen.getByText('Page 1')).toBeTruthy()
    await wait(100)
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, role_name_prefix: 'report' }, { limit: 100, role_name_prefix: 'report', after_id: 'r-100' }, { limit: 100, role_name_prefix: 'report' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('Create role while searching', () => {
  it('stays available while a search page is shown (its limits come from that page)', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    expect((screen.getByRole('button', { name: /Create role/ }) as HTMLButtonElement).disabled).toBe(false)
    type('report'); enter()
    await listed()
    await screen.findByText('/Report-001')
    expect((screen.getByRole('button', { name: /Create role/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('FR-182: no request the operator did not cause (tab focus, reconnect)', () => {
  const returnToTab = () => act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
  const reconnect = () => act(() => { onlineManager.setOnline(false); onlineManager.setOnline(true) })
  afterEach(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true) })
  it('switching back to the tab or reconnecting sends no list request while a search term is active', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    await listed()
    await screen.findByText('/Report-001')
    const before = lists().length
    returnToTab(); reconnect()
    await wait(200)
    expect(lists()).toHaveLength(before)
    // Explicit Refresh still sends the same search.
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(lists()).toHaveLength(before + 1))
    expect(lists().at(-1)).toStrictEqual({ limit: 100, role_name_prefix: 'report' })
  })
  it('without a search term the plain list keeps its refresh on tab focus', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    returnToTab()
    await waitFor(() => expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100 }]))
  })
})

describe('focus when the committed term removes the row whose detail is open', () => {
  it('goes to a stable target (the search field or the page heading), not the document body, when the detail closes', async () => {
    install(); render_()
    await screen.findByText('/Admin_ops')
    type('zeta')
    fireEvent.click(screen.getByRole('button', { name: 'View Admin_ops' }))
    await screen.findByText('arn:aws:iam::123456789012:role/Admin_ops')
    await waitFor(() => expect(lists().at(-1)).toStrictEqual({ limit: 100, role_name_prefix: 'zeta' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'View Admin_ops' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    await waitFor(() => expect([field(), screen.getByRole('heading', { name: 'IAM roles' })]).toContain(document.activeElement))
    expect(document.activeElement).not.toBe(document.body)
  })
})
