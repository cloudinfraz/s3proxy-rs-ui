// @vitest-environment jsdom
// T019 (#246), safety net written BEFORE the change: the roles list behavior the search must not alter (MNC-F1, MNC-F8).
// Page-level: real page, real React Query, only invokeOperation is replaced. These pass on the code as it was before the search existed.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import RolesPage from './RolesPage'
import { roleCatalog, rolePage } from './RolesPage.fixtures'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> } }
const api = vi.mocked(invokeOperation) as unknown as { mockImplementation: (fn: (op: string, input?: Input) => Promise<unknown>) => void }
const calls: Array<{ op: string; query?: Record<string, unknown> }> = []
const wire = (query?: Record<string, unknown>) => Object.fromEntries(Object.entries(query ?? {}).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listAdminRoles').map(call => wire(call.query))
let failList = false

beforeEach(() => {
  calls.length = 0; failList = false
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
  const rows = roleCatalog()
  api.mockImplementation(async (op, input) => {
    calls.push({ op, query: input?.parameters?.query })
    if (op === 'listAdminRoles') {
      if (failList) throw new Error('roles unavailable')
      const after = input?.parameters?.query?.after_id as string | undefined
      const from = after === undefined ? 0 : rows.findIndex(row => row.id === after) + 1
      const items = rows.slice(from, from + 100)
      return rolePage(items, from + 100 < rows.length ? items[items.length - 1].id : null)
    }
    if (op === 'getCapabilities') return { assume_role_ready: true }
    if (op === 'getAdminRole') return { role: rows.find(row => row.id === input?.parameters?.path?.role_id), trust: { statements: [] }, policies: [], retained_sessions: { count: 0, truncated: false, deletion_eligible: false }, impact_token: 't', limits: rolePage([], null).limits }
    return undefined
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })
const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RolesPage /></QueryClientProvider>)
const next = () => screen.getByRole('button', { name: 'Next role page' }) as HTMLButtonElement
const go = async (name: 'Next role page' | 'Previous role page') => {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('IAM roles list without a search term (MNC-F1)', () => {
  it('sends exactly { limit: 100 } on page 1, the returned cursor on page 2 and none again when going back', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await go('Next role page')
    await screen.findByText('/Report-098')
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, after_id: 'r-097' }])
    expect(screen.getByText('Page 2')).toBeTruthy()
    expect(next().disabled).toBe(true)
    await go('Previous role page')
    await screen.findByText('/Admin_ops')
    expect(screen.getByText('Page 1')).toBeTruthy()
  })
  it('Refresh repeats the same request and an error shows a banner with Retry that repeats it', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(lists()).toHaveLength(2))
    failList = true
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect((await screen.findByRole('alert')).textContent).toContain('roles unavailable')
    failList = false
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    await screen.findByText('/Admin_ops')
    expect(lists().every(query => JSON.stringify(query) === '{"limit":100}')).toBe(true)
  })
  it('opens the detail of a listed role with the single-item request (MNC-F8)', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'View Zeta' }))
    await screen.findByText('arn:aws:iam::123456789012:role/Zeta')
    expect(calls.filter(call => call.op === 'getAdminRole')).toHaveLength(1)
  })
})
