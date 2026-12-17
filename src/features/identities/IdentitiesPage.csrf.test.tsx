// @vitest-environment jsdom
// #263: the stale-CSRF refusal in the identity bulk cleanup. Only the failed row's text changes; counts, order and requests do not.
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STALE_CSRF_ITEM_MESSAGE } from '../../api/stale-csrf'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

import { backend, confirmRun, identityRow, loaded, renderPage, resetBackend, selectListed } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('identity bulk cleanup with a stale CSRF refusal', () => {
  it('records the refused item as failed with the clear message, in order, without replay or stopping', async () => {
    backend.page(null, [identityRow(1), identityRow(2), identityRow(3)], null)
    backend.deleteOutcome.set('KEY002', 'csrf')
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(3)
    const result = (await screen.findByText('2 deleted, 1 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual([`KEY002: ${STALE_CSRF_ITEM_MESSAGE}`])
    expect(backend.reviewedDeletes()).toEqual(['KEY001', 'KEY002', 'KEY003']) // one request per item, no replay, no stop
  })

  it('keeps the generic text for an ordinary failure next to it', async () => {
    backend.page(null, [identityRow(1), identityRow(2)], null)
    backend.deleteOutcome.set('KEY001', 'csrf')
    backend.deleteOutcome.set('KEY002', '500')
    renderPage()
    await loaded()
    selectListed()
    await confirmRun(2)
    const result = (await screen.findByText('0 deleted, 2 failed, 0 need verification.')).closest('[role="status"]') as HTMLElement
    expect(within(result).getAllByRole('listitem').map(item => item.textContent)).toEqual([`KEY001: ${STALE_CSRF_ITEM_MESSAGE}`, 'KEY002: deletion failed'])
  })
})
