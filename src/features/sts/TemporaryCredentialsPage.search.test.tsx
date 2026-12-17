// @vitest-environment jsdom
// T019 (#246): "Search roles by name" on the Temporary credentials role list. Same operation, parameter and rules as the IAM roles page.
// Rendered page, real React Query, request log with the EXACT query. API mocked only at invokeOperation. Synthetic data only.
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { roleCatalog, rolePage } from '../roles/RolesPage.fixtures'
import TemporaryCredentialsPage from './TemporaryCredentialsPage'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Query = { limit?: number; after_id?: string; role_name_prefix?: string }
const api = vi.mocked(invokeOperation) as unknown as { mockImplementation: (fn: (op: string, input?: { parameters?: { query?: Query } }) => Promise<unknown>) => void }
const capabilities = { plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true, assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true, usable_registry_auth_modes: ['access_key'], legacy_routing_available: false, public_sts_endpoint: 'https://sts.example.test', public_s3_endpoint: 'https://s3.example.test' }
const calls: Array<{ op: string; query: Query }> = []
let vanish = false
const wire = (query: Query) => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined))
const lists = () => calls.filter(call => call.op === 'listAdminRoles').map(call => wire(call.query))

beforeEach(() => {
  calls.length = 0; vanish = false
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  const rows = roleCatalog()
  api.mockImplementation(async (op, input) => {
    const query = input?.parameters?.query ?? {}
    calls.push({ op, query })
    if (op === 'getCapabilities') return capabilities
    if (op !== 'listAdminRoles') throw new Error(`Unexpected API operation: ${op}`)
    const prefix = query.role_name_prefix?.toLowerCase()
    const matching = rows.filter(row => prefix === undefined || row.role_name.toLowerCase().startsWith(prefix))
    if (prefix !== undefined && query.after_id !== undefined && vanish) throw new ApiError(409, 'The request conflicts with the current state. Refresh and try again.')
    const from = query.after_id === undefined ? 0 : matching.findIndex(row => row.id === query.after_id) + 1
    const items = matching.slice(from, from + 100)
    return rolePage(items, from + 100 < matching.length ? items[items.length - 1].id : null)
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); focusManager.setFocused(undefined) })

const renderPage = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000, refetchOnWindowFocus: 'always' } } })}><MemoryRouter><TemporaryCredentialsPage /></MemoryRouter></QueryClientProvider>)
const field = () => screen.getByLabelText('Search roles by name') as HTMLInputElement
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const live = () => field().closest('.role-search')!.querySelector('[aria-live="polite"]')!
const listed = () => waitFor(() => expect(live().textContent).toMatch(/are listed\.|No role name/))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const go = async (name: 'Next role page' | 'Previous role page') => {
  await waitFor(() => expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('Temporary credentials role list without a term (MNC-F1)', () => {
  it('sends exactly { limit: 100 } and the returned cursor, as before', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await go('Next role page')
    await screen.findByText('/Report-098')
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, after_id: 'r-097' }])
  })
})

describe('Temporary credentials role search (US6-1)', () => {
  it('sends nothing before 300 ms idle, then exactly role_name_prefix and limit; labels term and order, no count', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    type('rep'); type('report')
    expect(lists()).toStrictEqual([{ limit: 100 }])
    await listed()
    expect(lists()).toStrictEqual([{ limit: 100 }, { limit: 100, role_name_prefix: 'report' }])
    await screen.findByText('/Report-001')
    expect(screen.queryByText('/Admin_ops')).toBeNull()
    expect(screen.getByText('Roles whose name starts with "report"')).toBeTruthy()
    expect(screen.getByText(/Ordered by role name, ignoring upper and lower case, then by id/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/\d+ (?:roles )?(?:match|found|result)/i)
  })
  it('pages with the prefix and cursor; a new term restarts at page 1; clearing restores the list', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    type('report'); enter(); await listed()
    await screen.findByText('/Report-001')
    await go('Next role page')
    await screen.findByText('/Report-101')
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, role_name_prefix: 'report' }, { limit: 100, role_name_prefix: 'report', after_id: 'r-100' }])
    type('zeta'); enter(); await listed()
    await screen.findByText('/Zeta')
    expect(screen.getByText('Page 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText('/Admin_ops')
  })
  it('an invalid term sends nothing (Refresh included) and shows no list or pagination', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    type('bad term'); enter()
    await waitFor(() => expect(live().textContent).toMatch(/Not searched/))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await wait(300)
    expect(lists()).toStrictEqual([{ limit: 100 }])
    expect(screen.queryByText('/Admin_ops')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next role page' })).toBeNull()
    expect(field().getAttribute('aria-invalid')).toBe('true')
  })
  it('a 400 shows the error for the search, no unfiltered fallback; the plain list and the search keep separate caches', async () => {
    const rows = roleCatalog()
    api.mockImplementation(async (op, input) => {
      const query = input?.parameters?.query ?? {}
      calls.push({ op, query })
      if (op === 'getCapabilities') return capabilities
      if (query.role_name_prefix) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
      return rolePage(rows.slice(0, 100), null)
    })
    renderPage()
    await screen.findByText('/Admin_ops')
    type('report'); enter()
    expect((await screen.findByRole('alert')).textContent).toContain('The request is invalid')
    expect(screen.queryByText('/Admin_ops')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await screen.findByText('/Admin_ops')
  })
  it('a vanished cursor (409) restarts at the first page under the same search, once, with a message (10 s cache)', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    type('report'); enter(); await listed()
    await screen.findByText('/Report-001')
    vanish = true
    await go('Next role page')
    await screen.findByText(/changed while you were paging/i)
    await screen.findByText('/Report-001')
    await wait(100)
    expect(lists().slice(1)).toStrictEqual([{ limit: 100, role_name_prefix: 'report' }, { limit: 100, role_name_prefix: 'report', after_id: 'r-100' }, { limit: 100, role_name_prefix: 'report' }])
  })
  it('FR-182: tab focus sends no extra list request while a term is active; without a term the plain list keeps its refresh', async () => {
    renderPage()
    await screen.findByText('/Admin_ops')
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await waitFor(() => expect(lists()).toHaveLength(2))
    type('report'); enter(); await listed()
    await screen.findByText('/Report-001')
    const before = lists().length
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await wait(200)
    expect(lists()).toHaveLength(before)
  })
})
