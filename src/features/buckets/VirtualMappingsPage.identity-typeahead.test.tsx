// @vitest-environment jsdom
// T016 (#243): identity typeahead in the mapping dialog's Identity picker (virtual identities only).
// Real React Query, the rendered page, request log. Synthetic data only; the wanted backend is on option page 3.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { backendOptionPage } from '../backends/backend-find.fixtures'
import type { Schema } from '../../api/control'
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
const identity = (n: number, patch: Partial<Schema['IdentityProjection']> = {}): Schema['IdentityProjection'] => ({ credential_id: `0000000${n}-0000-4000-8000-000000000000`, s3_access_key: `VIRT${n}`, azure_account: `acct${n}`, access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...patch })
const page = [identity(1)]
const matches = [identity(7), identity(8, { enabled: false }), identity(9, { access_mode: 'direct' })]
const searches = () => api.mock.calls.filter(([id, input]) => id === 'listIdentityProjectionPage' && input?.parameters?.query?.s3_access_key_prefix !== undefined)

function setup() {
  api.mockImplementation(async (operationId, input) => {
    if (operationId === 'listVirtualMappings') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listIdentityProjectionPage') return { items: input?.parameters?.query?.s3_access_key_prefix ? matches : page, next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'getCapabilities') return capabilities
    if (operationId === 'listBackendOptions') return backendOptionPage(undefined)
    throw new Error(`unexpected request ${operationId}`)
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><VirtualMappingsPage /></MemoryRouter></QueryClientProvider>)
}
afterEach(() => { cleanup(); vi.resetAllMocks() })

const LABEL = 'Search identities by prefix'
const box = () => screen.getByRole('combobox', { name: LABEL }) as HTMLInputElement
const live = () => box().closest('.search-combobox')!.querySelector('[aria-live]')!.textContent
const select = () => screen.getByLabelText('Identity') as HTMLSelectElement
async function open() {
  await screen.findByText('0 rows')
  fireEvent.click(await screen.findByRole('button', { name: /add bucket routing/i }))
  await screen.findByRole('option', { name: 'VIRT1' })
}
async function choose(term: string, name: string) {
  box().focus(); fireEvent.change(box(), { target: { value: term } })
  const list = await screen.findByRole('listbox', { name: LABEL })
  fireEvent.click(within(list).getByRole('option', { name }))
}

describe('mapping dialog identity picker: typeahead', () => {
  it('searches virtual identities only, retains an off-page choice as the owner, and refuses disabled and direct matches', async () => {
    setup(); await open()
    await choose('VIRT', 'VIRT7')
    expect(searches()).toHaveLength(1)
    expect(searches()[0][1]?.parameters?.query).toEqual({ limit: 100, access_mode: 'virtual', s3_access_key_prefix: 'VIRT' })
    expect(select().value).toBe(matches[0].credential_id)
    expect(within(select()).getByRole('option', { name: 'VIRT7' })).toBeTruthy()
    expect(live()).toBe('Identity "VIRT7" selected.')
    await choose('VIRT', 'VIRT8')
    expect(live()).toBe('Identity "VIRT8" is disabled and cannot be chosen as the owner.')
    expect(select().value).toBe(matches[0].credential_id)
    await choose('VIRT', 'VIRT9')
    expect(live()).toBe('Identity "VIRT9" is a direct identity. Bucket routing owners must be virtual identities.')
    expect(select().value).toBe(matches[0].credential_id)
  })
})
