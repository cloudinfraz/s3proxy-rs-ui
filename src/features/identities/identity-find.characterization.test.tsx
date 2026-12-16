// @vitest-environment jsdom
// T004 (#231) safety net: S3 identities details and the mapping dialog owner select as they behave today.
// Real React Query and the real page components; passes on the unchanged production code. Synthetic data only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import VirtualMappingsPage from '../buckets/VirtualMappingsPage'
import IdentitiesPage from './IdentitiesPage'
import { identityId, identityPage, wantedKey } from './identity-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> } }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const capabilities = { plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true, assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true, usable_registry_auth_modes: ['managed_identity'], legacy_routing_available: true, public_sts_endpoint: null, public_s3_endpoint: null }

function mount(node: React.ReactNode) {
  api.mockImplementation(async (operationId, input) => {
    const query = input?.parameters?.query ?? {}
    if (operationId === 'listIdentityProjectionPage') return identityPage(query.after_id as string | undefined, query.access_mode as string | undefined)
    if (operationId === 'getCapabilities') return capabilities
    if (operationId === 'listBackendOptions') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listVirtualMappings') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    throw new Error(`unexpected request ${operationId}`)
  })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>)
}
afterEach(() => { cleanup(); vi.resetAllMocks() })
const lists = () => api.mock.calls.filter(([id]) => id === 'listIdentityProjectionPage').map(([, input]) => input?.parameters?.query)

describe('S3 identities details (old behavior)', () => {
  it('lists one page with limit 100, opens details of a displayed row without any detail read, and pages by cursor', async () => {
    mount(<IdentitiesPage />)
    await screen.findByText('KEY0001')
    fireEvent.click(screen.getByRole('button', { name: /^View KEY0002/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    expect(within(dialog).getByText('KEY0002')).toBeTruthy()
    expect(api.mock.calls.some(([id]) => id === 'getIdentityProjection')).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: /Close/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    await screen.findByText('KEY0101')
    expect(lists()).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }, { limit: 100, after_id: identityId(100), access_mode: undefined }])
  })
})

describe('mapping dialog owner select (old behavior)', () => {
  it('lists the virtual identities of the shown page only, offers nothing beyond it, and never walks the pages', async () => {
    mount(<VirtualMappingsPage />)
    await waitFor(() => expect(api.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(['getCapabilities', 'listBackendOptions', 'listIdentityProjectionPage'])))
    fireEvent.click(await screen.findByRole('button', { name: /add bucket routing/i }))
    const owner = await screen.findByLabelText('Identity')
    await within(owner).findByRole('option', { name: 'KEY0001' })
    expect(within(owner).queryByRole('option', { name: wantedKey })).toBeNull()
    expect(within(owner).getAllByRole('option')).toHaveLength(101)
    expect(lists()).toEqual([{ limit: 100, after_id: undefined, access_mode: 'virtual' }])
  })
})
