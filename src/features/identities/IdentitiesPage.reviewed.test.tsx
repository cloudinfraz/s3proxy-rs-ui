// @vitest-environment jsdom
// T014 (US5-1..9, FR-064/067/068/069): identity cleanup reads the backend deletion review once per selected identity
// when the confirmation opens and deletes through the reviewed delete. Real page; only the transport is a synthetic
// in-memory backend. Never real data.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { backend, checkedKeys, deleteSelected, id, identityRow, loaded, renderPage, resetBackend, selectListed } from './IdentitiesPage.cleanup.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const sts = 'Active STS sessions are those unexpired at review time; they are not part of the freshness check, and sessions issued after review are also removed.'
const gateStep = () => { let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve }); return { gate, release } }
const settleLong = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
const names = () => backend.calls.map(call => call.operation)
const confirmButton = (open: HTMLElement) => within(open).getByRole('button', { name: /^(Delete \d+ identities|Applying\.\.\.)$/ }) as HTMLButtonElement

async function openConfirmation(count: number, settled = true) {
  selectListed()
  fireEvent.click(deleteSelected(count))
  const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
  if (settled) await waitFor(() => expect(confirmButton(open).disabled).toBe(false))
  return open
}
async function seed(count: number) {
  backend.page(null, Array.from({ length: count }, (_, index) => identityRow(index + 1)), null)
  const view = renderPage()
  await loaded()
  return view
}
const line = (open: HTMLElement, index: number) => within(open).getAllByRole('listitem')[index]

describe('US5-1/6/7: the confirmation reads one review per identity and shows every count', () => {
  it('reads exactly one review per selected identity on open, none on confirm, and never getIdentityProjection or a list', async () => {
    await seed(3)
    const mark = backend.calls.length
    const open = await openConfirmation(3)
    expect(backend.calls.slice(mark).map(call => call.operation)).toEqual(Array(3).fill('getAdminIdentityDeletionReview'))
    expect(backend.reviewCalls().sort()).toEqual([id(1), id(2), id(3)])
    const afterOpen = backend.calls.length
    fireEvent.click(confirmButton(open))
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    expect(backend.calls.slice(afterOpen).map(call => call.operation).filter(operation => /Review|Delete|delete|Projection\b/.test(operation))).toEqual(Array(3).fill('deleteReviewedAdminIdentity'))
    expect(names()).not.toContain('getIdentityProjection')
    expect(names()).not.toContain('deleteCredential')
  })

  it('shows every review count and the review time, and says what the STS count means', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.reviewOverrides.set(id(1), { virtual_bucket_count: 0, policy_attachment_count: 2, scoped_bucket_policy_count: 3, active_sts_session_count: 4, blocking_role_count: 0, evaluated_at: '2026-12-14T10:15:00Z' })
    renderPage()
    await loaded()
    const open = await openConfirmation(1)
    expect(line(open, 0).textContent).toBe('KEY001: 0 mappings, 2 policy attachments, 3 scoped bucket policies, 4 active STS sessions, 0 blocking IAM roles')
    expect(open.textContent).toContain('2026-12-14T10:15:00Z')
    expect(open.textContent).toContain(sts)
    expect(open.textContent).not.toContain('will not be deleted')
  })

  it('disables the confirm button until every review has settled and counts only deletable identities', async () => {
    await seed(2)
    const step = gateStep()
    backend.readGate = step.gate
    const open = await openConfirmation(2, false)
    expect(confirmButton(open).disabled).toBe(true)
    expect(line(open, 0).textContent).toContain('KEY001')
    await act(async () => { step.release() })
    await waitFor(() => expect(confirmButton(open).disabled).toBe(false))
    expect(confirmButton(open).textContent).toBe('Delete 2 identities')
  })

  it('a review with 100000 mappings in the backend is still one request and renders as 10000+ (never exact)', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.reviewOverrides.set(id(1), { virtual_bucket_count: 10000, policy_attachment_count: 10000, truncated: true, deletable: false })
    renderPage()
    await loaded()
    const mark = backend.calls.length
    const open = await openConfirmation(1, false)
    await waitFor(() => expect(within(open).queryByText(/10000\+ mappings/)).not.toBeNull())
    expect(backend.calls.slice(mark).map(call => call.operation)).toEqual(['getAdminIdentityDeletionReview'])
    expect(within(open).queryByText('10000 mappings', { exact: false, selector: '[aria-hidden]' })).toBeNull()
  })
})

describe('US5-2: the reviewed delete carries the review token verbatim', () => {
  it('sends one DELETE per deletable identity in selection order with its review token and no second read', async () => {
    await seed(3)
    backend.reviewOverrides.set(id(2), { deletable: false, blocking_role_count: 1 })
    const open = await openConfirmation(3)
    expect(confirmButton(open).textContent).toBe('Delete 2 identities')
    const afterOpen = backend.calls.length
    fireEvent.click(confirmButton(open))
    await screen.findByText(/deleted, 1 failed/)
    expect(backend.calls.slice(afterOpen).filter(call => /^(getAdminIdentityDeletionReview|deleteReviewedAdminIdentity|getIdentityProjection|deleteCredential)$/.test(call.operation)).map(call => `${call.operation} ${call.path?.credential_id}`)).toEqual([
      `deleteReviewedAdminIdentity ${id(1)}`, `deleteReviewedAdminIdentity ${id(3)}`,
    ])
    expect(backend.reviewedBodies).toEqual([{ expected_impact_token: backend.tokenOf(id(1)) }, { expected_impact_token: backend.tokenOf(id(3)) }])
    expect(backend.reviewedDeletes()).toEqual(['KEY001', 'KEY003'])
    expect(backend.legacyDeletes()).toEqual([])
  })
})

describe('US5-3/4/5: refusals and failures keep the item selected', () => {
  it('409 reports changed since review, keeps the item selected, and a retry reads a fresh review', async () => {
    await seed(2)
    const open = await openConfirmation(2)
    backend.changeAfterReview(id(1)) // changed after its review
    fireEvent.click(confirmButton(open))
    const result = (await screen.findByText('1 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: changed since review, not deleted'])
    expect(backend.reviewedDeletes()).toEqual(['KEY001', 'KEY002'])
    expect(screen.getAllByText('KEY001').length).toBeGreaterThan(0) // also listed in Selected
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001']))
    const reads = backend.reviewCalls().length
    const retry = await openConfirmation(1)
    expect(backend.reviewCalls().length).toBe(reads + 1)
    fireEvent.click(confirmButton(retry))
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
  })

  it('deletable false with blocking roles: listed, not counted, no DELETE, reported as used by an IAM role, stays selected', async () => {
    await seed(2)
    backend.reviewOverrides.set(id(1), { deletable: false, blocking_role_count: 2 })
    const open = await openConfirmation(2)
    expect(line(open, 0).textContent).toMatch(/used by an IAM role; will not be deleted$/)
    expect(confirmButton(open).textContent).toBe('Delete 1 identities')
    fireEvent.click(confirmButton(open))
    const result = (await screen.findByText('1 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: used by an IAM role, not deleted'])
    expect(backend.reviewedDeletes()).toEqual(['KEY002'])
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001']))
  })

  it('404 on the review counts as deleted without a DELETE; 404 on the DELETE counts as deleted', async () => {
    await seed(3)
    backend.deleteOutcome.set('KEY003', '404')
    backend.detail.delete(id(1)) // gone before its review is read
    const open = await openConfirmation(3)
    fireEvent.click(confirmButton(open))
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    expect(backend.reviewedDeletes()).toEqual(['KEY002', 'KEY003'])
  })

  it('a failed review read says the review is unavailable, sends no DELETE for it and keeps it selected', async () => {
    await seed(3)
    backend.readFailure.set(id(1), 'transport')
    backend.readFailure.set(id(2), '500')
    const open = await openConfirmation(3)
    expect(line(open, 0).textContent).toContain('review unavailable')
    expect(line(open, 1).textContent).toContain('review unavailable')
    expect(confirmButton(open).textContent).toBe('Delete 1 identities')
    fireEvent.click(confirmButton(open))
    const result = (await screen.findByText('1 deleted, 2 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: review unavailable, not deleted', 'KEY002: review unavailable, not deleted'])
    expect(backend.reviewedDeletes()).toEqual(['KEY003'])
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001', 'KEY002']))
  })
})

describe('US5-8/9: bounded counts', () => {
  it('shows a capped count as "<count_limit>+" with accessible "at least", read from the response, and counts below the limit exactly', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.reviewOverrides.set(id(1), { count_limit: 500 as never, truncated: true, virtual_bucket_count: 500, policy_attachment_count: 499, scoped_bucket_policy_count: 0, deletable: false, blocking_role_count: 0 })
    renderPage()
    await loaded()
    const open = await openConfirmation(1, false)
    await waitFor(() => expect(within(open).queryByText('500+ mappings')).not.toBeNull())
    expect(within(open).getByText('at least 500 mappings')).toBeTruthy()
    expect(line(open, 0).textContent).toContain('499 policy attachments')
    expect(line(open, 0).textContent).not.toContain('10000')
    expect(open.textContent).toMatch(/"\+" means at least that many, because the server counts only up to 500/)
  })

  it('not deletable without blocking roles: too many dependents, no DELETE, excluded from the count, reported and retained', async () => {
    await seed(2)
    backend.reviewOverrides.set(id(1), { truncated: true, virtual_bucket_count: 10000, deletable: false, blocking_role_count: 0 })
    const open = await openConfirmation(2)
    expect(line(open, 0).textContent).toMatch(/too many dependents for a reviewed delete; will not be deleted$/)
    expect(confirmButton(open).textContent).toBe('Delete 1 identities')
    fireEvent.click(confirmButton(open))
    const result = (await screen.findByText('1 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: too many dependents for a reviewed delete, not deleted'])
    expect(backend.reviewedDeletes()).toEqual(['KEY002'])
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001']))
  })

  it('only the STS count capped and deletable: shown as 10000+ and deleted normally with its token', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.reviewOverrides.set(id(1), { truncated: true, active_sts_session_count: 10000, deletable: true })
    renderPage()
    await loaded()
    const open = await openConfirmation(1)
    expect(within(open).getByText('10000+ active STS sessions')).toBeTruthy()
    expect(within(open).getByText('at least 10000 active STS sessions')).toBeTruthy()
    fireEvent.click(confirmButton(open))
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(backend.reviewedBodies).toEqual([{ expected_impact_token: backend.tokenOf(id(1)) }])
  })
})

describe('FR-069: leaving the page during a reviewed run', () => {
  it('leaving during a reviewed DELETE lets that request finish and starts no further DELETE or read', async () => {
    const view = await seed(3)
    const open = await openConfirmation(3)
    const step = gateStep()
    backend.gate = step.gate
    const error = vi.spyOn(console, 'error')
    fireEvent.click(confirmButton(open))
    await waitFor(() => expect(backend.reviewedDeletes()).toEqual(['KEY001']))
    view.unmount()
    step.release()
    await settleLong()
    expect(backend.reviewedDeletes()).toEqual(['KEY001'])
    expect(backend.reviewCalls().length).toBe(3)
    expect(error).not.toHaveBeenCalled()
  })

  it('leaving while the reviews load drops their results without an error', async () => {
    const view = await seed(2)
    const step = gateStep()
    backend.readGate = step.gate
    const error = vi.spyOn(console, 'error')
    await openConfirmation(2, false)
    view.unmount()
    step.release()
    await settleLong()
    expect(backend.reviewedDeletes()).toEqual([])
    expect(error).not.toHaveBeenCalled()
  })
})
