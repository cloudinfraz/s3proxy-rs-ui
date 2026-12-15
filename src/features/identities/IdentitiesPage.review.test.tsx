// @vitest-environment jsdom
// Review round 1 (P2-1, FR-033/FR-034): display, confirmation and recheck share one frozen target set.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { backend, clickConfirm, deleteSelected, dialog, id, identityRow, loaded, renderPage, resetBackend, selectListed } from './IdentitiesPage.cleanup.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('the confirmation acts on exactly the snapshot it showed', () => {
  const impact = () => within(dialog()!).getAllByRole('listitem').map(item => item.textContent)
  async function refreshWhileOpening(change: () => void) {
    backend.page(null, [identityRow(1)], null)
    renderPage()
    await loaded()
    selectListed()
    let release: () => void = () => undefined
    backend.listGate = new Promise<void>(resolve => { release = resolve })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    fireEvent.click(deleteSelected(1))
    await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    change()
    backend.listGate = null
    release()
    await waitFor(() => expect(backend.calls.filter(call => call.operation === 'listIdentityProjectionPage')).toHaveLength(2))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  }

  it('keeps showing the reviewed counts when a pending refresh brings new attachment counts, and the backend refuses the stale token (US5)', async () => {
    await refreshWhileOpening(() => { backend.page(null, [identityRow(1, { policy_attachment_count: 1 })], null); backend.changeAfterReview(id(1)) })
    expect(impact()).toEqual(['KEY001: 0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles'])
    await clickConfirm(dialog()!, 'Delete 1 identities')
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(screen.getByText('KEY001: changed since review, not deleted')).toBeTruthy()
    expect(backend.deletes()).toEqual(['KEY001'])
  })

  it('never turns into a silent "Delete 0 identities" when the refresh removes the only candidate', async () => {
    await refreshWhileOpening(() => { backend.page(null, [identityRow(1, { virtual_bucket_count: 2 })], null); backend.changeAfterReview(id(1)) })
    expect(impact()).toEqual(['KEY001: 0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles'])
    expect(within(dialog()!).getByRole('button', { name: 'Delete 1 identities' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete 0 identities', hidden: true })).toBeNull()
    await clickConfirm(dialog()!, 'Delete 1 identities')
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(screen.getByText('KEY001: changed since review, not deleted')).toBeTruthy()
    expect(backend.deletes()).toEqual(['KEY001'])
  })

  it('deletes the reviewed identity when the refresh changed nothing that matters', async () => {
    await refreshWhileOpening(() => undefined)
    await clickConfirm(dialog()!, 'Delete 1 identities')
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(backend.deletes()).toEqual(['KEY001'])
  })
})
