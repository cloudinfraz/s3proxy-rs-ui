// @vitest-environment jsdom
// 009 FR-182: a committed name search is never re-sent by a window focus or a reconnect (production query defaults, request log).
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { appQueryDefaults } from '../../query-defaults'
import ManagedPolicies from './ManagedPolicies'
import { page, policy } from './ManagedPolicies.cleanup.fixtures'
import { cleanupSummary } from './ManagedPolicies.unattached.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { query?: { name_prefix?: string } } }) => Promise<unknown>>
const calls: Array<{ op: string; prefix?: string }> = []

beforeEach(() => {
  calls.length = 0
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
  api.mockImplementation(async (op, input) => {
    calls.push({ op, prefix: input?.parameters?.query?.name_prefix })
    if (op === 'listAdminPolicies') return page(input?.parameters?.query?.name_prefix ? [policy({ id: 's-1', name: 'Smoke-1' })] : [policy({ id: 'a-1', name: 'Alpha_policy' })], null) as never
    if (op === 'getAdminPolicyCleanupSummary') return cleanupSummary({ unattached_deletable_count: 7 }) as never
    throw new Error(`unexpected request ${op}`)
  })
})
afterEach(() => { vi.useRealTimers(); cleanup(); vi.resetAllMocks() })

const lists = () => calls.filter(call => call.op === 'listAdminPolicies').length
const refocus = () => act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
const reconnect = () => act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true) })
const later = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11_000 })
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 100)) })

it('sends no extra list request on focus or reconnect after the freshness window; the plain list refetches on focus again', async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: appQueryDefaults })}><ManagedPolicies /></QueryClientProvider>)
  await screen.findByText('Alpha_policy')
  const field = screen.getByLabelText('Search policies by name')
  fireEvent.change(field, { target: { value: 'Smoke' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  await screen.findByText('Smoke-1')
  const sent = lists()
  later()
  await refocus()
  await reconnect()
  await settle()
  expect(lists()).toBe(sent)
  fireEvent.change(field, { target: { value: '' } })
  await screen.findByText('Alpha_policy')
  await settle()
  const plain = lists()
  later()
  await refocus()
  await waitFor(() => expect(lists()).toBeGreaterThan(plain))
})
