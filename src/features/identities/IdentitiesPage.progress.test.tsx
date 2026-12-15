// @vitest-environment jsdom
// T007/T008 (US3-1..5, US3-7, FR-035/036/039): progress, outcomes, guidance, retry and focus on the identity cleanup page.
// Real page; only the transport is replaced by the synthetic in-memory backend. Never real data.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { active, backend, checkedKeys, confirmRun, deleteSelected, dialog, id, identityRow, loaded, renderPage, resetBackend, seedTwentyFiveCandidates, selectListed, settle } from './IdentitiesPage.cleanup.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const verifyGuidance = 'Refresh the list and check whether the items that need verification still exist before retrying.'
const statusOf = async (text: string) => (await screen.findByText(text)).closest('[role="status"]') as HTMLElement
const gateStep = () => { let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve }); return { gate, release } }
const deleteCalls = () => backend.calls.filter(call => call.operation === 'deleteReviewedAdminIdentity').length

describe('identity run progress (T007, US3-1)', () => {
  it('announces "Deleting k of N" in a status inside the confirmation, from the first item, without moving focus', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(3))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    expect(within(open).getByRole('status').textContent).toBe('')
    const confirmButton = await within(open).findByRole('button', { name: 'Delete 3 identities' })
    await waitFor(() => expect((confirmButton as HTMLButtonElement).disabled).toBe(false))
    confirmButton.focus()
    let step = gateStep()
    backend.gate = step.gate
    fireEvent.click(confirmButton)
    expect(within(dialog()!).getByRole('status').textContent).toBe('Deleting 1 of 3')
    for (const index of [1, 2, 3]) {
      await waitFor(() => expect(deleteCalls()).toBe(index))
      expect(within(dialog()!).getByRole('status').textContent).toBe(`Deleting ${index} of 3`)
      expect(within(dialog()!).getByRole('button', { name: 'Applying...' })).toBe(confirmButton)
      expect(document.activeElement).toBe(confirmButton)
      const released = step
      step = gateStep()
      backend.gate = step.gate
      await act(async () => { released.release() })
    }
    expect(await screen.findByText('3 deleted, 0 failed, 0 need verification.')).toBeTruthy()
    expect(screen.queryByText(/^Deleting \d+ of \d+$/)).toBeNull()
  })
})

describe('identity outcomes, guidance and retry (T008)', () => {
  it('US3-2/3: success, failure and timeout give the summary, one line per item, guidance, retained selection and one refetch', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    backend.deleteOutcome.set('KEY002', '500')
    backend.deleteOutcome.set('KEY003', 'transport')
    renderPage()
    await loaded()
    selectListed()
    const mark = backend.calls.length
    await confirmRun(3)
    const status = await statusOf('1 deleted, 1 failed, 1 need verification.')
    expect(within(status).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY002: deletion failed', 'KEY003: deletion outcome needs verification'])
    expect(within(status).getByText(verifyGuidance)).toBeTruthy()
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY002', 'KEY003']))
    expect(backend.calls.slice(mark).filter(call => call.operation === 'listIdentityProjectionPage')).toHaveLength(1)
  })

  it('shows no guidance when nothing needs verification', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.deleteOutcome.set('KEY002', '500')
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(2)
    await screen.findByText('1 deleted, 1 failed, 0 need verification.')
    expect(screen.queryByText(verifyGuidance)).toBeNull()
  })

  it('US3-4: a retry reads a fresh review of every retained identity before any delete (US5)', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.deleteOutcome.set('KEY001', 'transport')
    backend.deleteOutcome.set('KEY002', '500')
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(2)
    await screen.findByText('0 deleted, 1 failed, 1 need verification.')
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001', 'KEY002']))
    backend.deleteOutcome.clear()
    const mark = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark)).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `DELETE ${id(1)}`, `DELETE ${id(2)}`])
  })

  it('US3-5: with more candidates left on the refetched page nothing is selected or deleted automatically', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(20)
    await screen.findByText('20 deleted, 0 failed, 0 need verification.')
    await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
    expect(screen.getByText('KEY021')).toBeTruthy()
    expect(checkedKeys()).toEqual([])
    expect(deleteSelected(0).disabled).toBe(true)
    const deletesSoFar = backend.deletes().length
    await settle()
    expect(backend.deletes()).toHaveLength(deletesSoFar)
    expect(backend.deletes()).toHaveLength(20)
}, 60_000)

  it('US3-7/FR-039: when items stay selected focus is on the result status region or the enabled trigger, never the body', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.deleteOutcome.set('KEY002', '500')
    renderPage()
    await loaded()
    selectListed()
    deleteSelected(2).focus()
    await confirmRun(2)
    const status = await statusOf('1 deleted, 1 failed, 0 need verification.')
    await waitFor(() => expect(dialog()).toBeNull())
    await waitFor(() => expect([status, deleteSelected(1)]).toContain(document.activeElement))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('US3-7/FR-039: when nothing stays selected (trigger disabled) focus goes to the result status region', async () => {
    backend.page(null, [identityRow(1)], null)
    renderPage()
    await loaded()
    selectListed()
    deleteSelected(1).focus()
    await confirmRun(1)
    const status = await statusOf('1 deleted, 0 failed, 0 need verification.')
    await waitFor(() => expect(dialog()).toBeNull())
    await settle()
    expect(document.activeElement).toBe(status)
  })

  it('keeps the result status region in the page when the list refresh fails (degraded state)', async () => {
    backend.page(null, [identityRow(1), active(2)], null)
    renderPage()
    await loaded()
    selectListed()
    backend.listFails = true
    await confirmRun(1)
    const status = await statusOf('1 deleted, 0 failed, 0 need verification.')
    await waitFor(() => expect(dialog()).toBeNull())
    await settle()
    expect(status.isConnected).toBe(true)
  })
})

// Owner-approved scope extension (FR-069): leaving the page starts no further request of the run.
describe('identity run lifecycle: leaving the page', () => {
  async function start(count: number) {
    backend.page(null, Array.from({ length: count }, (_, index) => identityRow(index + 1)), null)
    const view = renderPage()
    await loaded()
    selectListed()
    return view
  }
  const settleLong = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })

  it('leave while the confirmation reads its reviews: no delete is ever sent and nothing is reported after the reads answer', async () => {
    const view = await start(3)
    const step = gateStep()
    backend.readGate = step.gate
    const error = vi.spyOn(console, 'error')
    fireEvent.click(deleteSelected(3))
    await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await waitFor(() => expect(backend.sequence()).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `GET ${id(3)}`]))
    view.unmount()
    step.release()
    await settleLong()
    expect(backend.sequence()).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `GET ${id(3)}`])
    expect(error).not.toHaveBeenCalled()
  })

  it('leave during a delete: that delete finishes, nothing later is read or deleted', async () => {
    const view = await start(3)
    const step = gateStep()
    backend.gate = step.gate
    await confirmRun(3)
    await waitFor(() => expect(backend.deletes()).toEqual(['KEY001']))
    view.unmount()
    step.release()
    await settleLong()
    expect(backend.sequence()).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `GET ${id(3)}`, `DELETE ${id(1)}`])
  })

  it('shows no result, progress or selection on the next visit and refetches nothing for the abandoned run', async () => {
    const view = await start(2)
    const step = gateStep()
    backend.gate = step.gate
    await confirmRun(2)
    await waitFor(() => expect(backend.deletes()).toEqual(['KEY001']))
    view.unmount()
    step.release()
    await settleLong()
    renderPage()
    await loaded('KEY002')
    expect(screen.queryByText(/deleted,/)).toBeNull()
    expect(screen.queryByText(/^Deleting/)).toBeNull()
    expect(checkedKeys()).toEqual([])
    expect(deleteSelected(0).disabled).toBe(true)
    expect(backend.deletes()).toEqual(['KEY001'])
  })
})
