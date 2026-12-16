// @vitest-environment jsdom
// T003 (US1): page-scoped summary, per-run limit, partial-selection notice, refused-selection announcement.
// Page-level: real components; API mocked only at invokeOperation.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { candidatePage, mixedPage, page, policy } from './ManagedPolicies.cleanup.fixtures'
import type { PolicySummary } from './policy-state'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { query?: { after_id?: string } } }) => Promise<unknown>>

function serve(items: PolicySummary[], next: string | null = null) { api.mockImplementation(async () => page(items, next) as never) }
function renderView() { return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ManagedPolicies /></QueryClientProvider>) }
const text = () => document.body.textContent ?? ''
const checkbox = (name: string) => screen.getByRole('checkbox', { name: `Select ${name} for cleanup` }) as HTMLInputElement
const OTHER_PAGES = 'Other pages may contain more unattached policies'

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('Managed policies page summary', () => {
  it('US1-1: states candidates of total on this page and separate, non-summed attached and built-in counts', async () => {
    serve(mixedPage())
    renderView()
    expect(await screen.findByText('2 unattached of 100 policies on this page')).toBeTruthy()
    expect(screen.getByText('attached to identities: 55, attached to roles: 43, built in: 3')).toBeTruthy()
    expect(screen.getByText('Up to 20 per run')).toBeTruthy()
    expect(screen.queryByText(OTHER_PAGES)).toBeNull()
  })

  it('counts overlapping categories separately', async () => {
    serve([policy({ id: 'a', name: 'Both', credential_attachment_count: 1, role_attachment_count: 1 }), policy({ id: 'b', name: 'Locked', built_in: true, deletable: false, credential_attachment_count: 2 }), policy({ id: 'c', name: 'Free' })])
    renderView()
    expect(await screen.findByText('1 unattached of 3 policies on this page')).toBeTruthy()
    expect(screen.getByText('attached to identities: 2, attached to roles: 1, built in: 1')).toBeTruthy()
  })

  it('US1-2 (009 FR-141/FR-142; was "20 of 34 ... on this page selected"): selecting with more candidates than the limit says how many are selected and how many were added and remain', async () => {
    serve(candidatePage())
    renderView()
    expect(await screen.findByText('34 unattached of 44 policies on this page')).toBeTruthy()
    expect(screen.queryByText(/of 34 unattached policies on this page selected/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(screen.queryByText(/unattached policies on this page selected; select the rest/)).toBeNull()
    expect(screen.getByText('20 added. 20 of 20 per run selected; 14 more on this page can be selected after this run.')).toBeTruthy()
    expect(screen.getByText('20 selected, limit 20 per run')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
  })

  it('shows no partial-selection notice when every candidate fits in one run', async () => {
    serve(mixedPage())
    renderView()
    await screen.findByText('2 unattached of 100 policies on this page')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(text()).not.toContain('selected; select the rest')
  })

  it('US1-3: a refused 21st selection stays unchecked and is announced in a polite status tied to the selection controls', async () => {
    serve(candidatePage())
    renderView()
    await screen.findByText('34 unattached of 44 policies on this page')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(text()).not.toContain('reached')
    fireEvent.click(checkbox('Candidate021'))
    expect(checkbox('Candidate021').checked).toBe(false)
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    const message = screen.getByText('Limit of 20 per run reached; the policy was not selected.')
    const region = message.closest('[aria-live]')!
    expect(region.getAttribute('aria-live')).toBe('polite')
    for (const control of [checkbox('Candidate021'), checkbox('Candidate001'), screen.getByRole('button', { name: 'Select unattached on this page' })]) {
      const ids = (control.getAttribute('aria-describedby') ?? '').split(' ')
      expect(ids).toContain(region.id)
    }
    const limitId = checkbox('Candidate021').getAttribute('aria-describedby')!.split(' ').find(id => document.getElementById(id)?.textContent === 'Up to 20 per run')
    expect(limitId).toBeTruthy()
    // the notice goes away once the selection changes again
    fireEvent.click(checkbox('Candidate020'))
    expect(text()).not.toContain('Limit of 20 per run reached')
  })

  it('US1-4: with no candidates and a next page, says so, offers no selection and hints at other pages without a number', async () => {
    serve(mixedPage().filter(row => !row.name.startsWith('Unattached')), 'next-cursor')
    renderView()
    expect(await screen.findByText('No unattached policies on this page')).toBeTruthy()
    expect(screen.getByText(OTHER_PAGES)).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Select unattached on this page' })).toBeNull()
    expect(screen.getByText('0 unattached of 98 policies on this page')).toBeTruthy()
  })

  it('US1-5: the last page does not show the other-pages hint', async () => {
    serve(candidatePage(), null)
    renderView()
    await screen.findByText('34 unattached of 44 policies on this page')
    expect(screen.queryByText(OTHER_PAGES)).toBeNull()
  })

  it('shows the other-pages hint with candidates on a page that has a next cursor, never with a number', async () => {
    serve(candidatePage(), 'next-cursor')
    renderView()
    expect(await screen.findByText(OTHER_PAGES)).toBeTruthy()
    expect(screen.getByText(OTHER_PAGES).textContent).not.toMatch(/\d/)
  })

  it('shows no summary numbers while loading or when the list failed without data', async () => {
    api.mockReturnValue(new Promise(() => {}))
    renderView()
    expect(text()).not.toMatch(/on this page|Up to 20 per run|attached to identities/)
    cleanup()
    api.mockRejectedValue(new Error('policy list failed'))
    renderView()
    await screen.findByRole('alert')
    expect(text()).not.toMatch(/on this page|Up to 20 per run|attached to identities|No unattached policies/)
  })

  it('summary follows the displayed page only', async () => {
    api.mockImplementation(async (_op, input) => (input?.parameters?.query?.after_id ? page([policy({ id: 'x', name: 'PageTwoOnly' })]) : page(mixedPage(), 'c2')) as never)
    renderView()
    await screen.findByText('2 unattached of 100 policies on this page')
    await waitFor(() => expect((screen.getByRole('button', { name: 'Next policy page' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Next policy page' }))
    expect(await screen.findByText('1 unattached of 1 policies on this page')).toBeTruthy()
    expect(api.mock.calls.filter(call => call[0] === 'listAdminPolicies').map(call => call[1]?.parameters?.query?.after_id)).toEqual([undefined, 'c2'])
  })

  it('counts built in from the built_in field, not from deletable (contract-valid protected non-built-in policy)', async () => {
    serve([
      policy({ id: 'a', name: 'BuiltInOne', built_in: true, deletable: false }),
      policy({ id: 'b', name: 'ProtectedNotBuiltIn', built_in: false, deletable: false }),
      policy({ id: 'c', name: 'Free' }),
    ])
    renderView()
    expect(await screen.findByText('attached to identities: 0, attached to roles: 0, built in: 1')).toBeTruthy()
  })

  it('limit basis is the still-selectable selection of this page: 19 after a refresh drops one, then 20, then the next is refused', async () => {
    const gone = new Set<string>()
    api.mockImplementation(async () => page(candidatePage().filter(row => !gone.has(row.id))) as never)
    renderView()
    await screen.findByText('34 unattached of 44 policies on this page')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    gone.add('cand-001')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete selected (19)' })).toBeTruthy())
    fireEvent.click(checkbox('Candidate021'))
    expect(checkbox('Candidate021').checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    expect(text()).not.toContain('Limit of 20 per run reached')
    fireEvent.click(checkbox('Candidate022'))
    expect(checkbox('Candidate022').checked).toBe(false)
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    expect(screen.getByText('Limit of 20 per run reached; the policy was not selected.')).toBeTruthy()
  })

  it('a policy missing during a refresh is dropped from the selection and never reclaims its slot when it returns (never above 20)', async () => {
    const gone = new Set<string>()
    api.mockImplementation(async () => page(candidatePage().filter(row => !gone.has(row.id))) as never)
    renderView()
    await screen.findByText('34 unattached of 44 policies on this page')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    gone.add('cand-001')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete selected (19)' })).toBeTruthy())
    fireEvent.click(checkbox('Candidate021'))
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    gone.delete('cand-001')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select Candidate001 for cleanup' })).toBeTruthy())
    expect(checkbox('Candidate001').checked).toBe(false)
    expect(checkbox('Candidate021').checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    expect(screen.getAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked)).toHaveLength(20)
    fireEvent.click(checkbox('Candidate022'))
    expect(checkbox('Candidate022').checked).toBe(false)
    expect(screen.getByText('Limit of 20 per run reached; the policy was not selected.')).toBeTruthy()
  })
})
