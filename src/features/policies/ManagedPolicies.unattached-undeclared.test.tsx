// @vitest-environment jsdom
// US4-4 (T011 #190, FR-060, FR-063): when the pinned contract does not declare the filter and the count,
// the page offers no "Unattached only" control and never sends the parameter or calls the count.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { allPages } from './ManagedPolicies.unattached.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('./policy-cleanup-capability', () => ({ policyCleanupCapability: { unattachedFilter: false, serverCount: false } }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { query?: Record<string, unknown> } }) => Promise<unknown>>

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('shows no view control and sends neither the filter nor the count request', async () => {
  const pages = allPages()
  api.mockImplementation(async (op, input) => {
    if (op === 'listAdminPolicies') return pages[String(input?.parameters?.query?.after_id ?? '')] as never
    throw new Error(`unexpected request ${op}`)
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ManagedPolicies /></QueryClientProvider>)
  await screen.findByText('Unattached007')
  expect(screen.queryByRole('group', { name: 'Managed policy view' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Unattached only' })).toBeNull()
  expect(api.mock.calls.map(([op]) => op)).toEqual(['listAdminPolicies'])
  expect(api.mock.calls[0][1]?.parameters?.query).toEqual({ limit: 100, after_id: undefined })
})
