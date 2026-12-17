// @vitest-environment jsdom
// T020 (#247, 009 US6-1): "Search bucket routing by virtual bucket name". Rendered page, real React Query, real typing,
// request log of every invokeOperation call with the EXACT query. API mocked only at invokeOperation. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import VirtualMappingsPage from './VirtualMappingsPage'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

type Summary = Schema['VirtualMappingSummary']
type ListQuery = { limit?: number; after_id?: string; virtual_bucket_name_prefix?: string }
type Input = { parameters?: { path?: Record<string, string>; query?: ListQuery }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const pad = (value: number) => String(value).padStart(3, '0')
const row = (id: string, name: string): Summary => ({ id, virtual_bucket_name: name, azure_container: `${name}-c`, credential_id: 'cred-1', credential_access_key: 'virtual-owner', backend_id: null, endpoint_prefix: null, enabled: true, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' })

/** 130 "logs-NNN" mappings, "photos", "photos-archive" and "Zed"-less others; ids sort like the names. */
export function catalog(): Summary[] {
  return [
    row('m-001', 'archive'),
    ...Array.from({ length: 130 }, (_, index) => row(`m-${101 + index}`, `logs-${pad(index + 1)}`)),
    row('m-500', 'photos'),
    row('m-501', 'photos-archive'),
  ]
}
const envelope = (items: Summary[], next: string | null) => ({ items, next_after_id: next, default_page_size: 100, max_page_size: 200 })

/** What the pinned contract says: case-insensitive prefix, order by lower-case name then id, 409 for a vanished cursor (search only). */
export function backend(rows: Summary[]) {
  return (query: ListQuery) => {
    const limit = query.limit ?? 100
    const prefix = query.virtual_bucket_name_prefix?.toLowerCase()
    let matching = rows.filter(item => prefix === undefined || item.virtual_bucket_name.toLowerCase().startsWith(prefix))
    if (prefix !== undefined) matching = [...matching].sort((a, b) => (a.virtual_bucket_name < b.virtual_bucket_name ? -1 : a.virtual_bucket_name > b.virtual_bucket_name ? 1 : a.id < b.id ? -1 : 1))
    let from = 0
    if (query.after_id !== undefined) {
      const at = matching.findIndex(item => item.id === query.after_id)
      if (prefix !== undefined && at < 0) return { status: 409 as const }
      from = prefix !== undefined ? at + 1 : Math.max(0, matching.findIndex(item => item.id > query.after_id!)) 
    }
    const items = matching.slice(from, from + limit)
    return { status: 200 as const, body: envelope(items, from + limit < matching.length ? items[items.length - 1].id : null) }
  }
}

const capabilities = { plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true, assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true, usable_registry_auth_modes: ['managed_identity'], legacy_routing_available: true, public_sts_endpoint: null, public_s3_endpoint: null }
const calls: Array<{ op: string; query?: ListQuery; at: number }> = []
let handler: (query: ListQuery, signal?: AbortSignal) => Promise<unknown> | unknown
function install(custom?: typeof handler) {
  calls.length = 0
  const serve = backend(catalog())
  handler = custom ?? (query => serve(query))
  api.mockImplementation(async (op, input) => {
    calls.push({ op, query: input?.parameters?.query, at: performance.now() })
    if (op === 'listVirtualMappings') {
      const answer = await handler(input?.parameters?.query ?? {}, input?.signal) as ReturnType<typeof serve>
      if (answer.status === 409) throw new ApiError(409, 'The request conflicts with the current state. Refresh and try again.')
      return answer.body as never
    }
    if (op === 'listIdentityProjectionPage') return envelope([], null) as never
    if (op === 'listBackendOptions') return envelope([], null) as never
    if (op === 'getVirtualMapping') { const found = catalog().find(item => item.id === input?.parameters?.path?.id)!; return { ...found, credential_default_backend_id: null, impact_token: 'impact-token' } as never }
    if (op === 'getCapabilities') return capabilities as never
    throw new Error(`unexpected request ${op}`)
  })
}
const renderPage = (staleTime = 0, extra: Record<string, unknown> = {}) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime, ...extra } } })}><MemoryRouter><VirtualMappingsPage /></MemoryRouter></QueryClientProvider>)
const wire = (query?: ListQuery) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listVirtualMappings').map(call => wire(call.query))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const next = () => screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement
async function go(name: 'Next page' | 'Previous page') {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}
const shownNames = () => screen.queryAllByRole('button', { name: /^View / }).map(button => button.getAttribute('aria-label')!.replace(/^View /, ''))

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

// Characterization: these hold on the OLD code and must stay green (MNC-F1, MNC-F8 wiring).
describe('Bucket routing list without a search term (MNC-F1)', () => {
  it('sends exactly { limit: 100 } on page 1 and the returned cursor on page 2, and Refresh repeats the same request', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(screen.getByText('Page 1')).toBeTruthy()
    await go('Next page')
    await screen.findByRole('button', { name: 'View photos' })
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, after_id: 'm-199' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() => expect(lists()).toHaveLength(3))
    expect(lists()[2]).toStrictEqual({ limit: 100, after_id: 'm-199' })
    await go('Previous page')
    await screen.findByText('Page 1')
  })
  it('shows the existing controls: Refresh, create identity, Add bucket routing, per-row View, Edit, Remove', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    expect(screen.getByRole('button', { name: 'Edit archive' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove archive' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Add bucket routing/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Create virtual identity/ })).toBeTruthy()
    expect(shownNames()).toHaveLength(100)
    expect(next().disabled).toBe(false)
  })
})

const field = () => screen.getByLabelText('Search bucket routing by virtual bucket name') as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const live = () => field().closest('.mapping-search')!.querySelector('[aria-live="polite"]')!
const listed = () => waitFor(() => expect(live().textContent).toMatch(/are listed\.|No virtual bucket name/))
const prefixed = () => lists().filter(query => 'virtual_bucket_name_prefix' in query)
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(done => { resolve = done }); return { promise, resolve } }

describe('US6-1: typing, debounce and Enter', () => {
  it('sends nothing before 300 ms idle, then one request with exactly the prefix, limit and no cursor', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    const typed = performance.now()
    type('pho')
    type('photos')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await listed()
    expect(calls.at(-1)!.at - typed).toBeGreaterThanOrEqual(295)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, virtual_bucket_name_prefix: 'photos' }])
    expect(shownNames()).toEqual(['photos', 'photos-archive'])
  })
  it('Enter sends at once and the pending timer does not send it a second time', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('photos-')
    enter()
    await listed()
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, virtual_bucket_name_prefix: 'photos-' }])
  })
  it('labels the results with the term and the declared order, with no count, and keeps the term out of URL and storage', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('PHOTOS')
    enter()
    await listed()
    expect(await screen.findByText('Bucket routing whose virtual bucket name starts with "PHOTOS"')).toBeTruthy()
    expect(screen.getByText(/ordered by virtual bucket name/i)).toBeTruthy()
    expect(live().textContent).toMatch(/starts with "PHOTOS"/)
    expect(document.body.textContent).not.toMatch(/\d+ (?:mappings? )?(?:match|found|result)/i)
    expect(field().maxLength).toBe(63)
    expect(window.location.search + window.location.hash).toBe('')
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('PHOTOS')
  })
})

describe('US6-1: paging and term changes', () => {
  it('pages with the same prefix and cursor; a changed term restarts at page 1 without a cursor', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('logs')
    enter()
    await listed()
    await screen.findByRole('button', { name: 'View logs-001' })
    await go('Next page')
    await screen.findByRole('button', { name: 'View logs-101' })
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, virtual_bucket_name_prefix: 'logs' }, { limit: 100, virtual_bucket_name_prefix: 'logs', after_id: 'm-200' }])
    type('logs-01')
    enter()
    await listed()
    await screen.findByRole('button', { name: 'View logs-010' })
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(lists().at(-1)).toStrictEqual({ limit: 100, virtual_bucket_name_prefix: 'logs-01' })
  })
  it('requests no page the operator did not open', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('photos')
    enter()
    await listed()
    expect(next().disabled).toBe(true)
    await wait(100)
    expect(lists()).toHaveLength(2)
    expect(calls.filter(call => call.op === 'listVirtualMappings')).toHaveLength(2)
  })
})

describe('US6-1: empty and invalid terms', () => {
  it('clearing (typing, Clear search, Escape) returns to the normal list with the unchanged request', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('photos')
    enter()
    await listed()
    expect(shownNames()).toEqual(['photos', 'photos-archive'])
    type('')
    await screen.findByRole('button', { name: 'View archive' })
    expect(lists().at(-1)).toStrictEqual({ limit: 100 })
    expect(screen.queryByText(/whose virtual bucket name starts with/)).toBeNull()
    type('photos')
    enter()
    await listed()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(field().value).toBe('')
    await screen.findByRole('button', { name: 'View archive' })
    type('x')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('')
    await wait(400)
    expect(prefixed()).toHaveLength(2)
  })
  it('a term the contract would reject sends nothing, says why, shows no list, and Refresh/Retry stay blocked too', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('photos_1')
    enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    expect(field().getAttribute('aria-invalid')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await wait(400)
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(screen.queryByRole('button', { name: 'View archive' })).toBeNull()
    expect(screen.queryByText('Page 1')).toBeNull()
    expect(screen.queryByText(/whose virtual bucket name starts with/)).toBeNull()
    type('photos')
    enter()
    await listed()
    expect(field().getAttribute('aria-invalid')).toBeNull()
    expect(shownNames()).toEqual(['photos', 'photos-archive'])
  })
  it('a term longer than 63 characters is not sent', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    fireEvent.change(field(), { target: { value: 'a'.repeat(64) } })
    enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    expect(lists()).toStrictEqual([{ limit: 100 }])
  })
})

describe('US6-1: no match, 400, late results', () => {
  it('no match: a polite message names the term and no rows are shown', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('nomatch')
    enter()
    await waitFor(() => expect(live().textContent).toBe('No virtual bucket name starts with "nomatch".'))
    expect(shownNames()).toEqual([])
  })
  it('a 400 shows the error for the search, never an unfiltered list, is not repeated, and clearing restores the list', async () => {
    const serve = backend(catalog())
    install(query => { if (query.virtual_bucket_name_prefix) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.'); return serve(query) })
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('photos')
    enter()
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    expect(shownNames()).toEqual([])
    await wait(100)
    expect(prefixed()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByRole('button', { name: 'View archive' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('only one search is in flight: the earlier one is aborted and its late answer is never shown', async () => {
    const serve = backend(catalog())
    const slow = deferred<unknown>()
    const signals: Record<string, AbortSignal | undefined> = {}
    install(async (query, signal) => {
      if (query.virtual_bucket_name_prefix) signals[query.virtual_bucket_name_prefix] = signal
      if (query.virtual_bucket_name_prefix === 'lo') return slow.promise
      return serve(query)
    })
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    type('lo')
    enter()
    await waitFor(() => expect(lists()).toHaveLength(2))
    type('photos')
    enter()
    await listed()
    expect(signals.lo?.aborted).toBe(true)
    slow.resolve(serve({ limit: 100, virtual_bucket_name_prefix: 'lo' }))
    await wait(50)
    expect(shownNames()).toEqual(['photos', 'photos-archive'])
  })
})

describe('409 for a vanished cursor (search only)', () => {
  it('restarts from page 1 under the same search with the 10 s production cache, re-reading the first page, once, without a loop', async () => {
    const serve = backend(catalog())
    let vanish = false
    install(query => (vanish && query.after_id ? { status: 409 } : serve(query)))
    renderPage(10_000)
    await screen.findByRole('button', { name: 'View archive' })
    type('logs')
    enter()
    await listed()
    await screen.findByRole('button', { name: 'View logs-001' })
    vanish = true
    await go('Next page')
    await screen.findByText(/changed while you were paging/i)
    await screen.findByRole('button', { name: 'View logs-001' })
    expect(screen.getByText('Page 1')).toBeTruthy()
    await wait(100)
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, virtual_bucket_name_prefix: 'logs' }, { limit: 100, virtual_bucket_name_prefix: 'logs', after_id: 'm-200' }, { limit: 100, virtual_bucket_name_prefix: 'logs' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('a 409 without a search is an ordinary error, not a restart', async () => {
    const serve = backend(catalog())
    install(query => (query.after_id ? { status: 409 } : serve(query)))
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    await go('Next page')
    expect((await screen.findByRole('alert')).textContent).toContain('conflicts')
    expect(screen.getByText('Page 2')).toBeTruthy()
    expect(screen.queryByText(/changed while you were paging/i)).toBeNull()
  })
})

describe('review round 1: focus and background requests', () => {
  it('P2-1: a detail dialog stays open when a new search removes its row, and closing it puts focus on the search field', async () => {
    install()
    renderPage()
    await screen.findByRole('button', { name: 'View archive' })
    screen.getByRole('button', { name: 'View archive' }).focus()
    fireEvent.click(screen.getByRole('button', { name: 'View archive' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('m-001')
    type('photos')
    enter()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'View archive' })).toBeNull())
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(within(screen.getByRole('dialog')).getByText('m-001')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(field()))
  })
  it('P2-1: with the opener still present, focus returns to it as before', async () => {
    install()
    renderPage()
    const opener = await screen.findByRole('button', { name: 'View archive' })
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole('dialog')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })
  it('P2-2: returning to the tab does not re-send the current search page (FR-182); without a search the app default refresh stays', async () => {
    install()
    renderPage(0, { refetchOnWindowFocus: 'always', refetchOnReconnect: true })
    await screen.findByRole('button', { name: 'View archive' })
    const comeBack = async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      window.dispatchEvent(new Event('visibilitychange'))
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      window.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('online'))
      await wait(150)
    }
    await comeBack()
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100 }])
    type('photos')
    enter()
    await listed()
    const before = lists().length
    await comeBack()
    expect(lists()).toHaveLength(before)
    // Explicit Refresh still re-reads the search page.
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await waitFor(() => expect(lists()).toHaveLength(before + 1))
    expect(lists().at(-1)).toStrictEqual({ limit: 100, virtual_bucket_name_prefix: 'photos' })
  })
})
