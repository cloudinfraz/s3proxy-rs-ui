// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuery } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import BackendsPage from './BackendsPage'

vi.mock('@tanstack/react-query', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-query')>(),
  useQuery: vi.fn(),
  useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
}))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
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

const backend: Schema['StorageBackendProjection'] = {
  id: 'backend-id',
  name: 'archive',
  azure_account: 'archiveaccount',
  auth_mode: 'managed_identity',
  managed_identity_client_id: null,
  user_delegation_sas_enabled: true,
  has_secret_ref: false,
  region_label: 'east',
  enabled: true,
  credential_default_count: 2,
  virtual_bucket_count: 3,
  impact_token: 'impact-token',
}
const capabilities: Schema['ControlCapabilities'] = {
  plane: 'control',
  authz_mode: 'enforce',
  sts_enabled: true,
  iam_assume_role_enabled: true,
  assume_role_ready: true,
  iam_account_configured: true,
  backend_routing_enabled: true,
  usable_registry_auth_modes: ['managed_identity', 'account_key'],
  legacy_routing_available: true,
  public_sts_endpoint: null,
  public_s3_endpoint: null,
}

function state<T>(data?: T, overrides: Partial<QueryState<T>> = {}): QueryState<T> {
  return { data, isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(), ...overrides }
}

let backendsQuery: QueryState<Schema['StorageBackendProjection'][]>
let capabilitiesQuery: QueryState<Schema['ControlCapabilities']>

beforeEach(() => {
  vi.mocked(invokeOperation).mockReset()
  vi.mocked(invalidateControl).mockClear()
  backendsQuery = state([backend])
  capabilitiesQuery = state(capabilities)
  vi.mocked(useQuery).mockImplementation(options => {
    const key = (options as { queryKey: readonly unknown[] }).queryKey
    return (key[1] === 'backends' ? backendsQuery : capabilitiesQuery) as never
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

describe('BackendsPage', () => {
  it('renders loading, empty, and error query states', () => {
    backendsQuery = { data: undefined, isPending: true, isFetching: false, isError: false, error: null, refetch: vi.fn() }
    const view = render(<BackendsPage />)
    expect(screen.getByRole('status').textContent).toContain('Loading...')

    backendsQuery = state([])
    view.rerender(<BackendsPage />)
    expect(screen.getByRole('status').textContent).toContain('No records')

    backendsQuery = { data: undefined, isPending: false, isFetching: false, isError: true, error: new Error('backend list unavailable'), refetch: vi.fn() }
    view.rerender(<BackendsPage />)
    expect(screen.getByRole('alert').textContent).toContain('backend list unavailable')
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(backendsQuery.refetch).toHaveBeenCalledOnce()
  })

  it('renders backend rows and opens authoritative detail content', () => {
    render(<BackendsPage />)

    expect(screen.getByText('archiveaccount')).toBeTruthy()
    expect(screen.getByText('2 identities / 3 mappings')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View archive' }))
    const dialog = screen.getByRole('dialog', { name: 'Backend details' })
    expect(within(dialog).getByText('System / workload identity')).toBeTruthy()
  })

  it('creates a backend, invalidates queries, and closes the form', async () => {
    vi.mocked(invokeOperation).mockResolvedValue({} as never)
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: /register backend/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'new-backend' } })
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.change(screen.getByLabelText('Region label'), { target: { value: 'west' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))

    await waitFor(() => expect(invokeOperation).toHaveBeenCalledWith('createBackendForUi', {
      body: { name: 'new-backend', azure_account: 'newaccount', auth_mode: 'managed_identity', managed_identity_client_id: null, user_delegation_sas_enabled: true, secret_ref: null, region_label: 'west', enabled: true },
    }))
    expect(invalidateControl).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the create form open and reports API failures', async () => {
    vi.mocked(invokeOperation).mockRejectedValue(new ApiError(503, 'temporarily unavailable'))
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: /register backend/i }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'new-backend' } })
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Backend creation failed (HTTP 503): temporarily unavailable')
    expect(screen.getByRole('dialog', { name: 'Register backend' })).toBeTruthy()
  })

  it('requires impact confirmation before updating referenced routing metadata', async () => {
    vi.mocked(invokeOperation).mockResolvedValue({} as never)
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'replacement' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    expect(screen.getByRole('dialog', { name: 'Confirm routing impact' })).toBeTruthy()
    expect(invokeOperation).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invokeOperation).toHaveBeenCalledWith('updateBackendForUi', {
      parameters: { path: { name: 'archive' } },
      body: expect.objectContaining({ expected_impact_token: 'impact-token' }),
    }))
  })

  it('preserves the backend draft when returning from impact review', () => {
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'changedaccount' } })
    fireEvent.change(screen.getByLabelText('Region label'), { target: { value: 'changedregion' } })
    fireEvent.click(screen.getByLabelText('User Delegation SAS enabled'))
    fireEvent.click(screen.getByLabelText('Enabled'))
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByLabelText('Azure account')).toHaveProperty('value', 'changedaccount')
    expect(screen.getByLabelText('Region label')).toHaveProperty('value', 'changedregion')
    expect(screen.getByLabelText('User Delegation SAS enabled')).toHaveProperty('checked', false)
    expect(screen.getByLabelText('Enabled')).toHaveProperty('checked', false)
  })

  it('preserves authentication mode and secret reference when returning from review', () => {
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    fireEvent.change(screen.getByLabelText('Authentication'), { target: { value: 'account_key' } })
    fireEvent.change(screen.getByLabelText('Secret reference'), { target: { value: 'review-only-reference' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByLabelText('Authentication')).toHaveProperty('value', 'account_key')
    expect(screen.getByLabelText('Secret reference')).toHaveProperty('value', 'review-only-reference')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    fireEvent.change(screen.getByLabelText('Authentication'), { target: { value: 'account_key' } })
    expect(screen.getByLabelText('Secret reference')).toHaveProperty('value', '')
  })

  it('reports a failed delete and succeeds when the user retries', async () => {
    vi.mocked(invokeOperation).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(undefined)
    render(<BackendsPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Backend deletion failed')

    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    await waitFor(() => expect(invokeOperation).toHaveBeenCalledTimes(2))
    expect(invokeOperation).toHaveBeenLastCalledWith('deleteBackend', { parameters: { path: { name: 'archive' } } })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  async function openImpactReview() {
    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'replacement' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    expect(screen.getByRole('dialog', { name: 'Confirm routing impact' })).toBeTruthy()
  }

  it('keeps the impact review after a failed update and retries with the same reviewed token', async () => {
    vi.mocked(invokeOperation).mockRejectedValueOnce(new ApiError(503, 'unavailable')).mockResolvedValueOnce({} as never)
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Backend update failed (HTTP 503)')
    expect(screen.getByRole('dialog', { name: 'Confirm routing impact' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invokeOperation).toHaveBeenCalledTimes(2))
    expect(vi.mocked(invokeOperation).mock.calls[1]).toEqual(vi.mocked(invokeOperation).mock.calls[0])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('saves the input changed after Back, not the earlier review (input change)', async () => {
    vi.mocked(invokeOperation).mockResolvedValue({} as never)
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'secondaccount' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invokeOperation).toHaveBeenCalledOnce())
    expect(invokeOperation).toHaveBeenCalledWith('updateBackendForUi', {
      parameters: { path: { name: 'archive' } },
      body: expect.objectContaining({ azure_account: 'secondaccount' }),
    })
  })

  it('cancelling the impact review sends nothing and a reopened edit starts without the review (cancellation)', async () => {
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit archive' }))
    expect(screen.getByRole('dialog', { name: 'Edit backend' })).toBeTruthy()
    expect(screen.getByLabelText('Azure account')).toHaveProperty('value', 'archiveaccount')
    expect(invokeOperation).not.toHaveBeenCalled()
  })

  it('ignores a second confirmation while the update is pending', async () => {
    let finish!: (value: never) => void
    vi.mocked(invokeOperation).mockReturnValue(new Promise<never>(resolve => { finish = resolve }))
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Saving...' }))
    expect(invokeOperation).toHaveBeenCalledTimes(1)
    finish({} as never)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('requires reload after a 409 and then offers the current backend for a fresh review', async () => {
    const current = { ...backend, azure_account: 'currentaccount', impact_token: 'fresh-token' }
    vi.mocked(invokeOperation)
      .mockRejectedValueOnce(new ApiError(409, 'changed'))
      .mockResolvedValueOnce(current as never)
      .mockResolvedValueOnce({} as never)
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect(await screen.findByRole('dialog', { name: 'Backend changed' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Confirm routing impact' })).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('HTTP 409')

    fireEvent.click(screen.getByRole('button', { name: 'Reload backend' }))
    expect(await screen.findByRole('dialog', { name: 'Edit backend' })).toBeTruthy()
    expect(screen.getByLabelText('Azure account')).toHaveProperty('value', 'currentaccount')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(invokeOperation).toHaveBeenNthCalledWith(2, 'getBackendProjection', { parameters: { path: { name: 'archive' } } })

    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'another' } })
    fireEvent.click(screen.getByRole('button', { name: 'Review and save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invokeOperation).toHaveBeenLastCalledWith('updateBackendForUi', {
      parameters: { path: { name: 'archive' } },
      body: expect.objectContaining({ expected_impact_token: 'fresh-token' }),
    }))
  })

  it('stays on the stale dialog with the reload error when reload fails, and blocks other actions while loading', async () => {
    let fail!: (cause: unknown) => void
    vi.mocked(invokeOperation)
      .mockRejectedValueOnce(new ApiError(409, 'changed'))
      .mockReturnValueOnce(new Promise<never>((_, reject) => { fail = reject }))
    render(<BackendsPage />)
    await openImpactReview()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await screen.findByRole('dialog', { name: 'Backend changed' })
    fireEvent.click(screen.getByRole('button', { name: 'Reload backend' }))
    expect(screen.getByRole('button', { name: 'Loading...' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('alert').textContent).toContain('HTTP 409')
    fail(new ApiError(500, 'gone'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Backend reload failed (HTTP 500)'))
    expect(screen.getByRole('dialog', { name: 'Backend changed' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload backend' })).toHaveProperty('disabled', false)
  })

  it('does not apply a late completion after the page unmounted', async () => {
    let finish!: (value: never) => void
    vi.mocked(invokeOperation).mockReturnValue(new Promise<never>(resolve => { finish = resolve }))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { unmount } = render(<BackendsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    unmount()
    finish(undefined as never)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('switching from one backend action to another (A -> B -> A) discards the previous error', async () => {
    vi.mocked(invokeOperation).mockRejectedValueOnce(new Error('network'))
    render(<BackendsPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete archive' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
