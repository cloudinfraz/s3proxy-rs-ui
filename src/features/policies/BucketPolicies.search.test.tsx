// @vitest-environment jsdom
// T021 (#248, 009 US6): "Search bucket policies by bucket name" on Bucket policies. Rendered page, real React Query (10 s staleTime as in
// ControlApp), real typing, request log of every invokeOperation call with the EXACT query. API mocked only at invokeOperation. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import BucketPolicies from './BucketPolicies'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', async () => (await import('./bucket-policies.control-mock')).controlMock)

type Query = { limit?: number; scope_kind?: string; after_key?: string; bucket_prefix?: string }
type Input = { parameters?: { path?: Record<string, string>; query?: Query }; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const pad = (value: number) => String(value).padStart(3, '0')
type Row = Schema['AdminBucketPolicySummary']
const direct = (bucket: string): Row => ({ review_token: 't'.repeat(8), revision: 1, scope: { kind: 'direct', bucket }, updated_at: '2026-01-01T00:00:00Z' })
const virtual = (bucket: string, n: number): Row => ({ review_token: 't'.repeat(8), revision: 1, scope: { kind: 'virtual', bucket, bucket_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, credential_id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}` }, updated_at: '2026-01-01T00:00:00Z' })
const key = (row: Row) => row.scope.kind === 'direct' ? row.scope.bucket : row.scope.bucket_id
const name = (row: Row) => row.scope.bucket
const directs = [direct('alpha-bucket'), ...Array.from({ length: 130 }, (_, i) => direct(`smoke-${pad(i + 1)}`)), direct('Smart.one')]
const virtuals = [virtual('smoke-virtual', 1), virtual('other-virtual', 2), virtual('smart-virtual', 3)]
/** Contract: prefix is case-insensitive, applied with scope_kind before limit, the order and the after_key value cursor are unchanged, no 409. */
function backend(query: Query) {
  const rows = (query.scope_kind === 'virtual' ? virtuals : directs).filter(row => query.bucket_prefix === undefined || name(row).toLowerCase().startsWith(query.bucket_prefix.toLowerCase()))
  const from = query.after_key === undefined ? 0 : rows.findIndex(row => key(row) > query.after_key!) < 0 ? rows.length : rows.findIndex(row => key(row) > query.after_key!)
  const items = rows.slice(from, from + 100)
  return { items, next_after_key: from + 100 < rows.length ? key(items[items.length - 1]) : null, default_page_size: 100, max_page_size: 200 }
}
let handler: (query: Query, signal?: AbortSignal) => Promise<unknown> | unknown
const calls: Array<{ op: string; query?: Query; at: number }> = []
function install(custom?: typeof handler) {
  calls.length = 0
  handler = custom ?? backend
  api.mockImplementation(async (op, input) => {
    calls.push({ op, query: input?.parameters?.query, at: performance.now() })
    if (op === 'listAdminBucketPolicies') return await handler(input?.parameters?.query ?? {}, input?.signal) as never
    throw new Error(`unexpected request ${op}`)
  })
}
// The production cache time of ControlApp.tsx (10 s), and its single retry only where a test opts in.
const renderPage = (retry: number | boolean = false) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry, staleTime: 10_000 } } })}><BucketPolicies /></QueryClientProvider>)
const wire = (query?: Query) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listAdminBucketPolicies').map(call => wire(call.query))
const field = () => screen.getByLabelText('Search bucket policies by bucket name') as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const live = () => field().closest('.bucket-search')!.querySelector('[aria-live="polite"]')!
const listed = () => waitFor(() => expect(live().textContent).toMatch(/are listed\.|No bucket name/))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const row = (bucket: string) => `Direct global bucket: ${bucket}`
const scopeButton = (label: 'Direct global' | 'Virtual scoped') => screen.getByRole('button', { name: label })
async function go(label: 'Next bucket policy page' | 'Previous bucket policy page') {
  await waitFor(() => expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: label }))
}
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(done => { resolve = done }); return { promise, resolve } }

beforeEach(() => { Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) }) })
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('US6-1: typing, debounce and Enter', () => {
  it('sends nothing before 300 ms idle, then one request with exactly bucket_prefix, scope_kind, limit and no cursor', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    const typed = performance.now()
    type('smo'); type('smoke')
    expect(lists()).toStrictEqual([{ limit: 100, scope_kind: 'direct' }])
    await listed()
    expect(calls.at(-1)!.at - typed).toBeGreaterThanOrEqual(295)
    expect(lists()).toStrictEqual([{ limit: 100, scope_kind: 'direct' }, { limit: 100, scope_kind: 'direct', bucket_prefix: 'smoke' }])
    expect(screen.queryByText(row('alpha-bucket'))).toBeNull()
    expect(screen.getByText(row('smoke-001'))).toBeTruthy()
  })
  it('Enter sends at once and the pending timer does not send it a second time', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smart'); enter()
    await listed()
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100, scope_kind: 'direct' }, { limit: 100, scope_kind: 'direct', bucket_prefix: 'smart' }])
  })
  it('labels the results with the term and the declared order, with no count, and keeps no term in the URL or storage', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    expect(field().maxLength).toBe(63)
    type('SMART'); enter()
    await listed()
    await screen.findByText(row('Smart.one'))
    expect(screen.getByText('Bucket policies whose bucket name starts with "SMART"')).toBeTruthy()
    expect(screen.getByText(/Direct policies are in bucket name order/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/\d+ (?:bucket )?(?:policies )?(?:match|found|result)/i)
    expect(window.location.search + window.location.hash).toBe('')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('SMART')
  })
})

describe('US6-2: scope and cursor composition', () => {
  it('pages with the same prefix and the returned after_key; a changed term restarts at page 1 without a cursor', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    await screen.findByText(row('smoke-001'))
    await go('Next bucket policy page')
    await screen.findByText(row('smoke-101'))
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, scope_kind: 'direct', bucket_prefix: 'smoke' }, { limit: 100, scope_kind: 'direct', bucket_prefix: 'smoke', after_key: 'smoke-100' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
    type('smoke-01'); enter()
    await listed()
    await screen.findByText(row('smoke-010'))
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toStrictEqual({ limit: 100, scope_kind: 'direct', bucket_prefix: 'smoke-01' })
  })
  it('keeps the term when the scope changes, restarts at page 1 of the other scope and sends the prefix with virtual', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    await go('Next bucket policy page')
    await screen.findByText(row('smoke-101'))
    fireEvent.click(scopeButton('Virtual scoped'))
    await screen.findByText(/Virtual bucket: smoke-virtual/)
    expect(screen.queryByText(/other-virtual/)).toBeNull()
    expect(field().value).toBe('smoke')
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toStrictEqual({ limit: 100, scope_kind: 'virtual', bucket_prefix: 'smoke' })
    expect(screen.getByText(/Virtual policies are grouped by owning credential/)).toBeTruthy()
    expect(screen.queryByLabelText('Find by exact bucket name')).toBeNull()
    fireEvent.click(scopeButton('Direct global'))
    await screen.findByText(row('smoke-001'))
    expect(screen.getByText('Page 1')).toBeTruthy()
    // Page 1 of this search is still fresh in the 10 s cache, so going back to it needs no new request; page 2 is not shown.
    expect(screen.queryByText(row('smoke-101'))).toBeNull()
  })
  it('does not offer a next page when the server says there is none and requests no page the operator did not open', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smart'); enter()
    await listed()
    await screen.findByText(row('Smart.one'))
    expect((screen.getByRole('button', { name: 'Next bucket policy page' }) as HTMLButtonElement).disabled).toBe(true)
    await wait(100)
    expect(lists()).toHaveLength(2)
  })
})

describe('empty and invalid terms', () => {
  it('clearing returns to the normal list with the unchanged request and no search request', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    await screen.findByText(row('smoke-001'))
    type('')
    await screen.findByText(row('alpha-bucket'))
    expect(lists().filter(query => 'bucket_prefix' in query)).toHaveLength(1)
    expect(screen.queryByText(/Bucket policies whose bucket name starts with/)).toBeNull()
  })
  it('Clear search and Escape empty the field', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field().value).toBe('')
    await screen.findByText(row('alpha-bucket'))
    type('smoke')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('')
    await wait(400)
    expect(lists().filter(query => 'bucket_prefix' in query)).toHaveLength(1)
  })
  it('a term the contract would reject (underscore, space, 64 characters) sends nothing, says why and shows no list as a result', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    for (const bad of ['smoke_1', 'smoke 1', 'a'.repeat(64)]) {
      type(bad); enter()
      await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
      expect(screen.queryByText(row('alpha-bucket'))).toBeNull()
    }
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100, scope_kind: 'direct' }])
    expect(field().getAttribute('aria-invalid')).toBe('true')
    type('smoke'); enter()
    await listed()
    await screen.findByText(row('smoke-001'))
    expect(field().getAttribute('aria-invalid')).toBeNull()
  })
  it('an invalid term blocks Refresh and the exact finder stays separate; clearing returns to normal', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('bad term'); enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await wait(150)
    expect(lists()).toStrictEqual([{ limit: 100, scope_kind: 'direct' }])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText(/Page 1/)).toBeNull()
    expect(screen.getByLabelText('Find by exact bucket name')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText(row('alpha-bucket'))
  })
  it('a list error shown before the term turned invalid is hidden and its Retry cannot send the ordinary list', async () => {
    let fail = false
    install(query => { if (fail) throw new ApiError(500, 'The control service failed.'); return backend(query) })
    renderPage()
    await screen.findByText(row('alpha-bucket'))
    fail = true
    type('smoke'); enter()
    await screen.findByRole('alert')
    type('bad term'); enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lists().filter(query => !('bucket_prefix' in query))).toHaveLength(1)
  })
})

describe('no result, errors, late results', () => {
  it('no match: a polite message names the term and no rows are shown', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('nomatch'); enter()
    await waitFor(() => expect(live().textContent).toBe('No bucket name starts with "nomatch" in this scope.'))
    expect(screen.queryByText(row('alpha-bucket'))).toBeNull()
  })
  it('a 400 shows the error for the search with Retry, never an unfiltered list, and clearing restores the list', async () => {
    install(query => { if (query.bucket_prefix) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.'); return backend(query) })
    renderPage(1)
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    expect(screen.queryByText(row('alpha-bucket'))).toBeNull()
    await wait(100)
    expect(lists().filter(query => 'bucket_prefix' in query)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(lists().filter(query => 'bucket_prefix' in query)).toHaveLength(2))
    expect(screen.queryByText(row('alpha-bucket'))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText(row('alpha-bucket'))
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('only one search is in flight: the earlier one is aborted and its late answer is never shown', async () => {
    const slow = deferred<unknown>()
    const signals: Record<string, AbortSignal | undefined> = {}
    install((query, signal) => { if (query.bucket_prefix) signals[query.bucket_prefix] = signal; return query.bucket_prefix === 'sm' ? slow.promise : backend(query) })
    renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('sm'); enter()
    await waitFor(() => expect(lists()).toHaveLength(2))
    type('smart'); enter()
    await listed()
    await screen.findByText(row('Smart.one'))
    expect(signals.sm?.aborted).toBe(true)
    slow.resolve(backend({ limit: 100, scope_kind: 'direct', bucket_prefix: 'sm' }))
    await wait(50)
    expect(screen.queryByText(row('smoke-001'))).toBeNull()
    expect(screen.getByText('Bucket policies whose bucket name starts with "smart"')).toBeTruthy()
  })
  it('an unexpected 409 is an ordinary error (the contract documents none): no restart, no invented message', async () => {
    install(query => { if (query.after_key) throw new ApiError(409, 'The request conflicts with the current state. Refresh and try again.'); return backend(query) })
    renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    await go('Next bucket policy page')
    expect((await screen.findByRole('alert')).textContent).toContain('conflicts')
    expect(screen.queryByText(/restarted/i)).toBeNull()
    await wait(100)
    expect(lists().filter(query => query.after_key)).toHaveLength(1)
  })
  it('a detail opened from a search result still reads exactly one detail', async () => {
    install()
    api.mockImplementation(async (op, input) => {
      calls.push({ op, query: input?.parameters?.query, at: 0 })
      if (op === 'getAdminDirectBucketPolicy') return { policy: direct('smart.one'), document: { Version: '2012-10-17', Statement: [] } } as never
      return backend(input?.parameters?.query ?? {}) as never
    })
    renderPage()
    await screen.findByText(row('alpha-bucket'))
    type('smart'); enter()
    await listed()
    fireEvent.click(await screen.findByRole('button', { name: `View ${row('Smart.one')}` }))
    await screen.findByRole('dialog')
    expect(calls.filter(call => call.op === 'getAdminDirectBucketPolicy')).toHaveLength(1)
  })
})

describe('FR-182: no automatic list request while a search is active', () => {
  const focusBack = () => { window.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('online')) }
  it('a tab focus or reconnect sends no extra list request with a term; explicit Refresh still does', async () => {
    install()
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: 'always' } } })}><BucketPolicies /></QueryClientProvider>)
    await screen.findByText(row('alpha-bucket'))
    type('smoke'); enter()
    await listed()
    const before = lists().length
    focusBack()
    await wait(200)
    expect(lists()).toHaveLength(before)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(lists()).toHaveLength(before + 1))
    expect(lists().at(-1)).toStrictEqual({ limit: 100, scope_kind: 'direct', bucket_prefix: 'smoke' })
  })
  it('without a term the focus refresh of the ordinary list is kept', async () => {
    install()
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: 'always' } } })}><BucketPolicies /></QueryClientProvider>)
    await screen.findByText(row('alpha-bucket'))
    focusBack()
    await waitFor(() => expect(lists().length).toBeGreaterThan(1))
  })
})

describe('exact finder (T006) stays', () => {
  it('is present with an empty term and with a term in the Direct scope', async () => {
    install(); renderPage()
    await screen.findByText(row('alpha-bucket'))
    expect(screen.getByLabelText('Find by exact bucket name')).toBeTruthy()
    type('smoke'); enter()
    await listed()
    expect(screen.getByLabelText('Find by exact bucket name')).toBeTruthy()
  })
})
