// @vitest-environment jsdom
// #263: the stale-CSRF refusal in the policy bulk cleanup. Only the failed row's text changes; counts, order and requests do not.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { markStaleCsrf, STALE_CSRF_ITEM_MESSAGE, STALE_CSRF_MESSAGE } from '../../api/stale-csrf'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { candidatePage, page } from './ManagedPolicies.cleanup.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string> }; body?: unknown }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const deleteErrors = new Map<string, Error>()
const deleted: string[] = []

beforeEach(() => {
  deleteErrors.clear(); deleted.length = 0
  api.mockImplementation(async (op, input) => {
    const id = input?.parameters?.path?.policy_id ?? ''
    const rows = candidatePage()
    if (op === 'listAdminPolicies') return page(rows) as never
    if (op === 'getAdminPolicy') return { policy: rows.find(row => row.id === id)!, document: { Version: '2012-10-17', Statement: [] }, impact_token: `fresh-${id}` } as never
    if (op === 'deleteReviewedAdminPolicy') {
      deleted.push(id)
      const error = deleteErrors.get(id)
      if (error) throw error
      return { detail: null } as never
    }
    throw new Error(`unexpected request ${op}`)
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('policy bulk cleanup with a stale CSRF refusal', () => {
  it('records the refused item as failed with the clear message, in order, without replay or stopping', async () => {
    deleteErrors.set('cand-002', markStaleCsrf(new ApiError(403, STALE_CSRF_MESSAGE, 'AccessDenied')))
    deleteErrors.set('cand-003', new ApiError(403, 'denied', 'AccessDenied'))
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ManagedPolicies /></QueryClientProvider>)
    await screen.findAllByText('Candidate001')
    for (const name of ['Candidate001', 'Candidate002', 'Candidate003']) fireEvent.click(screen.getByRole('checkbox', { name: `Select ${name} for cleanup` }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (3)' }))
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })).getByRole('button', { name: 'Delete 3 policies' }))
    expect(await screen.findByText('1 deleted, 2 failed, 0 need verification.')).toBeTruthy()
    expect(screen.getByText(`Candidate002: ${STALE_CSRF_ITEM_MESSAGE}`)).toBeTruthy()
    expect(screen.getByText('Candidate003: deletion failed')).toBeTruthy()
    expect(deleted).toEqual(['cand-001', 'cand-002', 'cand-003'])
  })
})
