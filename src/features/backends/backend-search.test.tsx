// @vitest-environment jsdom
// 009 US6-1 (T022 #249): typeahead in the backend picker over listBackendOptions name_prefix. Rendered create dialog, request log, production query defaults.
import { useState, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query'
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { appQueryDefaults } from '../../query-defaults'
import { IdentityCreateDialog } from '../identities/IdentityDialogs'
import { useBackendChoice } from '../identities/use-backend-choice'
import { useBackendSelectorPage } from './backend-selector'
import { backendId, backendOption } from './backend-find.fixtures'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error, retry }: { error: Error; retry?: () => void }) => <div role="alert">{error.message}{retry && <button onClick={retry}>Retry</button>}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  RefreshButton: () => null,
}))
type Query = { limit?: number; after_id?: string; name_prefix?: string }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { path?: Record<string, string>; query?: Query }; signal?: AbortSignal }) => Promise<unknown>>
const names = ['alpha-1', 'alpha-2', 'alpha-3', 'beta-1']
let failure: ((query: Query) => Error | undefined) | undefined

function envelope(items: ReturnType<typeof backendOption>[], next: string | null) { return { items, next_after_id: next, default_page_size: 100, max_page_size: 200 } }
/** Synthetic backend: name order; the cursor is the id of the last row of the previous page (3 per page). */
function server(query: Query) {
  const all = names.map((name, index) => backendOption(index + 1, { name }))
  const prefix = query.name_prefix?.toLowerCase()
  const matching = prefix ? all.filter(item => item.name.startsWith(prefix)) : all
  const start = query.after_id ? matching.findIndex(item => item.id === query.after_id) + 1 : 0
  const slice = matching.slice(start, start + 2)
  return envelope(slice, start + 2 < matching.length ? slice[slice.length - 1].id : null)
}

function Harness() {
  const selector = useBackendSelectorPage()
  const choice = useBackendChoice(selector)
  const [open, setOpen] = useState(true)
  return <><button onClick={() => setOpen(value => !value)}>Toggle dialog</button>{open && <IdentityCreateDialog draft={undefined} directMappingsOnly={false} virtualMapping={false} pending={false} indeterminate={null} error={null} choice={choice} selector={selector} submit={event => event.preventDefault()} close={() => undefined} />}</>
}
const mount = (defaults: ConstructorParameters<typeof QueryClient>[0] = { defaultOptions: { queries: { retry: false } } }) => render(<QueryClientProvider client={new QueryClient(defaults)}><Harness /></QueryClientProvider>)
const lists = () => api.mock.calls.filter(([id]) => id === 'listBackendOptions').map(([, input]) => ({ ...input?.parameters?.query }) as Query)
const field = () => screen.getByRole('combobox', { name: 'Search backends by name' }) as HTMLInputElement
const status = () => document.querySelector('.search-combobox-status')?.textContent
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const idle = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })

beforeEach(() => {
  failure = undefined
  api.mockImplementation(async (op, input) => {
    const query = input?.parameters?.query ?? {}
    if (op === 'listBackendOptions') { const error = failure?.(query); if (error) throw error; return server(query) }
    if (op === 'getBackendOption') return backendOption(Number(input?.parameters?.path?.backend_id.slice(-12)))
    throw new Error(`unexpected request ${op}`)
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('backend picker typeahead (009 US6-1)', () => {
  it('sends nothing before 300 ms idle, then one request with exactly name_prefix, limit and no cursor; labels the term and the order, no count', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    expect(lists()).toEqual([{ limit: 100 }])
    type('ALP')
    await idle(200)
    expect(lists()).toHaveLength(1)
    await waitFor(() => expect(lists()).toEqual([{ limit: 100 }, { limit: 100, name_prefix: 'ALP' }]))
    await waitFor(() => expect(status()).toContain('Backends whose name starts with "ALP"'))
    expect(document.querySelector('.picker-paging-text')?.textContent).toMatch(/ordered by name, ignoring upper and lower case, then by id/)
    expect(document.body.textContent).not.toMatch(/\d+ (matches|backends match)/)
  })

  it('offers the matches in a combobox; arrows and Enter choose one, which stays selected while the operator pages', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    field().focus()
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    const popup = await screen.findByRole('listbox', { name: 'Search backends by name' })
    expect(within(popup).getAllByRole('option').map(item => item.textContent)).toEqual(['alpha-1 / account1', 'alpha-2 / account2'])
    expect(popup.parentElement?.textContent).toContain('More backends start with "alpha" than shown')
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(field().getAttribute('aria-activedescendant')).toBe(within(popup).getAllByRole('option')[1].id)
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect((screen.getByLabelText('Default backend') as HTMLSelectElement).value).toBe(backendId(2))
    expect(document.activeElement).toBe(field())
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await screen.findByRole('option', { name: 'alpha-3' })
    expect((screen.getByLabelText('Default backend') as HTMLSelectElement).value).toBe(backendId(2))
    expect(lists().slice(-1)).toEqual([{ limit: 100, name_prefix: 'alpha', after_id: backendId(2) }])
    expect(api.mock.calls.filter(([id]) => id === 'getBackendOption')).toHaveLength(1)
  })

  it('pages with the same prefix and the returned cursor; a changed term restarts at page 1 with no cursor', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'alpha-2' })
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await screen.findByRole('option', { name: 'alpha-3' })
    type('alpha-1')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100, name_prefix: 'alpha-1' }))
    expect(screen.getByText('Backend option page 1')).toBeTruthy()
  })

  it('an empty field sends no search and shows the normal picker page again', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('beta')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('option', { name: 'alpha-1' })).toBeNull())
    type('')
    await screen.findByRole('option', { name: 'alpha-1' })
    expect(lists().filter(query => 'name_prefix' in query)).toHaveLength(1)
    expect(lists().at(-1)).toEqual({ limit: 100 })
  })

  it('says so when nothing matches, in the polite live region', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('zzz')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(status()).toBe('No backend name starts with "zzz".'))
    expect(document.querySelector('.search-combobox-status')?.getAttribute('aria-live')).toBe('polite')
  })

  it('an invalid term (not in the declared alphabet) is never sent and never replaced by the unfiltered list', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('a b')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(status()).toContain('Not searched'))
    expect(lists()).toEqual([{ limit: 100 }])
    expect(screen.queryByRole('option', { name: 'alpha-1' })).toBeNull()
  })

  it('a 400 is shown for the search, is not retried, and is not replaced by the unfiltered list; clearing restores the normal page', async () => {
    failure = query => query.name_prefix ? new ApiError(400, 'The request is invalid. Review the entered values and try again.') : undefined
    mount({ defaultOptions: appQueryDefaults })
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    await idle(100)
    expect(lists().filter(query => 'name_prefix' in query)).toHaveLength(1)
    expect(screen.queryByRole('option', { name: 'alpha-1' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear backend search' }))
    await screen.findByRole('option', { name: 'alpha-1' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a vanished cursor (409, only with a prefix) restarts once at page 1, re-reads page 1 and says so', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'alpha-2' })
    failure = query => query.name_prefix && query.after_id ? new ApiError(409, 'The list changed.') : undefined
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await waitFor(() => expect(status()).toContain('The list changed while you were paging, so the search restarted at page 1.'))
    await screen.findByRole('option', { name: 'alpha-2' })
    expect(screen.getByText('Backend option page 1')).toBeTruthy()
    expect(lists().slice(-3)).toEqual([{ limit: 100, name_prefix: 'alpha' }, { limit: 100, name_prefix: 'alpha', after_id: backendId(2) }, { limit: 100, name_prefix: 'alpha' }])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not search again on window focus or reconnect (FR-182); the plain picker page still refetches on focus', async () => {
    mount({ defaultOptions: appQueryDefaults })
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'alpha-2' })
    const sent = lists().length
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11_000 })
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); onlineManager.setOnline(false); onlineManager.setOnline(true) })
    await idle(100)
    expect(lists()).toHaveLength(sent)
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Clear backend search' }))
    await screen.findByRole('option', { name: 'alpha-1' })
    await idle(100)
    const plain = lists().length
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11_000 })
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await waitFor(() => expect(lists().length).toBeGreaterThan(plain))
    vi.useRealTimers()
  })

  it('closing the dialog drops the term: the next open shows the normal page', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('beta')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'beta-1' })
    fireEvent.click(screen.getByRole('button', { name: 'Toggle dialog' }))
    fireEvent.click(screen.getByRole('button', { name: 'Toggle dialog' }))
    await screen.findByRole('option', { name: 'alpha-1' })
    expect(field().value).toBe('')
    expect(lists().at(-1)).toEqual({ limit: 100 })
  })

  it('Escape closes the popup first, then clears the term; focus stays in the field and the normal page returns', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    field().focus()
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('listbox')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(field().value).toBe('alpha')
    fireEvent.keyDown(field(), { key: 'Escape' })
    expect(field().value).toBe('')
    expect(document.activeElement).toBe(field())
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100 }))
    expect(screen.getByRole('option', { name: 'alpha-1' })).toBeTruthy()
  })

  it('typing a new term at once invalidates the old matches: no old option, note or "listed" hint can be chosen before the new term is committed; the chosen backend id stays', async () => {
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    field().focus()
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('listbox')
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'Enter' })
    const select = screen.getByLabelText('Default backend') as HTMLSelectElement
    expect(select.value).toBe(backendId(1))
    type('beta')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(status()).not.toContain('alpha')
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(field().hasAttribute('aria-activedescendant')).toBe(false)
    fireEvent.keyDown(field(), { key: 'Enter' }) // no active option: commits "beta", chooses nothing
    expect(select.value).toBe(backendId(1))
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100, name_prefix: 'beta' }))
    expect(lists().slice(1).every(query => query.name_prefix !== undefined)).toBe(true) // no request falls back to the plain list
    await screen.findByRole('option', { name: 'beta-1 / account4' })
    expect(select.value).toBe(backendId(1))
  })

  it('a late answer of a superseded term is never offered', async () => {
    const slow: { resolve?: (value: unknown) => void } = {}
    api.mockImplementation(async (op, input) => {
      const query = input?.parameters?.query ?? {}
      if (op === 'listBackendOptions') {
        if (query.name_prefix === 'alpha') return new Promise(resolve => { slow.resolve = resolve })
        return server(query)
      }
      if (op === 'getBackendOption') return backendOption(Number(input?.parameters?.path?.backend_id.slice(-12)))
      throw new Error(`unexpected request ${op}`)
    })
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(slow.resolve).toBeDefined())
    type('beta')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'beta-1 / account4' })
    await act(async () => { slow.resolve?.(server({ name_prefix: 'alpha' })) })
    await idle(50)
    expect(screen.getByRole('listbox').textContent).toBe('beta-1 / account4')
    expect(status()).toContain('"beta"')
  })

  it('a 400 of the old term is hidden with its Retry once the typed text differs; Retry of the same term still re-sends that term only', async () => {
    failure = query => query.name_prefix === 'alpha' ? new ApiError(400, 'The request is invalid. Review the entered values and try again.') : undefined
    mount()
    await screen.findByRole('option', { name: 'alpha-1' })
    type('alpha')
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    const before = lists().length
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await waitFor(() => expect(lists()).toHaveLength(before + 1))
    expect(lists().at(-1)).toEqual({ limit: 100, name_prefix: 'alpha' })
    type('beta')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
    await idle(50)
    expect(lists().filter(query => query.name_prefix === 'alpha')).toHaveLength(2)
    fireEvent.keyDown(field(), { key: 'Enter' })
    await screen.findByRole('option', { name: 'beta-1 / account4' })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lists().at(-1)).toEqual({ limit: 100, name_prefix: 'beta' })
  })
})
