// @vitest-environment jsdom
// T004 (US2, FR-001/FR-002/FR-030/FR-034): characterization of identity bulk cleanup.
// The real page, real components, real queries and a real router are rendered; only the transport
// (`invokeOperation`) is replaced by a synthetic in-memory backend. Fixtures are synthetic, never real data.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import IdentitiesPage from './IdentitiesPage'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

type Identity = Schema['IdentityProjection']
type Call = { operation: string; path?: Record<string, string>; query?: Record<string, unknown> }

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const identityRow = (n: number, overrides: Partial<Identity> = {}): Identity => ({
  credential_id: id(n), s3_access_key: `KEY${String(n).padStart(3, '0')}`, azure_account: 'syntheticaccount',
  access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
  enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...overrides,
})
const active = (n: number) => identityRow(n, { virtual_bucket_count: 3, policy_attachment_count: 1 })

/** Synthetic backend: pages keyed by `after_id`, a detail store, scripted delete outcomes, a call log. */
class FakeBackend {
  calls: Call[] = []
  pages = new Map<string | null, { items: Identity[]; next: string | null }>()
  detail = new Map<string, Identity>()
  deleteOutcome = new Map<string, 'ok' | '404' | '500' | 'transport'>()
  readFailure = new Map<string, 'transport' | '500'>()
  gate: Promise<void> | null = null
  inFlight = 0
  maxInFlight = 0

  page(after: string | null, items: Identity[], next: string | null) {
    this.pages.set(after, { items, next })
    for (const item of items) this.detail.set(item.credential_id!, item)
  }

  sequence(from = 0) { return this.calls.slice(from).filter(call => ['getIdentityProjection', 'deleteCredential'].includes(call.operation)).map(call => call.operation === 'deleteCredential' ? `DELETE ${call.path?.access_key}` : `GET ${call.path?.credential_id}`) }

  deletes() { return this.calls.filter(call => call.operation === 'deleteCredential').map(call => call.path?.access_key) }

  readonly handler = async (operation: string, input?: { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> } }) => {
    this.calls.push({ operation, path: input?.parameters?.path, query: input?.parameters?.query })
    if (operation === 'listIdentityProjectionPage') {
      const query = input?.parameters?.query ?? {}
      const page = this.pages.get((query.after_id as string | undefined) ?? null) ?? { items: [], next: null }
      const direct = query.access_mode === 'direct'
      return { items: direct ? page.items.filter(item => item.access_mode === 'direct') : page.items, next_after_id: page.next, default_page_size: 100, max_page_size: 200 }
    }
    if (operation === 'getIdentityProjection') {
      const requested = input?.parameters?.path?.credential_id ?? ''
      const failure = this.readFailure.get(requested)
      if (failure === '500') throw new ApiError(500, 'read boom')
      if (failure === 'transport') throw new ApiError(0, 'network', null, 'transport')
      const found = this.detail.get(requested)
      if (!found) throw new ApiError(404, 'not found')
      return found
    }
    if (operation === 'listBackendOptions') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operation === 'getCapabilities') return {}
    if (operation === 'deleteCredential') {
      const key = input?.parameters?.path?.access_key ?? ''
      this.inFlight += 1
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
      try {
        if (this.gate) await this.gate
        const outcome = this.deleteOutcome.get(key) ?? 'ok'
        if (outcome === '404') throw new ApiError(404, 'gone')
        if (outcome === '500') throw new ApiError(500, 'boom')
        if (outcome === 'transport') throw new ApiError(0, 'network', null, 'transport')
        for (const [, page] of this.pages) page.items = page.items.filter(item => item.s3_access_key !== key)
        for (const [credential, found] of this.detail) if (found.s3_access_key === key) this.detail.delete(credential)
        return undefined
      } finally { this.inFlight -= 1 }
    }
    throw new Error(`unexpected operation ${operation}`)
  }
}

let backend: FakeBackend

function NavigationProbe() {
  const navigate = useNavigate()
  return <nav>
    <button onClick={() => navigate('/?finding=identity_no_enabled_mapping&credential_id=' + id(900))}>probe: readiness link</button>
    <button onClick={() => navigate('/')}>probe: clear link</button>
  </nav>
}

function renderPage(url = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><NavigationProbe /><IdentitiesPage /></MemoryRouter></QueryClientProvider>)
}

const checkbox = (key: string) => screen.getByRole('checkbox', { name: `Select ${key} for cleanup` }) as HTMLInputElement
const queryCheckbox = (key: string) => screen.queryByRole('checkbox', { name: `Select ${key} for cleanup` })
const checkedKeys = () => screen.queryAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked).map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
const deleteSelected = (count: number) => screen.getByRole('button', { name: `Delete selected (${count})`, hidden: true }) as HTMLButtonElement
const selectListed = () => fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates' }))
const dialog = () => screen.queryByRole('alertdialog', { name: 'Delete obsolete identities' })
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

async function loaded(firstKey = 'KEY001') {
  await screen.findByText(firstKey)
}

async function confirmRun(count: number) {
  fireEvent.click(deleteSelected(count))
  const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
  fireEvent.click(within(open).getByRole('button', { name: `Delete ${count} identities` }))
}

/** Page one: 25 candidates (KEY001..KEY025) among 100 rows, next page cursor set. */
function seedTwentyFiveCandidates() {
  const rows = Array.from({ length: 100 }, (_, index) => index < 25 ? identityRow(index + 1) : active(index + 1))
  backend.page(null, rows, id(100))
  backend.page(id(100), [identityRow(101), active(102)], null)
}

beforeEach(() => {
  backend = new FakeBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('identity cleanup characterization (old behavior, before US2 changes)', () => {
  describe('list requests and panel visibility (MNC-I1, MNC-I3, MNC-I10)', () => {
    it('requests limit 100 without access_mode in the All view and shows the panel text with candidates', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      const list = backend.calls.filter(call => call.operation === 'listIdentityProjectionPage')
      expect(list).toHaveLength(1)
      expect(list[0].query).toEqual({ limit: 100, after_id: undefined, access_mode: undefined })
      const panel = screen.getByRole('region', { name: 'Obsolete identity cleanup' })
      expect(within(panel).getByText('Cleanup candidates')).toBeTruthy()
      expect(panel.textContent).toContain('Virtual identities with no mappings, plus the identity selected from configuration readiness. Deletion also removes any mappings and policy attachments shown below; other dependencies may block deletion.')
      expect(within(panel).getByRole('button', { name: 'Select listed candidates' })).toBeTruthy()
      expect(screen.getByRole('columnheader', { name: 'Select' })).toBeTruthy()
      expect(deleteSelected(0).disabled).toBe(true)
      expect(queryCheckbox('KEY001')).toBeTruthy()
      expect(queryCheckbox('KEY030')).toBeNull() // active identity (3 mappings) is not selectable
    })

    it('shows no panel, no Select column and no summary in the Direct view, and asks for access_mode=direct', async () => {
      backend.page(null, [identityRow(1, { access_mode: 'direct', virtual_bucket_count: 0 }), identityRow(2)], null)
      renderPage('/?mode=direct')
      await screen.findByText('KEY001')
      const list = backend.calls.filter(call => call.operation === 'listIdentityProjectionPage')
      expect(list[0].query).toEqual({ limit: 100, after_id: undefined, access_mode: 'direct' })
      expect(screen.queryByRole('region', { name: 'Obsolete identity cleanup' })).toBeNull()
      expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(screen.queryByText(/cleanup candidates/i)).toBeNull()
      expect(screen.queryByText(/on this page/i)).toBeNull()
    })

    it('shows no panel and no Select column when the All view has no candidates', async () => {
      backend.page(null, [active(1), active(2), identityRow(3, { access_mode: 'direct' })], null)
      renderPage()
      await screen.findByText('KEY001')
      expect(screen.queryByRole('region', { name: 'Obsolete identity cleanup' })).toBeNull()
      expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
      expect(screen.queryByRole('button', { name: /Delete selected/ })).toBeNull()
    })

    it('does not offer direct identities as candidates even with no mappings', async () => {
      backend.page(null, [identityRow(1, { access_mode: 'direct' }), identityRow(2)], null)
      renderPage()
      await screen.findByText('KEY001')
      expect(queryCheckbox('KEY001')).toBeNull()
      expect(queryCheckbox('KEY002')).toBeTruthy()
    })
  })

  describe('selection (MNC-I4, MNC-I5)', () => {
    it('selects the first 20 of 25 candidates, ignores a 21st manual check, and leaves the rest unselected', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      selectListed()
      const first20 = Array.from({ length: 20 }, (_, index) => `KEY${String(index + 1).padStart(3, '0')}`)
      expect(checkedKeys()).toEqual(first20)
      expect(deleteSelected(20).disabled).toBe(false)
      fireEvent.click(checkbox('KEY021'))
      expect(checkbox('KEY021').checked).toBe(false)
      expect(checkedKeys()).toEqual(first20)
      expect(deleteSelected(20)).toBeTruthy()
    })

    it('lets the operator uncheck one and then check the 21st (cap is on the selection size)', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      selectListed()
      fireEvent.click(checkbox('KEY001'))
      expect(deleteSelected(19)).toBeTruthy()
      fireEvent.click(checkbox('KEY021'))
      expect(checkbox('KEY021').checked).toBe(true)
      expect(deleteSelected(20)).toBeTruthy()
    })

    it('shows one confirmation with the old title, description, count label and per-identity impact', async () => {
      backend.page(null, [identityRow(1), identityRow(2, { virtual_bucket_count: 0, policy_attachment_count: 2 }), active(3)], null)
      renderPage()
      await loaded()
      fireEvent.click(checkbox('KEY001'))
      fireEvent.click(checkbox('KEY002'))
      fireEvent.click(deleteSelected(2))
      const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      expect(open.textContent).toContain('Deletes each selected identity through the existing audited operation. Completed deletions are not rolled back if a later item fails.')
      expect(within(open).getByRole('button', { name: 'Delete 2 identities' })).toBeTruthy()
      const items = within(open).getAllByRole('listitem').map(item => item.textContent)
      expect(items).toEqual(['KEY001: 0 mappings, 0 policy attachments', 'KEY002: 0 mappings, 2 policy attachments'])
      expect(backend.deletes()).toEqual([])
    })
  })

  describe('running the cleanup (MNC-I7, MNC-I8, FR-034)', () => {
    it('sends DELETE exactly for the confirmed keys in selection order, one at a time, and leaves others untouched', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      selectListed()
      let release: () => void = () => undefined
      backend.gate = new Promise<void>(resolve => { release = resolve })
      await confirmRun(20)
      await waitFor(() => expect(backend.deletes()).toHaveLength(1)) // second is not sent while the first is in flight
      await settle()
      expect(backend.deletes()).toEqual(['KEY001'])
      backend.gate = null
      release()
      await screen.findByText('20 deleted, 0 failed, 0 need verification.')
      expect(backend.deletes()).toEqual(Array.from({ length: 20 }, (_, index) => `KEY${String(index + 1).padStart(3, '0')}`))
      expect(backend.maxInFlight).toBe(1)
      expect(dialog()).toBeNull()
      // Unselected candidates and active identities were not touched.
      expect(backend.deletes()).not.toContain('KEY021')
      expect(backend.deletes()).not.toContain('KEY030')
    })

    it('refreshes the list after the run so deleted rows disappear and remaining candidates stay', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      selectListed()
      await confirmRun(20)
      await screen.findByText('20 deleted, 0 failed, 0 need verification.')
      await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
      expect(screen.getByText('KEY021')).toBeTruthy()
      expect(checkedKeys()).toEqual([])
      expect(screen.getByRole('button', { name: 'Select listed candidates' })).toBeTruthy()
      expect(deleteSelected(0).disabled).toBe(true)
    })

    it('counts a 404 from the delete as deleted', async () => {
      backend.page(null, [identityRow(1), identityRow(2)], null)
      backend.deleteOutcome.set('KEY001', '404')
      renderPage()
      await loaded()
      selectListed()
      await confirmRun(2)
      await screen.findByText('2 deleted, 0 failed, 0 need verification.')
      expect(backend.deletes()).toEqual(['KEY001', 'KEY002'])
      expect(screen.queryByRole('list', { name: '' })).toBeNull()
    })

    it('lists failed and indeterminate identities by access key and keeps exactly them selected', async () => {
      backend.page(null, [identityRow(1), identityRow(2), identityRow(3), identityRow(4)], null)
      backend.deleteOutcome.set('KEY002', '500')
      backend.deleteOutcome.set('KEY003', 'transport')
      renderPage()
      await loaded()
      selectListed()
      await confirmRun(4)
      const result = (await screen.findByText('2 deleted, 1 failed, 1 need verification.')).closest('[role="status"]') as HTMLElement
      expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY002: deletion failed', 'KEY003: deletion outcome needs verification'])
      expect(backend.deletes()).toEqual(['KEY001', 'KEY002', 'KEY003', 'KEY004']) // a failure does not stop the run
      await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
      expect(checkedKeys()).toEqual(['KEY002', 'KEY003'])
      expect(deleteSelected(2)).toBeTruthy()
      expect(dialog()).toBeNull()
    })

    it('clears the previous result and failure list when a checkbox is toggled', async () => {
      backend.page(null, [identityRow(1), identityRow(2)], null)
      backend.deleteOutcome.set('KEY001', '500')
      renderPage()
      await loaded()
      selectListed()
      await confirmRun(2)
      await screen.findByText('1 deleted, 1 failed, 0 need verification.')
      expect(screen.getByText('KEY001: deletion failed')).toBeTruthy()
      fireEvent.click(checkbox('KEY001'))
      expect(screen.queryByText(/deleted, .* failed/)).toBeNull()
      expect(screen.queryByText('KEY001: deletion failed')).toBeNull()
    })

    it('does not send anything when the confirmation is cancelled', async () => {
      backend.page(null, [identityRow(1)], null)
      renderPage()
      await loaded()
      selectListed()
      fireEvent.click(deleteSelected(1))
      const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      fireEvent.click(within(open).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(dialog()).toBeNull())
      expect(backend.deletes()).toEqual([])
      expect(checkedKeys()).toEqual(['KEY001'])
    })
  })

  describe('readiness deep link (MNC-I2, MNC-I3)', () => {
    const link = `/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`

    it('adds an off-page readiness identity as a candidate, shows its line, and deletes it with the selection', async () => {
      backend.page(null, [identityRow(1), active(2)], null)
      backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2, policy_attachment_count: 1 }))
      renderPage(link)
      await screen.findByText('Readiness candidate:')
      expect(screen.getByText('KEY900').tagName).toBe('CODE')
      expect(backend.calls.filter(call => call.operation === 'getIdentityProjection').map(call => call.path)).toEqual([{ credential_id: id(900) }])
      expect(screen.getByRole('region', { name: 'Obsolete identity cleanup' })).toBeTruthy()
      selectListed()
      expect(deleteSelected(2)).toBeTruthy()
      fireEvent.click(deleteSelected(2))
      const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      expect(within(open).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: 0 mappings, 0 policy attachments', 'KEY900: 2 mappings, 1 policy attachments'])
      fireEvent.click(within(open).getByRole('button', { name: 'Delete 2 identities' }))
      await screen.findByText('2 deleted, 0 failed, 0 need verification.')
      expect(backend.deletes()).toEqual(['KEY001', 'KEY900'])
    })

    it('shows the panel for an off-page readiness candidate even when no listed row is a candidate', async () => {
      backend.page(null, [active(1)], null)
      backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
      renderPage(link)
      await screen.findByText('Readiness candidate:')
      // Quirk of the old code: the readiness candidate makes the Select column appear although no listed row has a checkbox.
      expect(screen.queryAllByRole('checkbox')).toEqual([])
      expect(deleteSelected(0).disabled).toBe(true)
    })

    it('treats a readiness identity that is on the page as one candidate with no separate readiness line, even with mappings', async () => {
      backend.page(null, [identityRow(900, { virtual_bucket_count: 4 }), identityRow(1)], null)
      renderPage(link)
      await screen.findByText('KEY900')
      expect(screen.queryByText('Readiness candidate:')).toBeNull()
      selectListed()
      expect(checkedKeys()).toEqual(['KEY900', 'KEY001'])
      expect(deleteSelected(2)).toBeTruthy()
    })

    it('does not offer a direct readiness identity as a candidate', async () => {
      backend.page(null, [active(1)], null)
      backend.detail.set(id(900), identityRow(900, { access_mode: 'direct', virtual_bucket_count: 0 }))
      renderPage(link)
      await screen.findByText('KEY001')
      await settle()
      expect(screen.queryByRole('region', { name: 'Obsolete identity cleanup' })).toBeNull()
    })
  })

  describe('navigation boundaries clear the selection and never send (MNC-I9)', () => {
    it('page change (next and previous) clears the selection; the old code leaves the confirmation open', async () => {
      seedTwentyFiveCandidates()
      renderPage()
      await loaded()
      selectListed()
      fireEvent.click(deleteSelected(20))
      await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      // The modal hides the page from the accessibility tree; the boundary is reachable programmatically (hidden: true).
      fireEvent.click(screen.getByRole('button', { name: 'Next identity page', hidden: true }))
      await screen.findByText('KEY101')
      expect(checkedKeys()).toEqual([])
      expect(deleteSelected(0).disabled).toBe(true)
      // OLD BEHAVIOR (differs from the MNC-I9 wording and US2-7): a page change clears the selection but the
      // confirmation stays open, now listing 0 identities. Confirming it sends nothing. Reported to the lead.
      const stale = within(dialog()!)
      expect(stale.getByRole('button', { name: 'Delete 0 identities' })).toBeTruthy()
      expect(stale.queryAllByRole('listitem')).toEqual([])
      fireEvent.click(stale.getByRole('button', { name: 'Delete 0 identities' }))
      await settle()
      expect(backend.deletes()).toEqual([])
      fireEvent.click(within(dialog()!).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(dialog()).toBeNull())
      fireEvent.click(screen.getByRole('button', { name: 'Previous identity page' }))
      await loaded()
      expect(checkedKeys()).toEqual([])
      expect(backend.deletes()).toEqual([])
    })

    it('view change', async () => {
      backend.page(null, [identityRow(1), identityRow(2, { access_mode: 'direct' })], null)
      renderPage()
      await loaded()
      selectListed()
      fireEvent.click(deleteSelected(1))
      await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      fireEvent.change(screen.getByLabelText('View', { selector: 'select' }), { target: { value: 'direct' } })
      await screen.findByRole('heading', { name: 'Direct mappings' })
      expect(dialog()).toBeNull()
      fireEvent.change(screen.getByLabelText('View', { selector: 'select' }), { target: { value: 'all' } })
      await screen.findByText('KEY001')
      expect(checkedKeys()).toEqual([])
      expect(deleteSelected(0).disabled).toBe(true)
      expect(dialog()).toBeNull()
      expect(backend.deletes()).toEqual([])
    })

    it('readiness link change', async () => {
      backend.page(null, [identityRow(1)], null)
      backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
      renderPage()
      await loaded()
      selectListed()
      expect(checkedKeys()).toEqual(['KEY001'])
      fireEvent.click(deleteSelected(1))
      await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
      fireEvent.click(screen.getByRole('button', { name: 'probe: readiness link', hidden: true }))
      await screen.findByText('Readiness candidate:')
      await waitFor(() => expect(dialog()).toBeNull())
      expect(checkedKeys()).toEqual([])
      expect(deleteSelected(0).disabled).toBe(true)
      expect(backend.deletes()).toEqual([])
    })
  })
})

// T006 (US2-4, US2-5, FR-033, FR-034): each identity is re-read right before its delete.
describe('identity cleanup rechecks each identity before deleting it (intentional change, FR-033)', () => {
  const link = `/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`
  const changedLine = (key: string) => `${key}: changed since review, not deleted`
  const recheckCalls = () => backend.calls.filter(call => call.operation === 'getIdentityProjection')

  it('reads each identity first and then deletes it, in selection order, one at a time', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    renderPage()
    await loaded()
    selectListed()
    const mark = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark)).toEqual([`GET ${id(1)}`, 'DELETE KEY001', `GET ${id(2)}`, 'DELETE KEY002'])
  })

  it('does not delete an identity that gained a mapping after the confirmation was shown, reports it, and still deletes the others', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(3))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    expect(within(open).getAllByRole('listitem')[1].textContent).toBe('KEY002: 0 mappings, 0 policy attachments')
    backend.detail.set(id(2), identityRow(2, { virtual_bucket_count: 1 })) // changed elsewhere after review
    fireEvent.click(within(open).getByRole('button', { name: 'Delete 3 identities' }))
    const result = (await screen.findByText('2 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual([changedLine('KEY002')])
    expect(backend.deletes()).toEqual(['KEY001', 'KEY003'])
    await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
    expect(screen.getByText('KEY002')).toBeTruthy() // untouched
    expect(checkedKeys()).toEqual(['KEY002']) // retained like any failed item
  })

  it.each([
    ['gained a policy attachment', { policy_attachment_count: 2 }],
    ['is no longer virtual', { access_mode: 'direct' as const }],
    ['was recreated under another access key', { s3_access_key: 'OTHER_KEY' }],
  ])('does not delete an identity that %s', async (_name, change) => {
    backend.page(null, [identityRow(1)], null)
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(1))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    backend.detail.set(id(1), identityRow(1, change))
    fireEvent.click(within(open).getByRole('button', { name: 'Delete 1 identities' }))
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(screen.getByText(changedLine('KEY001'))).toBeTruthy()
    expect(backend.deletes()).toEqual([])
  })

  it('counts a 404 on the read as already deleted, without sending a DELETE', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(2))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    backend.detail.delete(id(1)) // deleted elsewhere
    fireEvent.click(within(open).getByRole('button', { name: 'Delete 2 identities' }))
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.deletes()).toEqual(['KEY002'])
  })

  it('does not delete when the read fails, and says it could not be rechecked (never "needs verification")', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.readFailure.set(id(1), 'transport')
    backend.readFailure.set(id(2), '500')
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(2)
    await screen.findByText('0 deleted, 2 failed, 0 need verification.')
    expect(screen.getByText('KEY001: could not be rechecked, not deleted')).toBeTruthy()
    expect(screen.getByText('KEY002: could not be rechecked, not deleted')).toBeTruthy()
    expect(backend.deletes()).toEqual([])
  })

  it('still counts a 404 on the DELETE as deleted after a successful read', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.deleteOutcome.set('KEY001', '404')
    renderPage()
    await loaded()
    selectListed()
    const mark = backend.calls.length
    await confirmRun(1)
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark).slice(0, 2)).toEqual([`GET ${id(1)}`, 'DELETE KEY001'])
  })

  it('deletes an off-page readiness identity that has mappings when they equal the ones shown', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2, policy_attachment_count: 1 }))
    renderPage(link)
    await screen.findByText('Readiness candidate:')
    selectListed()
    const mark = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark).slice(0, 4)).toEqual([`GET ${id(1)}`, 'DELETE KEY001', `GET ${id(900)}`, 'DELETE KEY900'])
  })

  it('does not delete a readiness identity whose mapping count changed since review', async () => {
    backend.page(null, [active(1)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2, policy_attachment_count: 1 }))
    renderPage(link)
    await screen.findByText('Readiness candidate:')
    selectListed()
    fireEvent.click(deleteSelected(1))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 3, policy_attachment_count: 1 }))
    fireEvent.click(within(open).getByRole('button', { name: 'Delete 1 identities' }))
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(screen.getByText(changedLine('KEY900'))).toBeTruthy()
    expect(backend.deletes()).toEqual([])
    expect(recheckCalls().length).toBeGreaterThan(0)
  })

  it('sends nothing when the confirmed identity list is empty (no read, no delete)', async () => {
    backend.page(null, [identityRow(1)], null)
    renderPage()
    await loaded()
    expect(deleteSelected(0).disabled).toBe(true)
    expect(backend.deletes()).toEqual([])
  })
})
