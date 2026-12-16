// @vitest-environment jsdom
// T006 (#233): find a backend by exact name in the mapping dialog's "Backend override" picker.
// Real React Query, the rendered page, request log. Synthetic data only; the wanted backend is on option page 3.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { backendId, backendOption, backendOptionPage, backendProjection, wantedBackend, wantedBackendName } from '../backends/backend-find.fixtures'
import VirtualMappingsPage from './VirtualMappingsPage'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  Page: ({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) => <main><h1>{title}</h1>{action}{children}</main>,
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
  DataTable: ({ rows, loading }: { rows: unknown[]; loading: boolean }) => loading ? <p role="status">Loading...</p> : <div>{rows.length} rows</div>,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const capabilities = { plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true, assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true, usable_registry_auth_modes: ['managed_identity'], legacy_routing_available: true, public_sts_endpoint: null, public_s3_endpoint: null }
const FINDER = 'Find backend by exact name'

function setup() {
  api.mockImplementation(async (operationId, input) => {
    if (operationId === 'listVirtualMappings') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listIdentityProjectionPage') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'getCapabilities') return capabilities
    if (operationId === 'listBackendOptions') return backendOptionPage(input?.parameters?.query?.after_id as string | undefined)
    if (operationId === 'getBackendProjection') {
      const name = input?.parameters?.path?.name
      if (name === wantedBackendName) return backendProjection()
      if (name === 'backend-005') return backendProjection(backendOption(5))
      if (name === 'backend-disabled') return backendProjection(backendOption(7, { name: 'backend-disabled', enabled: false }))
      if (name === 'backend-sas') return backendProjection(backendOption(8, { name: 'backend-sas', auth_mode: 'sas_token' }))
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    if (operationId === 'getBackendOption') return [wantedBackend, backendOption(5)].find(item => item.id === input?.parameters?.path?.backend_id) ?? Promise.reject(new ApiError(404, 'gone'))
    throw new Error(`unexpected request ${operationId}`)
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><VirtualMappingsPage /></MemoryRouter></QueryClientProvider>)
}
afterEach(() => { cleanup(); vi.resetAllMocks() })

const select = () => screen.getByLabelText('Backend override') as HTMLSelectElement
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
function find(name: string) {
  fireEvent.change(finder(), { target: { value: name } })
  fireEvent.click(within(finder().closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
}
async function open() {
  await screen.findByText('0 rows')
  await waitFor(() => expect(api.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(['getCapabilities', 'listBackendOptions', 'listIdentityProjectionPage'])))
  fireEvent.click(await screen.findByRole('button', { name: /add bucket routing/i }))
  await screen.findByRole('option', { name: /^backend-001/ })
}

describe('mapping dialog backend override: find by exact name', () => {
  it('US1-2: selects a backend from option page 3 with getBackendProjection then the existing getBackendOption, and no further option page', async () => {
    setup()
    await open()
    const before = api.mock.calls.length
    find(wantedBackendName)
    await waitFor(() => expect(select().value).toBe(wantedBackend.id))
    expect(status().textContent).toBe(`Backend "${wantedBackendName}" found and selected.`)
    expect(within(select()).getByRole('option', { name: `${wantedBackendName} / ${wantedBackend.azure_account}` })).toBeTruthy()
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getBackendProjection', { path: { name: wantedBackendName } }],
      ['getBackendOption', { path: { backend_id: wantedBackend.id } }],
    ])
    expect(api.mock.calls.filter(([id]) => id === 'listBackendOptions').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined }])
  })

  it('refuses a disabled backend and one whose authentication mode is not usable, and says why', async () => {
    setup()
    await open()
    fireEvent.change(select(), { target: { value: backendId(5) } })
    find('backend-disabled')
    await waitFor(() => expect(status().textContent).toBe('Backend "backend-disabled" is disabled and cannot be chosen.'))
    find('backend-sas')
    await waitFor(() => expect(status().textContent).toBe('Backend "backend-sas" uses an authentication mode that routing cannot use here.'))
    expect(select().value).toBe(backendId(5))
  })

  it('US1-3: a missing name is reported as not found and the choice stays', async () => {
    setup()
    await open()
    fireEvent.change(select(), { target: { value: backendId(5) } })
    find('missing-backend')
    await waitFor(() => expect(status().textContent).toBe('No backend is named "missing-backend". The match is exact.'))
    expect(select().value).toBe(backendId(5))
  })

  it('US1-6: a failure stays in the finder and retry works', async () => {
    let failures = 1
    const original = api.getMockImplementation()
    setup()
    const wrapped = api.getMockImplementation()!
    api.mockImplementation(async (operationId, input) => operationId === 'getBackendProjection' && failures-- > 0 ? Promise.reject(new ApiError(500, 'The control service could not complete the request.')) : wrapped(operationId, input))
    void original
    await open()
    find(wantedBackendName)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await waitFor(() => expect(select().value).toBe(wantedBackend.id))
  })
})
