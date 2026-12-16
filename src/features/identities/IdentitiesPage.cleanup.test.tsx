// @vitest-environment jsdom
// T004 (US2, FR-001/FR-002/FR-030/FR-034): characterization of identity bulk cleanup.
// The real page, real components, real queries and a real router are rendered; only the transport
// (`invokeOperation`) is replaced by a synthetic in-memory backend. Fixtures are synthetic, never real data.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

// The synthetic backend and page helpers are shared with the other identity page tests.
import { active, backend, checkbox, checkedKeys, clickConfirm, confirmRun, deleteSelected, dialog, id, identityRow, loaded, queryCheckbox, renderPage, resetBackend, seedTwentyFiveCandidates, selectListed, settle } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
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
      // US5 intentional change (MNC-I6): the description gains the review time and the STS sentence, and the lines show every review count.
      expect(open.textContent).toContain('Deletes each selected identity through the reviewed audited operation. Completed deletions are not rolled back if a later item fails.')
      expect(await within(open).findByRole('button', { name: 'Delete 2 identities' })).toBeTruthy()
      const items = within(open).getAllByRole('listitem').map(item => item.textContent)
      expect(items).toEqual(['KEY001: 0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles', 'KEY002: 0 mappings, 2 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles'])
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
      await within(open).findByRole('button', { name: 'Delete 2 identities' })
      expect(within(open).getAllByRole('listitem').map(item => item.textContent)).toEqual(['KEY001: 0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles', 'KEY900: 2 mappings, 1 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles'])
      await clickConfirm(open, 'Delete 2 identities')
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
    it('page change (next and previous) clears the selection and closes the confirmation', async () => {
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
      // Intentional change (owner-approved, P2-2): a page change also closes the confirmation (US2-7, MNC-I9).
      await waitFor(() => expect(dialog()).toBeNull())
      await settle()
      expect(backend.deletes()).toEqual([])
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

// T006 (US2-4, US2-5, FR-033, FR-034), replaced by the reviewed delete (US5, FR-064, intentional change): the freshness
// check is the review token the backend verifies, so there is no second read and no count comparison in the UI.
describe('identity cleanup deletes through the reviewed delete (intentional change, FR-064)', () => {
  const link = `/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`
  const changedLine = (key: string) => `${key}: changed since review, not deleted`

  it('reads each review when the confirmation opens and then deletes each identity in selection order, one at a time', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    renderPage()
    await loaded()
    selectListed()
    const mark = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark)).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `DELETE ${id(1)}`, `DELETE ${id(2)}`])
    expect(backend.maxInFlight).toBe(1)
  })

  it('does not delete an identity that changed after the confirmation was shown (the backend refuses the token), reports it, and still deletes the others', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(3))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await within(open).findByRole('button', { name: 'Delete 3 identities' })
    expect(within(open).getAllByRole('listitem')[1].textContent).toBe('KEY002: 0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles')
    backend.changeAfterReview(id(2)) // changed elsewhere after review
    await clickConfirm(open, 'Delete 3 identities')
    const result = (await screen.findByText('2 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual([changedLine('KEY002')])
    expect(backend.deletes()).toEqual(['KEY001', 'KEY002', 'KEY003'])
    await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
    expect(screen.getByText('KEY002')).toBeTruthy() // untouched
    expect(checkedKeys()).toEqual(['KEY002']) // retained like any failed item
  })

  it('counts a 404 on the review as already deleted, without sending a DELETE', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    renderPage()
    await loaded()
    selectListed()
    backend.detail.delete(id(1)) // deleted elsewhere
    fireEvent.click(deleteSelected(2))
    await clickConfirm(await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' }), 'Delete 1 identities')
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.deletes()).toEqual(['KEY002'])
  })

  // Restored from the old all-failed test; only the failure wording (US5) and the exit control (nothing is deletable, so
  // "Report without deleting" replaces the confirm button) differ. Selection and focus (MNC-I8) are asserted as before.
  it('does not delete when every review read fails, and says the review is unavailable (never "needs verification")', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.readFailure.set(id(1), 'transport')
    backend.readFailure.set(id(2), '500')
    renderPage()
    await loaded()
    selectListed()
    deleteSelected(2).focus()
    fireEvent.click(deleteSelected(2))
    await clickConfirm(await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' }), 'Report without deleting')
    const status = (await screen.findByText('0 deleted, 2 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(screen.getByText('KEY001: review unavailable, not deleted')).toBeTruthy()
    expect(screen.getByText('KEY002: review unavailable, not deleted')).toBeTruthy()
    expect(backend.deletes()).toEqual([])
    expect(backend.calls.some(call => call.operation === 'deleteReviewedAdminIdentity' || call.operation === 'deleteCredential')).toBe(false)
    await waitFor(() => expect(checkedKeys()).toEqual(['KEY001', 'KEY002']))
    expect(dialog()).toBeNull()
    // Focus is on the result region or, as in the other retained-selection runs, the enabled trigger; never the body.
    await waitFor(() => expect([status, deleteSelected(2)]).toContain(document.activeElement))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('does not delete when the review read fails, and says the review is unavailable (never "needs verification")', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    backend.readFailure.set(id(1), 'transport')
    backend.readFailure.set(id(2), '500')
    renderPage()
    await loaded()
    selectListed()
    fireEvent.click(deleteSelected(3))
    await clickConfirm(await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' }), 'Delete 1 identities')
    await screen.findByText('1 deleted, 2 failed, 0 need verification.')
    expect(screen.getByText('KEY001: review unavailable, not deleted')).toBeTruthy()
    expect(screen.getByText('KEY002: review unavailable, not deleted')).toBeTruthy()
    expect(backend.deletes()).toEqual(['KEY003'])
  })

  it('still counts a 404 on the DELETE as deleted after a successful review', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.deleteOutcome.set('KEY001', '404')
    renderPage()
    await loaded()
    selectListed()
    const mark = backend.calls.length
    await confirmRun(1)
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark).slice(0, 2)).toEqual([`GET ${id(1)}`, `DELETE ${id(1)}`])
  })

  it('deletes an off-page readiness identity that has mappings, using its review', async () => {
    backend.page(null, [identityRow(1)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2, policy_attachment_count: 1 }))
    renderPage(link)
    await screen.findByText('Readiness candidate:')
    selectListed()
    const mark = backend.calls.length
    await confirmRun(2)
    await screen.findByText('2 deleted, 0 failed, 0 need verification.')
    expect(backend.sequence(mark).slice(0, 4)).toEqual([`GET ${id(1)}`, `GET ${id(900)}`, `DELETE ${id(1)}`, `DELETE ${id(900)}`])
  })

  it('does not delete a readiness identity that changed after its review (token refused)', async () => {
    backend.page(null, [active(1)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2, policy_attachment_count: 1 }))
    renderPage(link)
    await screen.findByText('Readiness candidate:')
    selectListed()
    fireEvent.click(deleteSelected(1))
    const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await within(open).findByRole('button', { name: 'Delete 1 identities' })
    backend.changeAfterReview(id(900))
    await clickConfirm(open, 'Delete 1 identities')
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(screen.getByText(changedLine('KEY900'))).toBeTruthy()
    expect(backend.deletes()).toEqual(['KEY900'])
  })

  it('sends nothing when the confirmed identity list is empty (no read, no delete)', async () => {
    backend.page(null, [identityRow(1)], null)
    renderPage()
    await loaded()
    expect(deleteSelected(0).disabled).toBe(true)
    expect(backend.deletes()).toEqual([])
    expect(backend.reviewCalls()).toEqual([])
  })
})

// T009 (009 US4): pins on the OLD page-scoped identity selection where T011 changes it, plus what must not change.
// Every test here passes on the unchanged production code. Tests marked "changes in T011" are edited there
// (spec intentional changes 1, 2, 4, 5, 6); each is listed in the PR body.
describe('T009: page-scoped selection characterization (old code)', () => {
  it('manual toggles out of page order: review reads, confirmation and reviewed deletes follow PAGE order (changes in T011: selection order)', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3), active(4)], null)
    renderPage()
    await loaded()
    fireEvent.click(checkbox('KEY003'))
    fireEvent.click(checkbox('KEY001'))
    fireEvent.click(checkbox('KEY002'))
    const mark = backend.calls.length
    await confirmRun(3)
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    // ids sent = ids selected = ids confirmed; the unselected rows are never read or deleted.
    expect(backend.sequence(mark)).toEqual([`GET ${id(1)}`, `GET ${id(2)}`, `GET ${id(3)}`, `DELETE ${id(1)}`, `DELETE ${id(2)}`, `DELETE ${id(3)}`])
    expect(backend.deletes()).not.toContain('KEY004')
  })

  it('Select listed candidates replaces a manual selection with the first 20 and the count label equals what is sent (changes in T011: adds up to the capacity)', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    fireEvent.click(checkbox('KEY025'))
    selectListed()
    expect(checkedKeys()).toHaveLength(20)
    expect(checkedKeys()).not.toContain('KEY025')
    expect(deleteSelected(20)).toBeTruthy()
  })

  it('page change drops the selection, also an off-page one is not remembered when coming back (changes in T011: the selection survives)', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    fireEvent.click(checkbox('KEY003'))
    expect(deleteSelected(1)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    await screen.findByText('KEY101')
    expect(deleteSelected(0).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous identity page' }))
    await loaded()
    expect(checkedKeys()).toEqual([])
    expect(backend.reviewCalls()).toEqual([])
    expect(backend.deletes()).toEqual([])
  })

  it('refresh drops a vanished identity silently: no announcement names it (changes in T011: announced)', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    renderPage()
    await loaded()
    selectListed()
    backend.pages.get(null)!.items = backend.pages.get(null)!.items.filter(item => item.s3_access_key !== 'KEY002')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(deleteSelected(2)).toBeTruthy())
    expect(document.body.textContent).not.toMatch(/KEY002/)
    expect(checkedKeys()).toEqual(['KEY001', 'KEY003'])
  })

  it('no review is read before the confirmation opens, and unselected candidates are never read (unchanged)', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    selectListed()
    await settle()
    expect(backend.reviewCalls()).toEqual([])
    fireEvent.click(deleteSelected(20))
    await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
    await waitFor(() => expect(backend.reviewCalls()).toHaveLength(20))
    expect(backend.reviewCalls()).not.toContain(id(21))
    expect(backend.deletes()).toEqual([])
  })

  it('no auto-continue: after a run with candidates left nothing is selected or sent, and a failed identity stays selected (unchanged)', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    renderPage()
    await loaded()
    fireEvent.click(checkbox('KEY001'))
    fireEvent.click(checkbox('KEY002'))
    backend.deleteOutcome.set('KEY002', '500')
    await confirmRun(2)
    await screen.findByText('1 deleted, 1 failed, 0 need verification.')
    await waitFor(() => expect(screen.queryByText('KEY001')).toBeNull())
    expect(checkedKeys()).toEqual(['KEY002'])
    expect(backend.deletes()).toEqual(['KEY001', 'KEY002'])
  })
})
