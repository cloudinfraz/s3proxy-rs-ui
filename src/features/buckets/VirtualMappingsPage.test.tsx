// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { useQuery } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import { invalidateControl } from '../../api/query-keys'
import VirtualMappingsPage from './VirtualMappingsPage'

vi.mock('@tanstack/react-query', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-query')>(),
  useQuery: vi.fn(),
  useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
}))
vi.mock('../../api/client', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/client')>(),
}))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

const api = invokeOperation as unknown as Mock<(operationId: string, input?: OperationMockInput) => Promise<unknown>>
type OperationMockInput = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
vi.mock('../../api/query-keys', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/query-keys')>(),
  invalidateControl: vi.fn(() => Promise.resolve()),
}))

type QueryState<T> = {
  data: T | undefined
  isPending: boolean
  isFetching: boolean
  isError: boolean
  error: Error | null
  refetch: ReturnType<typeof vi.fn>
}

const summary: Schema['VirtualMappingSummary'] = {
  id: 'mapping-id',
  virtual_bucket_name: 'photos',
  azure_container: 'photos-container',
  credential_id: 'identity-id',
  credential_access_key: 'virtual-owner',
  backend_id: null,
  endpoint_prefix: null,
  enabled: true,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
}
const mapping: Schema['AdminVirtualMapping'] = {
  ...summary,
  credential_default_backend_id: null,
  impact_token: 'impact-token',
}
const identity: Schema['IdentityProjection'] = {
  credential_id: 'identity-id',
  s3_access_key: 'virtual-owner',
  azure_account: 'legacyaccount',
  access_mode: 'virtual',
  use_managed_identity: true,
  versioning_enabled: false,
  default_backend_id: null,
  enabled: true,
  virtual_bucket_count: 1,
  policy_attachment_count: 2,
}
const backend: Schema['StorageBackendOption'] = {
  id: 'backend-id',
  name: 'archive',
  azure_account: 'archiveaccount',
  auth_mode: 'managed_identity',
  enabled: true,
}
const capabilities: Schema['ControlCapabilities'] = {
  plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true,
  assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true,
  usable_registry_auth_modes: ['managed_identity'], legacy_routing_available: true,
  public_sts_endpoint: null, public_s3_endpoint: null,
}

function state<T>(data?: T, overrides: Partial<QueryState<T>> = {}): QueryState<T> {
  return { data, isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(), ...overrides }
}

function renderPage(initialEntry = '/buckets') {
  return render(<VirtualMappingsPage />, { wrapper: ({ children }) => <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter> })
}

let mappingsQuery: QueryState<Schema['VirtualMappingPage']>
let identityQuery: QueryState<Schema['IdentityProjection']>
let identityOptionsQuery: QueryState<Schema['IdentityProjectionPage']>
let backendQuery: QueryState<Schema['StorageBackendOption']>
let backendOptionsQuery: QueryState<Schema['StorageBackendOptionPage']>
let capabilitiesQuery: QueryState<Schema['ControlCapabilities']>

beforeEach(() => {
  mappingsQuery = state({ items: [summary], next_after_id: 'next-id' })
  identityQuery = state(identity)
  identityOptionsQuery = state({ items: [identity], next_after_id: null, default_page_size: 100, max_page_size: 200 })
  backendQuery = state(backend)
  backendOptionsQuery = state({ items: [backend], next_after_id: null, default_page_size: 100, max_page_size: 200 })
  capabilitiesQuery = state(capabilities)
  vi.mocked(api).mockReset()
  vi.mocked(invalidateControl).mockClear()
  vi.mocked(useQuery).mockImplementation(options => {
    const key = (options as { queryKey: readonly unknown[] }).queryKey
    if ((options as { enabled?: boolean }).enabled === false) return state() as never
    if (key[1] === 'buckets') return mappingsQuery as never
    if (key[1] === 'identities' && key[2] === 'page') return identityOptionsQuery as never
    if (key[1] === 'identities' && key[2] === 'detail') return identityQuery as never
    if (key[1] === 'backends' && key[2] === 'options' && key[3] === 'page') return backendOptionsQuery as never
    if (key[1] === 'backends' && key[2] === 'options') return backendQuery as never
    return capabilitiesQuery as never
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('VirtualMappingsPage', () => {
  it('renders loading, retryable error, data, and pagination states', () => {
    mappingsQuery = { data: undefined, isPending: true, isFetching: false, isError: false, error: null, refetch: vi.fn() }
    const view = renderPage()
    expect(screen.getByRole('status').textContent).toContain('Loading...')

    mappingsQuery = { data: undefined, isPending: false, isFetching: false, isError: true, error: new Error('mapping list failed'), refetch: vi.fn() }
    view.rerender(<VirtualMappingsPage />)
    expect(screen.getByRole('alert').textContent).toContain('mapping list failed')
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(mappingsQuery.refetch).toHaveBeenCalledOnce()

    mappingsQuery = state({ items: [summary], next_after_id: 'next-id' })
    view.rerender(<VirtualMappingsPage />)
    expect(screen.getByText('virtual-owner')).toBeTruthy()
    expect(screen.getByText('Page 1')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByText('Page 2')).toBeTruthy()
  })

  it('loads and presents authoritative mapping details', async () => {
    vi.mocked(api).mockResolvedValue(mapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'View photos' }))
    const dialog = await screen.findByRole('dialog', { name: 'Mapping details' })
    expect(api).toHaveBeenCalledWith('getVirtualMapping', { parameters: { path: { id: 'mapping-id' } } })
    expect(within(dialog).getByText('mapping-id')).toBeTruthy()
    expect(within(dialog).getByText('Legacy account: legacyaccount / photos-container')).toBeTruthy()
  })

  it('reviews and creates a mapping with a reviewed backend revision', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce({ id: 'backend-id', azure_account: 'archiveaccount', auth_mode: 'managed_identity', enabled: true, revision: 7 })
      .mockResolvedValueOnce(mapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    fireEvent.change(screen.getByLabelText('S3 bucket'), { target: { value: 'new-photos' } })
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'new-container' } })
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: 'identity-id' } })
    fireEvent.change(screen.getByLabelText('Backend override'), { target: { value: 'backend-id' } })
    fireEvent.change(screen.getByLabelText('Endpoint prefix'), { target: { value: 'media' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))

    expect(await screen.findByRole('dialog', { name: 'Confirm mapping change' })).toBeTruthy()
    expect(api).toHaveBeenNthCalledWith(1, 'reviewMappingBackend', { parameters: { path: { id: 'backend-id' } } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenNthCalledWith(2, 'createVirtualMapping', {
      body: { virtual_bucket_name: 'new-photos', azure_container: 'new-container', credential_id: 'identity-id', backend_id: 'backend-id', endpoint_prefix: 'media', expected_backend_revision: 7 },
    }))
    expect(invalidateControl).toHaveBeenCalledOnce()
  })

  it('keeps the selected identity while paging the identity selector', async () => {
    identityOptionsQuery = state({ items: [identity], next_after_id: 'identity-id', default_page_size: 100, max_page_size: 200 })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    const select = screen.getByLabelText('Identity') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'identity-id' } })
    expect(select.value).toBe('identity-id')
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    expect(select.value).toBe('identity-id')
    fireEvent.click(screen.getByRole('button', { name: 'Previous identity options page' }))
    expect(select.value).toBe('identity-id')
  })

  it('states the identity range and declared id order, and its first option does not claim completeness (009 T007)', () => {
    identityOptionsQuery = state({ items: [identity], next_after_id: 'identity-id', default_page_size: 100, max_page_size: 200 })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    expect(screen.getByText('Identities 1–1, ordered by id (not by access key). More on the next page.')).toBeTruthy()
    expect((screen.getByLabelText('Identity') as HTMLSelectElement).options[0].textContent).toBe('Select virtual identity (this page)')
  })

  it('states the backend range while the backend override is enabled and hides it while the override is disabled (009 T007, US2-4)', () => {
    const backendRange = 'Backends 1–1, in server order (the contract does not state the order).'
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    expect(screen.getByText(backendRange)).toBeTruthy()
    cleanup()
    capabilitiesQuery = state({ ...capabilities, backend_routing_enabled: false })
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    expect((screen.getByLabelText('Backend override') as HTMLSelectElement).disabled).toBe(true)
    expect(screen.queryByText(backendRange)).toBeNull()
  })

  describe('identity paging while the cross-page owner detail is loading', () => {
    const other: Schema['IdentityProjection'] = { ...identity, credential_id: 'other-id', s3_access_key: 'other-owner' }
    let details: Record<string, QueryState<Schema['IdentityProjection']>>
    beforeEach(() => {
      details = { 'identity-id': state<Schema['IdentityProjection']>(undefined, { isPending: true, isFetching: true }) }
      const base = vi.mocked(useQuery).getMockImplementation()!
      vi.mocked(useQuery).mockImplementation(options => {
        const key = (options as { queryKey: readonly unknown[] }).queryKey
        if ((options as { enabled?: boolean }).enabled === false) return state() as never
        if (key[1] === 'identities' && key[2] === 'page') {
          const afterId = (key[3] as { afterId: string | null }).afterId
          return state(afterId ? { items: [other], next_after_id: null, default_page_size: 100, max_page_size: 200 } : { items: [identity], next_after_id: 'identity-id', default_page_size: 100, max_page_size: 200 }) as never
        }
        if (key[1] === 'identities' && key[2] === 'detail') return (details[key[3] as string] ?? state()) as never
        return base(options as never) as never
      })
    })
    const selectedOption = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent
    function openAndPage(direction: 'Next' | 'Previous' = 'Next') {
      const view = renderPage()
      fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
      const select = screen.getByLabelText('Identity') as HTMLSelectElement
      fireEvent.change(select, { target: { value: 'identity-id' } })
      fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
      if (direction === 'Previous') {
        details['other-id'] = state<Schema['IdentityProjection']>(undefined, { isPending: true, isFetching: true })
        fireEvent.change(select, { target: { value: 'other-id' } })
        fireEvent.click(screen.getByRole('button', { name: 'Previous identity options page' }))
      }
      return { view, select }
    }

    it('keeps the selected option visible before the detail response arrives', () => {
      const { view, select } = openAndPage()
      expect(screen.getByText('Identity option page 2')).toBeTruthy()
      expect(select.value).toBe('identity-id')
      expect(selectedOption(select)).toBe('virtual-owner')
      details['identity-id'] = state(identity)
      view.rerender(<VirtualMappingsPage />)
      expect(select.value).toBe('identity-id')
      expect(selectedOption(select)).toBe('virtual-owner')
      expect(within(select).getAllByRole('option', { name: 'virtual-owner' })).toHaveLength(1)
    })

    it('does not let a superseded detail response replace a newer selection', () => {
      const { view, select } = openAndPage()
      fireEvent.change(select, { target: { value: 'other-id' } })
      details['identity-id'] = state(identity)
      view.rerender(<VirtualMappingsPage />)
      expect(select.value).toBe('other-id')
      expect(selectedOption(select)).toBe('other-owner')
    })

    it('keeps the selected option visible when paging back while detail loads', () => {
      const { select } = openAndPage('Previous')
      expect(screen.getByText('Identity option page 1')).toBeTruthy()
      expect(select.value).toBe('other-id')
      expect(selectedOption(select)).toBe('other-owner')
    })
  })

  it('keeps the form open when backend review fails', async () => {
    vi.mocked(api).mockRejectedValue(new Error('backend review unavailable'))
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    fireEvent.change(screen.getByLabelText('S3 bucket'), { target: { value: 'new-photos' } })
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'new-container' } })
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: 'identity-id' } })
    fireEvent.change(screen.getByLabelText('Backend override'), { target: { value: 'backend-id' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))

    expect((await screen.findByRole('alert')).textContent).toContain('backend review unavailable')
    expect(screen.getByRole('dialog', { name: 'Add bucket routing' })).toBeTruthy()
  })

  it('reviews an edit and sends only changed mapping fields', async () => {
    vi.mocked(api).mockResolvedValueOnce(mapping).mockResolvedValueOnce(mapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    expect(screen.getByLabelText('S3 bucket')).toHaveProperty('readOnly', true)
    expect(screen.getByLabelText('Identity')).toHaveProperty('disabled', true)
    expect(screen.getByText(/changing ownership requires a new mapping/i)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'updated-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(await screen.findByRole('dialog', { name: 'Confirm mapping change' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))

    await waitFor(() => expect(api).toHaveBeenNthCalledWith(2, 'updateVirtualMapping', {
      parameters: { path: { id: 'mapping-id' } },
      body: { expected_impact_token: 'impact-token', azure_container: 'updated-container' },
    }))
  })

  it('allows disable-only review when the effective backend is confirmed missing', async () => {
    const missingBackendMapping = { ...mapping, backend_id: 'missing-backend' }
    backendOptionsQuery = state({ items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 })
    backendQuery = state<Schema['StorageBackendOption']>(undefined, { isError: true, error: new ApiError(404, 'missing backend') })
    vi.mocked(api).mockResolvedValueOnce(missingBackendMapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.click(screen.getByLabelText('Enabled'))
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))

    expect(await screen.findByRole('dialog', { name: 'Confirm mapping change' })).toBeTruthy()
    expect(screen.queryByText('missing backend')).toBeNull()
  })

  it('requires authoritative reload after a stale mapping edit', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(mapping)
      .mockRejectedValueOnce(new ApiError(409, 'mapping changed'))
      .mockResolvedValueOnce(mapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'updated-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))

    expect(await screen.findByRole('dialog', { name: 'Mapping review expired' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('mapping changed')
    fireEvent.click(screen.getByRole('button', { name: 'Reload and review' }))
    await waitFor(() => expect(api).toHaveBeenNthCalledWith(3, 'getVirtualMapping', { parameters: { path: { id: 'mapping-id' } } }))
    expect(await screen.findByRole('dialog', { name: 'Edit mapping' })).toBeTruthy()
  })

  it('reports a stale delete and succeeds after reopening the authoritative record', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(mapping)
      .mockRejectedValueOnce(new ApiError(409, 'resource changed'))
      .mockResolvedValueOnce(mapping)
      .mockResolvedValueOnce(undefined)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Remove photos' }))
    await screen.findByRole('alertdialog', { name: 'Remove bucket routing' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove photos' }))
    expect((await screen.findByRole('alert')).textContent).toContain('resource changed')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove photos' }))
    await screen.findByRole('alertdialog', { name: 'Remove bucket routing' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove photos' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('deleteVirtualMapping', {
      parameters: { path: { id: 'mapping-id' } }, body: { expected_impact_token: 'impact-token' },
    }))
    expect(invalidateControl).toHaveBeenCalledOnce()
  })

  it('preselects an enabled virtual identity from a safe mapping handoff', async () => {
    const credentialId = '22222222-2222-4222-8222-222222222222'
    identityQuery = state<Schema['IdentityProjection']>(undefined, { isFetching: true })
    const view = renderPage(`/buckets?create=mapping&credential_id=${credentialId}`)
    expect(screen.queryByRole('dialog', { name: 'Add bucket routing' })).toBeNull()

    identityQuery = state({ ...identity, credential_id: credentialId })
    view.rerender(<VirtualMappingsPage />)

    const dialog = await screen.findByRole('dialog', { name: 'Add bucket routing' })
    expect(within(dialog).getByLabelText('Identity')).toHaveProperty('value', credentialId)
    expect(screen.getByRole('link', { name: 'Create virtual identity', hidden: true }).getAttribute('href')).toBe('/credentials?create=virtual&return=buckets')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    view.rerender(<VirtualMappingsPage />)
    expect(screen.queryByRole('dialog', { name: 'Add bucket routing' })).toBeNull()
  })

  it('opens a recoverable mapping form when a credential handoff is invalid', async () => {
    renderPage('/buckets?create=mapping&credential_id=not-a-uuid')

    const dialog = await screen.findByRole('dialog', { name: 'Add bucket routing' })
    expect(within(dialog).getByRole('alert').textContent).toContain('Select an enabled virtual identity')
    expect(within(dialog).getByLabelText('Identity')).toHaveProperty('value', '')
  })

  it.each([
    ['missing', []],
    ['disabled', [{ ...identity, credential_id: '22222222-2222-4222-8222-222222222222', enabled: false }]],
    ['non-virtual', [{ ...identity, credential_id: '22222222-2222-4222-8222-222222222222', access_mode: 'direct' as const }]],
  ])('keeps mapping creation usable for a %s handed-off identity', async (_case, availableIdentities) => {
    const credentialId = '22222222-2222-4222-8222-222222222222'
    identityQuery = state(availableIdentities[0])
    renderPage(`/buckets?create=mapping&credential_id=${credentialId}`)

    const dialog = await screen.findByRole('dialog', { name: 'Add bucket routing' })
    expect(within(dialog).getByRole('alert').textContent).toContain('Select an enabled virtual identity')
    expect(within(dialog).getByLabelText('Identity')).toHaveProperty('value', '')
    expect(within(dialog).getByRole('button', { name: 'Review changes' })).toBeTruthy()
  })

  it('retries mapping creation without recreating or deleting the identity', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('mapping create failed')).mockResolvedValueOnce(mapping)
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    fireEvent.change(screen.getByLabelText('S3 bucket'), { target: { value: 'new-photos' } })
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'new-container' } })
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: 'identity-id' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))

    expect((await screen.findByRole('alert')).textContent).toContain('mapping create failed')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invalidateControl).toHaveBeenCalledOnce())
    expect(api).toHaveBeenCalledTimes(2)
    for (const [operationId] of vi.mocked(api).mock.calls) expect(operationId).toBe('createVirtualMapping')
  })
})
function deferredCall<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('VirtualMappingsPage mutation lifecycle', () => {
  const second: Schema['VirtualMappingSummary'] = { ...summary, id: 'second-id', virtual_bucket_name: 'videos', azure_container: 'videos-container' }
  const secondMapping: Schema['AdminVirtualMapping'] = { ...mapping, ...second }

  function fillCreate() {
    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    fireEvent.change(screen.getByLabelText('S3 bucket'), { target: { value: 'new-photos' } })
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'new-container' } })
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: 'identity-id' } })
  }

  it('keeps only the latest opened mapping through A -> B -> A with late older responses', async () => {
    mappingsQuery = state({ items: [summary, second], next_after_id: null })
    const a1 = deferredCall<Schema['AdminVirtualMapping']>()
    const b = deferredCall<Schema['AdminVirtualMapping']>()
    const a2 = deferredCall<Schema['AdminVirtualMapping']>()
    vi.mocked(api).mockReturnValueOnce(a1.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(a2.promise)
    renderPage()

    const view = (name: string) => screen.getByRole('button', { name, hidden: true })
    fireEvent.click(view('View photos'))
    fireEvent.click(view('View videos'))
    fireEvent.click(view('View photos'))
    b.resolve(secondMapping)
    a1.resolve(mapping)
    await Promise.resolve()
    expect(screen.queryByText('second-id')).toBeNull()
    expect(screen.queryByText('mapping-id')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Loading mapping...')
    a2.resolve({ ...mapping, enabled: false })
    const dialog = await screen.findByRole('dialog', { name: 'Mapping details' })
    expect(within(dialog).getByText('mapping-id')).toBeTruthy()
    expect(within(dialog).getByText('Disabled')).toBeTruthy()
  })

  it('shows a rejected load and recovers by opening again', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('mapping unavailable')).mockResolvedValueOnce(mapping)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'View photos' }))
    expect((await screen.findByRole('alert')).textContent).toContain('mapping unavailable')
    expect(screen.getByText('Mapping unavailable')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View photos', hidden: true }))
    expect(await screen.findByText('mapping-id')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('disables inputs and ignores repeated confirmation while a save is pending, then dismisses on success', async () => {
    const save = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(mapping).mockReturnValueOnce(save.promise)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'updated-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    const confirm = await screen.findByRole('button', { name: 'Saving...' }).catch(() => screen.findByRole('button', { name: 'Confirm change' }))
    fireEvent.click(confirm)
    fireEvent.click(screen.getByRole('button', { name: 'Saving...' }))
    expect(vi.mocked(api).mock.calls.filter(([id]) => id === 'updateVirtualMapping')).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
    save.resolve(mapping)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(invalidateControl).toHaveBeenCalledOnce()
  })

  it('never applies a save that completes after the page unmounts (the cache is still refreshed)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const save = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(mapping).mockReturnValueOnce(save.promise)
    const view = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'updated-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    view.unmount()
    save.resolve(mapping)
    await Promise.resolve(); await Promise.resolve()
    expect(invalidateControl).toHaveBeenCalledOnce()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('persists the reviewed input even when the live draft would differ, and Back discards the review and error', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce(mapping)
    renderPage()
    fillCreate()
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    expect((await screen.findByRole('alert')).textContent).toContain('save failed')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('S3 bucket')).toHaveProperty('value', 'new-photos')
  })

  it('saves the value changed after Back, not the earlier review (input change)', async () => {
    vi.mocked(api).mockResolvedValueOnce(mapping).mockResolvedValueOnce(mapping)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'first-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    await screen.findByRole('button', { name: 'Confirm change' })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'second-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const updates = vi.mocked(api).mock.calls.filter(([id]) => id === 'updateVirtualMapping')
    expect(updates).toHaveLength(1)
    expect(JSON.stringify(updates[0][1]?.body)).toContain('second-container')
    expect(JSON.stringify(updates[0][1]?.body)).not.toContain('first-container')
  })

  it('shows a validation error without any request and keeps the form editable', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /add bucket routing/i }))
    fireEvent.change(screen.getByLabelText('S3 bucket'), { target: { value: 'X' } })
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'c' } })
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: 'identity-id' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(api).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: 'Review changes' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('offers only Cancel and Reload while stale, blocks them while reloading, and a failed reload shows the error without stale', async () => {
    const reload = deferredCall<unknown>()
    vi.mocked(api)
      .mockResolvedValueOnce(mapping)
      .mockRejectedValueOnce(new ApiError(409, 'mapping changed'))
      .mockReturnValueOnce(reload.promise)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Edit photos' }))
    await screen.findByDisplayValue('photos-container')
    fireEvent.change(screen.getByLabelText('Azure container'), { target: { value: 'updated-container' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByRole('dialog', { name: 'Mapping review expired' })
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Reload and review' }))
    expect(screen.queryByRole('dialog', { name: 'Mapping review expired' })).toBeNull()
    reload.reject(new Error('reload failed'))
    expect((await screen.findByRole('alert')).textContent).toContain('reload failed')
    expect(screen.queryByRole('dialog', { name: 'Mapping review expired' })).toBeNull()
  })

  it('returns to the first page after a successful save and not after a failed one', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce(mapping)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByText('Page 2')).toBeTruthy()
    fillCreate()
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByRole('alert')
    expect(screen.getByText('Page 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(screen.getByText('Page 1')).toBeTruthy())
  })

  it('does not advance to an empty or repeated cursor', () => {
    mappingsQuery = state({ items: [summary], next_after_id: null })
    renderPage()
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('retries a failed page through its query and keeps the cursor of that page', () => {
    const view = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    const refetch = vi.fn()
    mappingsQuery = state<Schema['VirtualMappingPage']>(undefined, { isError: true, error: new Error('page 2 failed'), refetch })
    view.rerender(<VirtualMappingsPage />)
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(refetch).toHaveBeenCalledOnce()
    expect(screen.getByText('Page 2')).toBeTruthy()
    const listKeys = vi.mocked(useQuery).mock.calls.map(([options]) => (options as { queryKey: readonly unknown[] }).queryKey).filter(key => key[1] === 'buckets')
    expect(JSON.stringify(listKeys.at(-1))).toContain('next-id')
  })

  it('refuses a cursor the server repeats for the displayed page and walks back to the first page', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByText('Page 2')).toBeTruthy()
    // The second page offers the same cursor again ('next-id'): advancing would loop.
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(screen.getByText('Page 1')).toBeTruthy()
  })
})
