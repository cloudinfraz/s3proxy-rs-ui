// @vitest-environment jsdom
// T001 (US1): characterization of the Managed policies bulk cleanup on the OLD code.
// Page-level: real components, real interactions, API mocked only at invokeOperation.
// Must stay green and unchanged through T003, except where an owner-approved intentional change requires it.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { controlKeys } from '../../api/query-keys'
import ManagedPolicies from './ManagedPolicies'
import { candidatePage, mixedPage, page, policy } from './ManagedPolicies.cleanup.fixtures'
import type { PolicySummary } from './policy-state'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string>; query?: { limit?: number; after_id?: string } }; body?: unknown }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>

type World = {
  pages: Record<string, ReturnType<typeof page>>
  /** server-side truth for the recheck; defaults to the row as listed */
  truth: Map<string, PolicySummary>
  deleteError: Map<string, Error>
  deleted: Set<string>
  /** ids whose recheck answers 404 (deleted elsewhere) */
  gone: Set<string>
  gate?: Promise<void>
  /** holds the recheck read (getAdminPolicy) */
  readGate?: Promise<void>
}
let world: World
const calls: Array<{ op: string; id?: string; after?: string; body?: unknown }> = []

function install(pages: World['pages']) {
  world = { pages, truth: new Map(), deleteError: new Map(), deleted: new Set(), gone: new Set() }
  for (const current of Object.values(pages)) for (const row of current.items) world.truth.set(row.id, row)
  calls.length = 0
  api.mockImplementation(async (op, input) => {
    const id = input?.parameters?.path?.policy_id
    calls.push({ op, id, after: input?.parameters?.query?.after_id, body: input?.body })
    if (op === 'listAdminPolicies') {
      const current = world.pages[input?.parameters?.query?.after_id ?? '']
      return { ...current, items: current.items.filter(row => !world.deleted.has(row.id)) } as never
    }
    if (op === 'getAdminPolicy') {
      await world.readGate
      if (world.gone.has(id!)) throw new ApiError(404, 'not found')
      return { policy: world.truth.get(id!)!, document: { Version: '2012-10-17', Statement: [] }, impact_token: `fresh-${id}` } as never
    }
    if (op === 'deleteReviewedAdminPolicy') {
      await world.gate
      const error = world.deleteError.get(id!)
      if (error) throw error
      world.deleted.add(id!)
      return { detail: null } as never
    }
    throw new Error(`unexpected request ${op}`)
  })
}

let client: QueryClient
let invalidate: Mock
function renderView() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  invalidate = vi.spyOn(client, 'invalidateQueries') as unknown as Mock
  return render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
}
const mutations = () => calls.filter(call => call.op === 'getAdminPolicy' || call.op === 'deleteReviewedAdminPolicy')
const checkbox = (name: string) => screen.getByRole('checkbox', { name: `Select ${name} for cleanup` })
const checked = () => screen.queryAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked).map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
async function loaded(name: string) { await screen.findByText(name) }
async function go(name: 'Next policy page' | 'Previous policy page') {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}
async function confirm(count: number) {
  fireEvent.click(screen.getByRole('button', { name: `Delete selected (${count})` }))
  fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })).getByRole('button', { name: `Delete ${count} policies` }))
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('Managed policies cleanup characterization (old code)', () => {
  describe('100-row page: 2 unattached, 55 attached to identities, 43 attached to roles', () => {
    it('requests limit 100 without a cursor and lists only the two unattached rows as selectable', async () => {
      install({ '': page(mixedPage()) })
      renderView()
      await loaded('Unattached007')
      expect(calls[0]).toEqual({ op: 'listAdminPolicies', id: undefined, after: undefined, body: undefined })
      expect(api.mock.calls[0][1]?.parameters?.query?.limit).toBe(100)
      expect(screen.getAllByRole('row')).toHaveLength(101)
      expect(screen.getAllByRole('checkbox').map(box => box.getAttribute('aria-label'))).toEqual(['Select Unattached007 for cleanup', 'Select Unattached063 for cleanup'])
      const attachedRow = screen.getByText('IdentityAttached001').closest('tr')!
      expect(within(attachedRow).queryByRole('checkbox')).toBeNull()
      const builtInRow = screen.getByText('RoleAttached002').closest('tr')!
      expect(within(builtInRow).queryByRole('checkbox')).toBeNull()
    })

    it('shows the Attachments and Protection texts per row', async () => {
      install({ '': page(mixedPage()) })
      renderView()
      await loaded('Unattached007')
      const unattached = within(screen.getByText('Unattached007').closest('tr')!)
      expect(unattached.getByText('0 identities / 0 roles')).toBeTruthy()
      expect(unattached.getByText('Operator managed')).toBeTruthy()
      const identity = within(screen.getByText('IdentityAttached001').closest('tr')!)
      expect(identity.getByText('3 identities / 0 roles')).toBeTruthy()
      const builtIn = within(screen.getByText('RoleAttached002').closest('tr')!)
      expect(builtIn.getByText('0 identities / 2 roles')).toBeTruthy()
      expect(builtIn.getByText('Built in')).toBeTruthy()
      expect(screen.getAllByText('Built in')).toHaveLength(3)
    })

    it('selects the two candidates, with the Delete selected count', async () => {
      install({ '': page(mixedPage()) })
      renderView()
      await loaded('Unattached007')
      expect((screen.getByRole('button', { name: 'Delete selected (0)' }) as HTMLButtonElement).disabled).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      expect(checked()).toEqual(['Unattached007', 'Unattached063'])
      expect((screen.getByRole('button', { name: 'Delete selected (2)' }) as HTMLButtonElement).disabled).toBe(false)
    })
  })

  describe('selection rules', () => {
    it('with 34 candidates, Select unattached selects exactly the first 20 in page order and ignores a 21st checkbox', async () => {
      install({ '': page(candidatePage()) })
      renderView()
      await loaded('Candidate001')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      const expected = Array.from({ length: 20 }, (_, index) => `Candidate${String(index + 1).padStart(3, '0')}`)
      expect(checked()).toEqual(expected)
      expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
      fireEvent.click(checkbox('Candidate021'))
      expect(checked()).toEqual(expected)
      expect((checkbox('Candidate021') as HTMLInputElement).checked).toBe(false)
      expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
      fireEvent.click(checkbox('Candidate020'))
      fireEvent.click(checkbox('Candidate021'))
      expect(checked()).toHaveLength(20)
      expect(checked()).toContain('Candidate021')
    })

    it('Select unattached replaces a manual selection', async () => {
      install({ '': page(candidatePage()) })
      renderView()
      await loaded('Candidate034')
      fireEvent.click(checkbox('Candidate034'))
      expect(checked()).toEqual(['Candidate034'])
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      expect(checked()).not.toContain('Candidate034')
      expect(checked()).toHaveLength(20)
    })

    it('with no candidates there is no Select column and no Select unattached button, and Delete selected (0) stays disabled', async () => {
      const rows = mixedPage().filter(row => !row.name.startsWith('Unattached'))
      install({ '': page(rows, 'next-1'), 'next-1': page([]) })
      renderView()
      await loaded('IdentityAttached001')
      expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Select unattached' })).toBeNull()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
      expect((screen.getByRole('button', { name: 'Delete selected (0)' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('a candidate named FullAccess that is also built in is not selectable', async () => {
      install({ '': page([policy({ id: 'builtin-1', name: 'FullAccess', built_in: true, deletable: false }), policy({ id: 'c-1', name: 'Candidate001' })]) })
      renderView()
      await loaded('FullAccess')
      expect(screen.queryByRole('checkbox', { name: 'Select FullAccess for cleanup' })).toBeNull()
      expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    })
  })

  describe('confirmation dialog', () => {
    it('shows the fixed title, description, confirm label and one impact line per selected policy, in page order', async () => {
      install({ '': page(mixedPage()) })
      renderView()
      await loaded('Unattached007')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      fireEvent.click(screen.getByRole('button', { name: 'Delete selected (2)' }))
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })
      expect(within(dialog).getByText('Each policy is rechecked against authoritative attachment counts and deleted through the existing reviewed operation. Completed deletions are not rolled back if a later item fails.')).toBeTruthy()
      expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual([
        'Unattached007: 0 identity attachments, 0 role attachments',
        'Unattached063: 0 identity attachments, 0 role attachments',
      ])
      expect(within(dialog).getByRole('button', { name: 'Delete 2 policies' })).toBeTruthy()
      expect(mutations()).toEqual([])
    })

    it('cancel sends nothing, keeps the selection and returns focus to the trigger', async () => {
      install({ '': page(candidatePage()) })
      renderView()
      await loaded('Candidate001')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      const trigger = screen.getByRole('button', { name: 'Delete selected (20)' })
      trigger.focus()
      fireEvent.click(trigger)
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete selected (20)' })))
      expect(checked()).toHaveLength(20)
      expect(mutations()).toEqual([])
    })
  })

  describe('delete run', () => {
    it('rechecks then deletes each of 3 selected policies, one at a time in selection order, with the fresh token, and touches no other row', async () => {
      install({ '': page(candidatePage()) })
      renderView()
      await loaded('Candidate001')
      fireEvent.click(checkbox('Candidate004'))
      fireEvent.click(checkbox('Candidate002'))
      fireEvent.click(checkbox('Candidate009'))
      await confirm(3)
      expect(await screen.findByText('3 deleted, 0 failed, 0 need verification.')).toBeTruthy()
      expect(mutations()).toEqual([
        { op: 'getAdminPolicy', id: 'cand-002', after: undefined, body: undefined },
        { op: 'deleteReviewedAdminPolicy', id: 'cand-002', after: undefined, body: { expected_impact_token: 'fresh-cand-002' } },
        { op: 'getAdminPolicy', id: 'cand-004', after: undefined, body: undefined },
        { op: 'deleteReviewedAdminPolicy', id: 'cand-004', after: undefined, body: { expected_impact_token: 'fresh-cand-004' } },
        { op: 'getAdminPolicy', id: 'cand-009', after: undefined, body: undefined },
        { op: 'deleteReviewedAdminPolicy', id: 'cand-009', after: undefined, body: { expected_impact_token: 'fresh-cand-009' } },
      ])
      expect([...world.deleted]).toEqual(['cand-002', 'cand-004', 'cand-009'])
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(checked()).toEqual([])
      expect(invalidate).toHaveBeenCalledTimes(1)
      expect(invalidate).toHaveBeenCalledWith({ queryKey: controlKeys.all })
    })

    it('sends no delete for a policy that gained an attachment after page load, and counts it as failed', async () => {
      install({ '': page(candidatePage()) })
      renderView()
      await loaded('Candidate001')
      fireEvent.click(checkbox('Candidate001'))
      fireEvent.click(checkbox('Candidate002'))
      world.truth.set('cand-001', policy({ id: 'cand-001', name: 'Candidate001', role_attachment_count: 1 }))
      await confirm(2)
      expect(await screen.findByText('1 deleted, 1 failed, 0 need verification.')).toBeTruthy()
      expect(calls.filter(call => call.op === 'deleteReviewedAdminPolicy').map(call => call.id)).toEqual(['cand-002'])
      expect(mutations().map(call => `${call.op}:${call.id}`)).toEqual(['getAdminPolicy:cand-001', 'getAdminPolicy:cand-002', 'deleteReviewedAdminPolicy:cand-002'])
      // Owner-approved intentional change (US1-7, #187): was 'Candidate001: deletion failed'.
      expect(screen.getByText('Candidate001: no longer an unattached cleanup candidate')).toBeTruthy()
    })

    it('refuses a FullAccess policy even when the server reports it deletable, without sending a delete', async () => {
      install({ '': page([policy({ id: 'fa-1', name: 'FullAccess' }), policy({ id: 'c-1', name: 'Candidate001' })]) })
      renderView()
      await loaded('FullAccess')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      await confirm(2)
      expect(await screen.findByText('1 deleted, 1 failed, 0 need verification.')).toBeTruthy()
      expect(calls.filter(call => call.op === 'deleteReviewedAdminPolicy').map(call => call.id)).toEqual(['c-1'])
    })

    it('reports a mixed outcome, keeps failed and unverified policies selected, invalidates once, and does not retry', async () => {
      install({ '': page(candidatePage()) })
      world.deleteError.set('cand-002', new ApiError(409, 'conflict', null, 'response'))
      world.deleteError.set('cand-003', new ApiError(0, 'timed out', null, 'timeout'))
      renderView()
      await loaded('Candidate001')
      fireEvent.click(checkbox('Candidate001'))
      fireEvent.click(checkbox('Candidate002'))
      fireEvent.click(checkbox('Candidate003'))
      await confirm(3)
      expect(await screen.findByText('1 deleted, 1 failed, 1 need verification.')).toBeTruthy()
      expect(screen.getByText('Candidate002: deletion failed')).toBeTruthy()
      expect(screen.getByText('Candidate003: deletion outcome needs verification')).toBeTruthy()
      await waitFor(() => expect(screen.queryByText('Candidate001')).toBeNull())
      expect(checked()).toEqual(['Candidate002', 'Candidate003'])
      expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
      expect(calls.filter(call => call.op === 'deleteReviewedAdminPolicy').map(call => call.id)).toEqual(['cand-001', 'cand-002', 'cand-003'])
      expect(calls.filter(call => call.op === 'getAdminPolicy')).toHaveLength(3)
      expect(invalidate).toHaveBeenCalledTimes(1)
    })

    it('a toggle clears the result and failures; Select unattached clears failures but not the result', async () => {
      install({ '': page(candidatePage()) })
      world.deleteError.set('cand-002', new ApiError(409, 'conflict', null, 'response'))
      renderView()
      await loaded('Candidate001')
      fireEvent.click(checkbox('Candidate001'))
      fireEvent.click(checkbox('Candidate002'))
      await confirm(2)
      expect(await screen.findByText('1 deleted, 1 failed, 0 need verification.')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      expect(screen.getByText('1 deleted, 1 failed, 0 need verification.')).toBeTruthy()
      expect(screen.queryByText('Candidate002: deletion failed')).toBeNull()
      fireEvent.click(checkbox('Candidate003'))
      expect(screen.queryByText('1 deleted, 1 failed, 0 need verification.')).toBeNull()
    })

    it('keeps Delete selected disabled while a run is pending', async () => {
      install({ '': page(candidatePage()) })
      let release!: () => void
      world.gate = new Promise(resolve => { release = resolve })
      renderView()
      await loaded('Candidate001')
      fireEvent.click(checkbox('Candidate001'))
      await confirm(1)
      await waitFor(() => expect(calls.some(call => call.op === 'deleteReviewedAdminPolicy')).toBe(true))
      expect((screen.getByRole('button', { name: 'Delete selected (1)', hidden: true }) as HTMLButtonElement).disabled).toBe(true)
      release()
      expect(await screen.findByText('1 deleted, 0 failed, 0 need verification.')).toBeTruthy()
    })
  })

  describe('pages, refresh and create', () => {
    const pages = () => ({
      '': page([policy({ id: 'p1-a', name: 'PageOneA' }), policy({ id: 'p1-b', name: 'PageOneB' })], 'cursor-2'),
      'cursor-2': page([policy({ id: 'p2-a', name: 'PageTwoA' }), policy({ id: 'p2-b', name: 'PageTwoB' }), policy({ id: 'p2-c', name: 'PageTwoC' })], 'cursor-3'),
      'cursor-3': page([policy({ id: 'p3-a', name: 'PageThreeA' })]),
    })

    it('clears the selection when moving to the previous or next page and requests only the opened pages', async () => {
      install(pages())
      renderView()
      await loaded('PageOneA')
      await go('Next policy page')
      await loaded('PageTwoA')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      expect(screen.getByRole('button', { name: 'Delete selected (3)' })).toBeTruthy()
      await go('Previous policy page')
      await loaded('PageOneA')
      expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
      await go('Next policy page')
      await loaded('PageTwoA')
      expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
      expect(checked()).toEqual([])
      fireEvent.click(checkbox('PageTwoB'))
      await go('Next policy page')
      await loaded('PageThreeA')
      expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
      expect(calls.filter(call => call.op === 'listAdminPolicies').map(call => call.after)).toEqual([undefined, 'cursor-2', undefined, 'cursor-2', 'cursor-3'])
      expect(mutations()).toEqual([])
    })

    it('refresh keeps the selection and a row that disappeared drops out of the count', async () => {
      install(pages())
      renderView()
      await loaded('PageOneA')
      await go('Next policy page')
      await loaded('PageTwoA')
      fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
      expect(screen.getByRole('button', { name: 'Delete selected (3)' })).toBeTruthy()
      world.deleted.add('p2-b')
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      await waitFor(() => expect(screen.queryByText('PageTwoB')).toBeNull())
      expect(checked()).toEqual(['PageTwoA', 'PageTwoC'])
      expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
      await confirm(2)
      expect(await screen.findByText('2 deleted, 0 failed, 0 need verification.')).toBeTruthy()
      expect(mutations().map(call => call.id)).toEqual(['p2-a', 'p2-a', 'p2-c', 'p2-c'])
    })

    it('creating a policy returns to page 1', async () => {
      install(pages())
      api.mockImplementation(async (op, input) => {
        if (op === 'validateAdminPolicyDraft') return { valid: true, violations: [], json_bytes: 40, statements: 0, compiled_bytes: 10 } as never
        if (op === 'createAdminPolicy') return { policy: policy({ id: 'new-1', name: 'BrandNew' }), document: { Version: '2012-10-17', Statement: [] }, impact_token: 't' } as never
        if (op === 'getAdminPolicy') return { policy: policy({ id: 'new-1', name: 'BrandNew' }), document: { Version: '2012-10-17', Statement: [] }, impact_token: 't' } as never
        calls.push({ op, id: input?.parameters?.path?.policy_id, after: input?.parameters?.query?.after_id })
        return { ...world.pages[input?.parameters?.query?.after_id ?? ''] } as never
      })
      renderView()
      await loaded('PageOneA')
      await go('Next policy page')
      await loaded('PageTwoA')
      expect(screen.getByText('Page 2')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
      fireEvent.change(await screen.findByLabelText('Policy name'), { target: { value: 'BrandNew' } })
      fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
      await waitFor(() => expect(screen.getByText('Page 1')).toBeTruthy())
      await loaded('PageOneA')
    })
  })

  describe('page validation (existing behavior)', () => {
    it('rejects a page whose items are not an array', async () => {
      install({ '': page([]) })
      api.mockResolvedValue({ items: null, next_after_id: null, max_page_size: 200 } as never)
      renderView()
      expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Invalid managed policy page'))
    })

    it('rejects a page longer than max_page_size and offers no cleanup controls', async () => {
      install({ '': page([]) })
      api.mockResolvedValue({ items: [policy({ id: 'a', name: 'A' }), policy({ id: 'b', name: 'B' })], next_after_id: null, max_page_size: 1 } as never)
      renderView()
      expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Invalid managed policy page'))
      expect(screen.queryByRole('button', { name: 'Select unattached' })).toBeNull()
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    })
  })
})

const dialogOf = () => screen.getByRole('alertdialog', { name: 'Delete unattached policies' })
const statusOf = async (text: string) => (await screen.findByText(text)).closest('[role="status"]') as HTMLElement
const verifyGuidance = 'Refresh the list and check whether the items that need verification still exist before retrying.'
const names = (count: number) => Array.from({ length: count }, (_, index) => `Candidate${String(index + 1).padStart(3, '0')}`)
const ids = (count: number) => Array.from({ length: count }, (_, index) => `cand-${String(index + 1).padStart(3, '0')}`)
const nextGate = () => { let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve }); return { gate, release } }

// T007 (US3-1, FR-035): progress announced in a polite status, focus not moved.
describe('run progress (T007, US3-1)', () => {
  it('announces "Deleting k of N" in a status inside the confirmation, from the first item, without moving focus', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    ;[1, 2, 3].forEach(index => fireEvent.click(checkbox(`Candidate00${index}`)))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (3)' }))
    const open = await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })
    expect(within(open).getByRole('status').textContent).toBe('')
    const confirmButton = within(open).getByRole('button', { name: 'Delete 3 policies' })
    confirmButton.focus()
    let step = nextGate()
    world.gate = step.gate
    fireEvent.click(confirmButton)
    // Visible immediately, before any response arrives.
    expect(within(dialogOf()).getByRole('status').textContent).toBe('Deleting 1 of 3')
    for (const index of [1, 2, 3]) {
      await waitFor(() => expect(calls.filter(call => call.op === 'deleteReviewedAdminPolicy')).toHaveLength(index))
      expect(within(dialogOf()).getByRole('status').textContent).toBe(`Deleting ${index} of 3`)
      expect(within(dialogOf()).getByRole('button', { name: 'Applying...' })).toBe(confirmButton)
      expect(document.activeElement).toBe(confirmButton)
      const released = step
      step = nextGate()
      world.gate = step.gate
      await act(async () => { released.release() })
    }
    expect(await screen.findByText('3 deleted, 0 failed, 0 need verification.')).toBeTruthy()
  })

  it('stops announcing progress when the run ends', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    await confirm(1)
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(screen.queryByText(/^Deleting \d+ of \d+$/)).toBeNull()
  })
})

// T008 (US3-2..5, US1-7, FR-031/036/037/039): outcomes, guidance, safe retry, focus.
describe('outcomes, guidance and retry (T008)', () => {
  it('US1-7: a policy that gained an attachment is reported as no longer a cleanup candidate and no delete is sent for it', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    fireEvent.click(checkbox('Candidate002'))
    world.truth.set('cand-001', policy({ id: 'cand-001', name: 'Candidate001', credential_attachment_count: 2 }))
    await confirm(2)
    const status = await statusOf('1 deleted, 1 failed, 0 need verification.')
    expect(within(status).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Candidate001: no longer an unattached cleanup candidate'])
    expect(mutations().map(call => `${call.op}:${call.id}`)).toEqual(['getAdminPolicy:cand-001', 'getAdminPolicy:cand-002', 'deleteReviewedAdminPolicy:cand-002'])
    await waitFor(() => expect(checked()).toEqual(['Candidate001']))
  })

  it('US3-2/3: success, 409 and timeout give the summary, one line per item, guidance, retained selection and one refetch', async () => {
    install({ '': page(candidatePage()) })
    world.deleteError.set('cand-002', new ApiError(409, 'conflict', null, 'response'))
    world.deleteError.set('cand-003', new ApiError(0, 'timed out', null, 'timeout'))
    renderView()
    await loaded('Candidate001')
    names(3).forEach(name => fireEvent.click(checkbox(name)))
    await confirm(3)
    const status = await statusOf('1 deleted, 1 failed, 1 need verification.')
    expect(within(status).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Candidate002: deletion failed', 'Candidate003: deletion outcome needs verification'])
    expect(within(status).getByText(verifyGuidance)).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(checked()).toEqual(['Candidate002', 'Candidate003']))
    expect(invalidate).toHaveBeenCalledTimes(1)
  })

  it('shows no verification guidance when nothing needs verification, and clears it with the result', async () => {
    install({ '': page(candidatePage()) })
    world.deleteError.set('cand-001', new ApiError(0, 'timed out', null, 'timeout'))
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    await confirm(1)
    await screen.findByText(verifyGuidance)
    fireEvent.click(checkbox('Candidate002'))
    expect(screen.queryByText(verifyGuidance)).toBeNull()
    fireEvent.click(checkbox('Candidate002'))
    world.deleteError.delete('cand-001')
    await confirm(1)
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(screen.queryByText(verifyGuidance)).toBeNull()
  })

  it('US3-4: a retry rechecks every retained item; one already gone (404) is reported as already deleted and gets no delete', async () => {
    install({ '': page(candidatePage()) })
    world.deleteError.set('cand-002', new ApiError(409, 'conflict', null, 'response'))
    world.deleteError.set('cand-003', new ApiError(0, 'timed out', null, 'timeout'))
    renderView()
    await loaded('Candidate001')
    names(3).forEach(name => fireEvent.click(checkbox(name)))
    await confirm(3)
    await screen.findByText('1 deleted, 1 failed, 1 need verification.')
    await waitFor(() => expect(checked()).toEqual(['Candidate002', 'Candidate003']))
    world.deleteError.delete('cand-003')
    world.gone.add('cand-002')
    const mark = calls.length
    await confirm(2)
    expect(await screen.findByText('1 deleted, 0 failed, 0 need verification, 1 already deleted.')).toBeTruthy()
    expect(calls.slice(mark).filter(call => call.op === 'getAdminPolicy' || call.op === 'deleteReviewedAdminPolicy').map(call => `${call.op}:${call.id}`)).toEqual([
      'getAdminPolicy:cand-002', 'getAdminPolicy:cand-003', 'deleteReviewedAdminPolicy:cand-003',
    ])
    await waitFor(() => expect(checked()).toEqual([]))
  })

  it('keeps the summary text unchanged when nothing was already deleted', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    await confirm(1)
    expect((await screen.findByText('1 deleted, 0 failed, 0 need verification.')).textContent).not.toContain('already')
  })

  it('US3-5: with more candidates left on the refetched page nothing is selected or deleted automatically', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
    await confirm(20)
    await screen.findByText('20 deleted, 0 failed, 0 need verification.')
    await screen.findByText('Candidate021')
    await waitFor(() => expect(screen.queryByText('Candidate001')).toBeNull())
    expect(checked()).toEqual([])
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toHaveProperty('disabled', true)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(mutations()).toHaveLength(40)
    expect([...world.deleted]).toEqual(ids(20))
}, 60_000)

  it('US3-7/FR-039: after a run focus is on the result status region or the enabled trigger, never the document body', async () => {
    install({ '': page(candidatePage()) })
    world.deleteError.set('cand-002', new ApiError(409, 'conflict', null, 'response'))
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    fireEvent.click(checkbox('Candidate002'))
    screen.getByRole('button', { name: 'Delete selected (2)' }).focus()
    await confirm(2)
    const status = await statusOf('1 deleted, 1 failed, 0 need verification.')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect([status, screen.getByRole('button', { name: 'Delete selected (1)' })]).toContain(document.activeElement))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('US3-7/FR-039: when nothing stays selected (trigger disabled) focus goes to the result status region', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    screen.getByRole('button', { name: 'Delete selected (1)' }).focus()
    await confirm(1)
    const status = await statusOf('1 deleted, 0 failed, 0 need verification.')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(document.activeElement).toBe(status)
  })

  it('the confirmation, the run and the recheck use one frozen set even if the list changes while it is open', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    fireEvent.click(checkbox('Candidate002'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (2)' }))
    const open = await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })
    world.deleted.add('cand-002') // vanishes from the refreshed list while the confirmation is open
    await act(async () => { await client.refetchQueries() })
    await waitFor(() => expect(screen.queryAllByText('Candidate002')).toHaveLength(1)) // only the frozen confirmation still lists it
    expect(within(open).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      'Candidate001: 0 identity attachments, 0 role attachments',
      'Candidate002: 0 identity attachments, 0 role attachments',
    ])
    fireEvent.click(within(open).getByRole('button', { name: 'Delete 2 policies' }))
    await screen.findByText(/deleted/)
    expect(mutations().filter(call => call.op === 'getAdminPolicy').map(call => call.id)).toEqual(['cand-001', 'cand-002'])
  })
})

// T009 (US3-6, FR-038): the run follows the page mutation lifecycle.
describe('policy run lifecycle (T009, US3-6)', () => {
  it('starts no further item after the page is left, applies nothing late, and shows nothing on the next visit', async () => {
    install({ '': page(candidatePage()) })
    const first = nextGate()
    world.gate = first.gate
    const error = vi.spyOn(console, 'error')
    const view = renderView()
    await loaded('Candidate001')
    names(3).forEach(name => fireEvent.click(checkbox(name)))
    await confirm(3)
    await waitFor(() => expect(calls.some(call => call.op === 'deleteReviewedAdminPolicy')).toBe(true))
    view.unmount()
    first.release()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(mutations().map(call => `${call.op}:${call.id}`)).toEqual(['getAdminPolicy:cand-001', 'deleteReviewedAdminPolicy:cand-001'])
    expect(invalidate).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    world.gate = undefined
    renderView()
    await loaded('Candidate002')
    expect(screen.queryByText(/deleted,/)).toBeNull()
    expect(screen.queryByText(/^Deleting/)).toBeNull()
    expect(checked()).toEqual([])
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toHaveProperty('disabled', true)
    expect(mutations()).toHaveLength(2)
  })

  it('starts no delete and no later item when the page is left while a recheck read is in flight', async () => {
    install({ '': page(candidatePage()) })
    const first = nextGate()
    world.readGate = first.gate
    const error = vi.spyOn(console, 'error')
    const view = renderView()
    await loaded('Candidate001')
    names(3).forEach(name => fireEvent.click(checkbox(name)))
    await confirm(3)
    await waitFor(() => expect(calls.some(call => call.op === 'getAdminPolicy')).toBe(true))
    view.unmount()
    first.release() // the read answers successfully after the operator left
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(mutations().map(call => `${call.op}:${call.id}`)).toEqual(['getAdminPolicy:cand-001'])
    expect(invalidate).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})

// T009 (009 US4): pins on the OLD page-scoped selection where T010 changes it, plus what must not change.
// Every test here passes on the unchanged production code. The assertions marked "changes in T010" are the
// ones T010 edits (spec intentional changes 1-6); each is listed in the PR body.
describe('T009: page-scoped selection characterization (old code)', () => {
  const pages = () => ({
    '': page([policy({ id: 'p1-a', name: 'PageOneA' }), policy({ id: 'p1-b', name: 'PageOneB' })], 'cursor-2'),
    'cursor-2': page([policy({ id: 'p2-a', name: 'PageTwoA' }), policy({ id: 'p2-b', name: 'PageTwoB' }), policy({ id: 'p2-c', name: 'PageTwoC' })]),
  })

  it('manual toggles out of page order: the confirmation and the run follow PAGE order, not toggle order (changes in T010: selection order)', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate009'))
    fireEvent.click(checkbox('Candidate002'))
    fireEvent.click(checkbox('Candidate005'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (3)' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })
    const listed = within(dialog).getAllByRole('listitem').map(item => item.textContent!.split(':')[0])
    expect(listed).toEqual(['Candidate002', 'Candidate005', 'Candidate009'])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 3 policies' }))
    expect(await screen.findByText('3 deleted, 0 failed, 0 need verification.')).toBeTruthy()
    // ids sent = ids confirmed = ids selected; nothing for the 31 unselected candidates or the attached rows.
    expect(mutations().map(call => call.id)).toEqual(['cand-002', 'cand-002', 'cand-005', 'cand-005', 'cand-009', 'cand-009'])
    expect([...world.deleted]).toEqual(['cand-002', 'cand-005', 'cand-009'])
  })

  it('Select unattached replaces the selection with the first 20 candidates of this page and the count label equals what is sent (changes in T010: adds up to the capacity)', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate030'))
    fireEvent.click(checkbox('Candidate031'))
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
    expect(checked()).toHaveLength(20)
    expect(checked()).not.toContain('Candidate030')
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
    await confirm(20)
    expect(await screen.findByText('20 deleted, 0 failed, 0 need verification.')).toBeTruthy()
    expect(mutations().filter(call => call.op === 'deleteReviewedAdminPolicy')).toHaveLength(20)
    expect(mutations().map(call => call.id)).not.toContain('cand-030')
    expect(mutations().map(call => call.id)).not.toContain('cand-031')
  })

  it('page change drops the selection on both Next and Previous and the count returns to 0 (changes in T010: the selection survives)', async () => {
    install(pages())
    renderView()
    await loaded('PageOneA')
    fireEvent.click(checkbox('PageOneB'))
    expect(screen.getByRole('button', { name: 'Delete selected (1)' })).toBeTruthy()
    await go('Next policy page')
    await loaded('PageTwoA')
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
    fireEvent.click(checkbox('PageTwoC'))
    await go('Previous policy page')
    await loaded('PageOneA')
    expect(screen.getByRole('button', { name: 'Delete selected (0)' })).toBeTruthy()
    expect(checked()).toEqual([])
    expect(mutations()).toEqual([])
  })

  it('refresh drops a vanished policy silently: no announcement names it (changes in T010: announced)', async () => {
    install(pages())
    renderView()
    await loaded('PageOneA')
    await go('Next policy page')
    await loaded('PageTwoA')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
    world.deleted.add('p2-b')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.queryByText('PageTwoB')).toBeNull())
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/PageTwoB/)
    expect(document.querySelector('.cleanup-notice')?.textContent ?? '').not.toMatch(/PageTwoB|removed|left the selection/i)
  })

  it('create from page 2 returns to page 1 and the page 2 selection is gone; nothing is deleted (changes in T010: kept)', async () => {
    install(pages())
    api.mockImplementation(async (op, input) => {
      if (op === 'validateAdminPolicyDraft') return { valid: true, violations: [], json_bytes: 40, statements: 0, compiled_bytes: 10 } as never
      if (op === 'createAdminPolicy' || op === 'getAdminPolicy') return { policy: policy({ id: 'new-1', name: 'BrandNew' }), document: { Version: '2012-10-17', Statement: [] }, impact_token: 't' } as never
      calls.push({ op, id: input?.parameters?.path?.policy_id, after: input?.parameters?.query?.after_id })
      return { ...world.pages[input?.parameters?.query?.after_id ?? ''] } as never
    })
    renderView()
    await loaded('PageOneA')
    await go('Next policy page')
    await loaded('PageTwoA')
    fireEvent.click(checkbox('PageTwoB'))
    fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
    fireEvent.change(await screen.findByLabelText('Policy name'), { target: { value: 'BrandNew' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(screen.getByText('Page 1')).toBeTruthy())
    await loaded('PageOneA')
    expect(screen.getByRole('button', { name: 'Delete selected (0)', hidden: true })).toBeTruthy()
    expect(screen.queryAllByRole('checkbox', { hidden: true }).filter(box => (box as HTMLInputElement).checked)).toEqual([])
    expect(calls.filter(call => call.op === 'deleteReviewedAdminPolicy')).toEqual([])
  })

  it('the cap of 20 counts the whole selection and a refused 21st stays unchecked with the limit message (unchanged)', async () => {
    install({ '': page(candidatePage()) })
    renderView()
    await loaded('Candidate001')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached' }))
    fireEvent.click(checkbox('Candidate034'))
    expect((checkbox('Candidate034') as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText('Limit of 20 per run reached; the policy was not selected.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete selected (20)' })).toBeTruthy()
  })

  it('no auto-continue: after a run with more candidates left, nothing is selected or sent and the retained failed policy stays selected (unchanged)', async () => {
    install({ '': page(candidatePage()) })
    world.deleteError.set('cand-002', new ApiError(409, 'conflict'))
    renderView()
    await loaded('Candidate001')
    fireEvent.click(checkbox('Candidate001'))
    fireEvent.click(checkbox('Candidate002'))
    await confirm(2)
    expect(await screen.findByText('1 deleted, 1 failed, 0 need verification.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Candidate001')).toBeNull())
    expect(checked()).toEqual(['Candidate002'])
    expect(mutations().map(call => call.id)).toEqual(['cand-001', 'cand-001', 'cand-002', 'cand-002'])
  })
})
