// @vitest-environment jsdom
// T015 (#242), US5-5..US5-9: search S3 identities by access key or Azure account prefix. Page-level: real page, real router,
// real typing events and real 300 ms timers; only invokeOperation is replaced by the synthetic backend. Synthetic data only.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

import { active, backend, checkedKeys, clickConfirm, id, identityRow, loaded, queryCheckbox, renderPage, resetBackend, selectListed } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const defined = (query?: Record<string, unknown>) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => backend.of('listIdentityProjectionPage').map(call => defined(call.query))
const searches = () => lists().filter(query => 's3_access_key_prefix' in query || 'azure_account_prefix' in query)
const box = () => screen.getByRole('textbox', { name: 'Search identities' }) as HTMLInputElement
const field = () => screen.getByLabelText('Search by', { selector: 'select' }) as HTMLSelectElement
const type = (value: string) => fireEvent.change(box(), { target: { value } })
const enter = () => fireEvent.keyDown(box(), { key: 'Enter' })
const sleep = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
const status = () => document.querySelector('.identity-search-status')!.textContent
const next = async () => {
  await waitFor(() => expect((screen.getByRole('button', { name: 'Next identity page' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
}
const chooseView = (value: string) => fireEvent.change(screen.getByLabelText('View', { selector: 'select' }), { target: { value } })
const key = (n: number) => `KEY${String(n).padStart(3, '0')}`

function seed() {
  backend.page(null, [identityRow(1), active(2), identityRow(3)], null)
  backend.search = query => ({ items: [identityRow(10), identityRow(11)], next: null, ...(query ? {} : {}) })
}

describe('US5-5: search by access key or Azure account', () => {
  it('offers a labelled search with an access key / Azure account choice and sends nothing until a term is typed', async () => {
    seed()
    renderPage()
    await loaded()
    expect(Array.from(field().options).map(option => option.textContent)).toEqual(['Access key', 'Azure account'])
    expect(box().maxLength).toBe(20)
    expect(lists()).toEqual([{ limit: 100 }])
    // The exact finder of US1 stays next to it.
    expect(screen.getByRole('textbox', { name: 'Find identity by exact access key' })).toBeTruthy()
  })

  it('sends one request after 300 ms of idle typing with exactly the prefix, limit and no cursor', async () => {
    seed()
    renderPage()
    await loaded()
    type('K'); type('KE'); type('KEY')
    await sleep(150)
    expect(searches()).toEqual([])
    await screen.findByText(key(10))
    expect(searches()).toEqual([{ limit: 100, s3_access_key_prefix: 'KEY' }])
    expect(lists()).toHaveLength(2)
    await sleep(400)
    expect(searches()).toHaveLength(1)
  })

  it('commits at once on Enter and does not send again when the debounce would have fired', async () => {
    seed()
    renderPage()
    await loaded()
    type('KEY')
    enter()
    await screen.findByText(key(10))
    expect(searches()).toEqual([{ limit: 100, s3_access_key_prefix: 'KEY' }])
    await sleep(450)
    expect(searches()).toHaveLength(1)
    enter()
    await sleep(50)
    expect(searches()).toHaveLength(1)
  })

  it('searches the Azure account with azure_account_prefix only, and a field change re-sends the same term under the other parameter', async () => {
    seed()
    renderPage()
    await loaded()
    fireEvent.change(field(), { target: { value: 'azure_account' } })
    expect(box().maxLength).toBe(255)
    type('synth'); enter()
    await screen.findByText(key(10))
    expect(searches()).toEqual([{ limit: 100, azure_account_prefix: 'synth' }])
    fireEvent.change(field(), { target: { value: 'access_key' } })
    await waitFor(() => expect(searches()).toHaveLength(2))
    expect(searches()[1]).toEqual({ limit: 100, s3_access_key_prefix: 'synth' })
    expect(searches().every(query => !('s3_access_key_prefix' in query && 'azure_account_prefix' in query))).toBe(true)
  })

  it('labels results with the term and the declared order, shows no count and no server total', async () => {
    seed()
    renderPage()
    await loaded()
    type('key'); enter()
    await screen.findByText(key(10))
    expect(status()).toContain('Identities whose access key starts with "key"')
    expect(status()).toContain('ordered by access key (stored upper case), then id')
    expect(status()).toContain('Upper and lower case letters match alike')
    expect(status()).not.toMatch(/\d+ (results|matches|identities found)|of \d+/i)
    expect(backend.of('getAdminIdentityCleanupSummary')).toEqual([])
    fireEvent.change(field(), { target: { value: 'azure_account' } })
    await waitFor(() => expect(status()).toContain('Identities whose Azure account starts with "key"'))
    expect(status()).toContain('ordered by Azure account in lower case (byte order), then id')
  })

  it('says what the search covers and keeps the status in a polite live region', async () => {
    seed()
    renderPage()
    await loaded()
    expect(screen.getByText(/Searches the start of the access key or Azure account of S3 identities in the current view/)).toBeTruthy()
    const live = document.querySelector('.identity-search-status')!
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(live.getAttribute('aria-atomic')).toBe('true')
    expect(box().getAttribute('aria-describedby')).toContain(live.id)
  })

  it('stores nothing: no URL parameter, no web storage', async () => {
    seed()
    renderPage()
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(10))
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0)
    expect(window.location.search).toBe('')
  })
})

describe('US5-6: empty, cleared and invalid terms', () => {
  it('clearing by button, Escape or deleting the text sends the normal list request and no search', async () => {
    seed()
    renderPage()
    await loaded()
    for (const clear of [() => fireEvent.click(screen.getByRole('button', { name: 'Clear search' })), () => fireEvent.keyDown(box(), { key: 'Escape' }), () => type('')]) {
      type('KEY'); enter()
      await screen.findByText(key(10))
      const before = lists().length
      clear()
      await screen.findByText(key(3))
      expect(box().value).toBe('')
      expect(lists().slice(before)).toEqual([{ limit: 100 }])
    }
    expect(status()).toBe('')
  })

  it('returns focus to the field after the clear button', async () => {
    seed()
    renderPage()
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(10))
    const button = screen.getByRole('button', { name: 'Clear search' })
    button.focus()
    fireEvent.click(button)
    expect(document.activeElement).toBe(box())
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })

  it.each([
    ['access_key', 'KEY 1'],
    ['access_key', 'KEY-1'],
    ['access_key', 'K'.repeat(21)],
    ['azure_account', 'has space'],
    ['azure_account', 'café'],
    ['azure_account', 'a'.repeat(256)],
  ])('sends nothing for the invalid %s term %j, says so, and shows no list that could pass as results', async (which, term) => {
    seed()
    renderPage()
    await loaded()
    fireEvent.change(field(), { target: { value: which } })
    type(term); enter()
    await waitFor(() => expect(status()).toContain('Not searched'))
    await sleep(400)
    expect(searches()).toEqual([])
    expect(lists()).toEqual([{ limit: 100 }])
    expect(screen.queryByText(key(3))).toBeNull()
    expect(box().getAttribute('aria-invalid')).toBe('true')
    type('')
    await screen.findByText(key(3))
    expect(status()).toBe('')
  })

  it('shows the no-result message in the polite region, and the normal list returns on clear', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.search = () => ({ items: [], next: null })
    renderPage()
    await loaded()
    type('ZZZ'); enter()
    await waitFor(() => expect(status()).toBe('No identities whose access key starts with "ZZZ".'))
    expect(screen.queryByText(key(1))).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText(key(1))
  })
})

describe('US5-2 paging, late results, errors', () => {
  it('pages with the same prefix and the returned cursor, and restarts at page 1 when the term changes', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.search = query => query.after_id ? { items: [identityRow(22)], next: null } : { items: [identityRow(21)], next: id(21) }
    renderPage()
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(21))
    await next()
    await screen.findByText(key(22))
    expect(screen.getByText('Page 2')).toBeTruthy()
    expect(searches()).toEqual([{ limit: 100, s3_access_key_prefix: 'KEY' }, { limit: 100, s3_access_key_prefix: 'KEY', after_id: id(21) }])
    type('KEY0'); enter()
    await waitFor(() => expect(searches()).toHaveLength(3))
    expect(searches()[2]).toEqual({ limit: 100, s3_access_key_prefix: 'KEY0' })
    await screen.findByText(key(21))
    expect(screen.getByText('Page 1')).toBeTruthy()
  })

  it('drops a late answer of an earlier term and aborts its request', async () => {
    backend.page(null, [identityRow(1)], null)
    let release: (() => void) | undefined
    backend.search = query => query.s3_access_key_prefix === 'AAA'
      ? new Promise(resolve => { release = () => resolve({ items: [identityRow(31)], next: null }) })
      : { items: [identityRow(32)], next: null }
    renderPage()
    await loaded()
    type('AAA'); enter()
    await waitFor(() => expect(searches()).toHaveLength(1))
    type('BBB'); enter()
    await screen.findByText(key(32))
    expect(backend.searchSignals[0]?.aborted).toBe(true)
    await act(async () => { release?.() })
    expect(screen.queryByText(key(31))).toBeNull()
    expect(status()).toContain('"BBB"')
  })

  it('shows a 400 for the search, never an unfiltered list as results, and clearing restores the list', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.search = () => { throw new ApiError(400, 'The request is invalid. Review the entered values and try again.') }
    renderPage()
    await loaded()
    type('KEY'); enter()
    await waitFor(() => expect(status()).toContain('The search for "KEY" failed'))
    expect(screen.getByRole('alert').textContent).toContain('The request is invalid')
    expect(screen.queryByText(key(1))).toBeNull()
    expect(lists().filter(query => !('s3_access_key_prefix' in query))).toEqual([{ limit: 100 }])
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText(key(1))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('restarts from page 1 with a message when a prefix cursor vanished (409), once, without looping', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.search = query => {
      if (query.after_id) throw new ApiError(409, 'The resource changed.')
      return { items: [identityRow(21)], next: id(21) }
    }
    renderPage()
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(21))
    await next()
    await waitFor(() => expect(status()).toContain('changed while paging'))
    await screen.findByText(key(21))
    expect(screen.getByText('Page 1')).toBeTruthy()
    await sleep(300)
    expect(searches()).toEqual([
      { limit: 100, s3_access_key_prefix: 'KEY' },
      { limit: 100, s3_access_key_prefix: 'KEY', after_id: id(21) },
      { limit: 100, s3_access_key_prefix: 'KEY' },
    ])
    expect(screen.queryByRole('alert')).toBeNull()
    await next()
    await waitFor(() => expect(searches()).toHaveLength(4))
    expect(status()).not.toContain('changed while paging')
  })
})

describe('US5-5 composition with the views and the cleanup', () => {
  it('Direct view: access_mode=direct plus the prefix', async () => {
    backend.page(null, [identityRow(1, { access_mode: 'direct' })], null)
    backend.search = () => ({ items: [identityRow(41, { access_mode: 'direct' })], next: null })
    renderPage()
    await loaded()
    chooseView('direct')
    await screen.findByRole('heading', { name: 'Direct mappings' })
    type('KEY'); enter()
    await screen.findByText(key(41))
    expect(searches()).toEqual([{ limit: 100, access_mode: 'direct', s3_access_key_prefix: 'KEY' }])
    // The exact finder stays hidden in the Direct view, as before.
    expect(screen.queryByRole('textbox', { name: 'Find identity by exact access key' })).toBeNull()
  })

  it('Unmapped virtual only view: mapping_state plus the prefix; the server total stays the total of all unmapped identities', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.unmapped(null, [identityRow(11)], null)
    backend.summary = () => ({ unmapped_virtual_count: 235, truncated: false, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z' })
    backend.search = () => ({ items: [identityRow(12)], next: null })
    renderPage('/?mode=unmapped')
    await screen.findByText(key(11))
    await screen.findByText(/235 unmapped virtual identities, as of/)
    type('KEY'); enter()
    await screen.findByText(key(12))
    expect(searches()).toEqual([{ limit: 100, mapping_state: 'unmapped_virtual', s3_access_key_prefix: 'KEY' }])
    expect(screen.getByText(/235 unmapped virtual identities, as of/)).toBeTruthy()
    expect(screen.getByText('This total counts all unmapped virtual identities, not only the search results.')).toBeTruthy()
    expect(backend.of('getAdminIdentityCleanupSummary')).toHaveLength(1)
  })

  it('keeps the selection across a search, a term change and a clear, and a run deletes exactly the selected ids', async () => {
    backend.page(null, [identityRow(1), identityRow(2), active(3)], null)
    backend.search = query => query.s3_access_key_prefix === 'KEY01' ? { items: [identityRow(10), identityRow(11)], next: null } : { items: [identityRow(30)], next: null }
    renderPage()
    await loaded()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select KEY001 for cleanup' }))
    type('KEY01'); enter()
    await screen.findAllByText(key(10))
    // KEY001 is not in the results but stays selected and is not announced as removed.
    expect(screen.getByRole('button', { name: 'Delete selected (1)' })).toBeTruthy()
    expect(screen.queryByText(/Removed from the selection/)).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select KEY010 for cleanup' }))
    type('ZZZ'); enter()
    await screen.findAllByText(key(30))
    expect(screen.queryByText(/Removed from the selection/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findAllByText(key(2))
    expect(checkedKeys()).toEqual(['KEY001'])
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (2)' }))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await clickConfirm(open, 'Delete 2 identities')
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.deletes()).toEqual(['KEY001', 'KEY010'])
    expect(backend.reviewCalls()).toEqual([id(1), id(10)])
  })

  it('"Select listed candidates" adds only the candidates of the displayed search results, and a view change still clears the selection', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.search = () => ({ items: [identityRow(10), active(11), identityRow(12)], next: null })
    renderPage()
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(10))
    selectListed()
    expect(checkedKeys()).toEqual(['KEY010', 'KEY012'])
    chooseView('direct')
    await screen.findByRole('heading', { name: 'Direct mappings' })
    expect(queryCheckbox(key(10))).toBeNull()
    // The term stays while the view changes (it composes with it), the selection does not.
    chooseView('all')
    await screen.findByText(key(10))
    expect(box().value).toBe('KEY')
    expect(searches().at(-1)).toEqual({ limit: 100, s3_access_key_prefix: 'KEY' })
    expect((screen.getByRole('button', { name: 'Delete selected (0)' }) as HTMLButtonElement).disabled).toBe(true)
    expect(checkedKeys()).toEqual([])
  })

  it('readiness deep link: the readiness candidate rule is unchanged by a search', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
    backend.search = () => ({ items: [identityRow(10)], next: null })
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    await screen.findByText('Readiness candidate:')
    type('KEY'); enter()
    await screen.findByText(key(10))
    expect(screen.getByText('Readiness candidate:')).toBeTruthy()
    expect(backend.calls.filter(call => call.operation === 'getIdentityProjection').map(call => call.path)).toEqual([{ credential_id: id(900) }])
    selectListed()
    expect(checkedKeys()).toEqual(['KEY010'])
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
  })
})

describe('keyboard and structure (FR-180)', () => {
  it('is a labelled search landmark with native controls reachable in order, and has no popup combobox', async () => {
    seed()
    renderPage()
    await loaded()
    const region = screen.getByRole('search', { name: 'Search identities' })
    // Only the native field choice has the combobox role; the prefix field is a plain labelled text box without a popup.
    expect(within(region).getAllByRole('combobox').map(element => element.tagName)).toEqual(['SELECT'])
    expect(box().getAttribute('aria-haspopup')).toBeNull()
    const order = Array.from(region.querySelectorAll('select, input, button')).map(element => element.tagName)
    expect(order).toEqual(['SELECT', 'INPUT'])
    type('KEY'); enter()
    await screen.findByText(key(10))
    expect(Array.from(region.querySelectorAll('select, input, button')).map(element => element.tagName)).toEqual(['SELECT', 'INPUT', 'BUTTON'])
  })
})

describe('review round 1: invalid term, Selected list, vanished cursor with the production cache', () => {
  const refresh = () => fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

  it('an invalid term isolates the ordinary list: no candidates to select, Refresh and Retry send no list request, the selection stays', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    renderPage()
    await loaded()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select KEY001 for cleanup' }))
    type('KEY 1'); enter()
    await waitFor(() => expect(status()).toContain('Not searched'))
    expect(screen.queryByRole('button', { name: 'Select listed candidates on this page' })).toBeNull()
    expect(screen.queryAllByRole('checkbox', { name: /for cleanup/ })).toEqual([])
    expect(screen.queryByText('0 cleanup candidates of 0 identities on this page')).toBeNull()
    const before = lists().length
    refresh()
    await sleep(100)
    expect(lists()).toHaveLength(before)
    // The selection survives and can still be removed or cleared.
    expect(screen.getByRole('button', { name: 'Delete selected (1)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Remove KEY001/ }))
    expect(screen.queryByRole('button', { name: /Delete selected/ })).toBeNull()
  })

  it('keeps the Selected list with Remove and Clear while the search is pending and after it failed', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    let fail: (() => void) | undefined
    backend.search = () => new Promise((_, reject) => { fail = () => reject(new ApiError(400, 'bad')) })
    renderPage()
    await loaded()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select KEY001 for cleanup' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select KEY002 for cleanup' }))
    type('ZZ'); enter()
    await waitFor(() => expect(status()).toContain('Searching'))
    expect(screen.getByRole('button', { name: /Remove KEY001/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Clear selection/ })).toBeTruthy()
    expect(screen.getAllByText(/not on this page/i)).toHaveLength(2)
    await act(async () => { fail?.() })
    await waitFor(() => expect(status()).toContain('failed'))
    expect(screen.getByRole('button', { name: /Remove KEY001/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Remove KEY001/ }))
    expect(screen.getByRole('button', { name: 'Delete selected (1)' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Clear selection/ }))
    expect(screen.queryByRole('button', { name: /Delete selected/ })).toBeNull()
  })

  it('a vanished cursor under the production 10 s cache reads page 1 again: new request, new rows, new cursor', async () => {
    backend.page(null, [identityRow(1)], null)
    let generation = 0
    backend.search = query => {
      if (query.after_id === id(21)) throw new ApiError(409, 'The resource changed.')
      generation += 1
      return generation === 1 ? { items: [identityRow(21)], next: id(21) } : { items: [identityRow(23)], next: id(23) }
    }
    renderPage('/', 10_000)
    await loaded()
    type('KEY'); enter()
    await screen.findByText(key(21))
    await next()
    await waitFor(() => expect(status()).toContain('changed while paging'))
    await screen.findByText(key(23))
    expect(screen.queryByText(key(21))).toBeNull()
    expect(searches()).toEqual([
      { limit: 100, s3_access_key_prefix: 'KEY' },
      { limit: 100, s3_access_key_prefix: 'KEY', after_id: id(21) },
      { limit: 100, s3_access_key_prefix: 'KEY' },
    ])
    await next()
    await waitFor(() => expect(searches().at(-1)).toEqual({ limit: 100, s3_access_key_prefix: 'KEY', after_id: id(23) }))
  })
})
