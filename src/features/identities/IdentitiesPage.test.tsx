// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import { invalidateControl } from '../../api/query-keys'
import IdentitiesPage from './IdentitiesPage'

// The bulk confirmation's button stays disabled until every deletion review has settled (US5).
async function clickConfirm(open: HTMLElement, name: string) {
  await waitFor(() => expect(within(open).getByRole('button', { name })).toHaveProperty('disabled', false))
  fireEvent.click(within(open).getByRole('button', { name }))
}

const routerMocks = vi.hoisted(() => ({ navigate: vi.fn(), setSearchParams: vi.fn() }))
const queryClientMocks = vi.hoisted(() => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }))

vi.mock('@tanstack/react-query', async importOriginal => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQuery: vi.fn(), useQueryClient: () => queryClientMocks }))
vi.mock('react-router', () => ({ useNavigate: () => routerMocks.navigate, useSearchParams: vi.fn() }))
vi.mock('../../api/client', () => ({
  ApiError: class extends Error {
    readonly status: number
    readonly code: string | null
    readonly kind: string
    constructor(status = 500, message = 'API error', code: string | null = null, kind = 'response') {
      super(message)
      this.status = status
      this.code = code
      this.kind = kind
    }
  },
  isIndeterminateMutationError: (cause: unknown) => cause instanceof Error && 'kind' in cause && ['transport', 'timeout', 'invalid-response'].includes(String(cause.kind)),
}))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: OperationMockInput) => Promise<unknown>>
type OperationMockInput = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/EphemeralCredentials', () => ({ EphemeralCredentials: ({ material, dismiss, acknowledgeLabel = 'I have stored this securely', pending }: { material: { accessKey: string; secretKey: string }; dismiss: () => void; acknowledgeLabel?: string; pending?: boolean }) => <div><p>created credentials {material.accessKey} {material.secretKey}</p><button disabled={pending} onClick={dismiss}>{acknowledgeLabel}</button></div> }))
vi.mock('./DirectMappingDetails', () => ({ default: () => <p>direct mapping detail</p> }))
vi.mock('../../components/control', () => ({
  Page: ({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) => <main><h1>{title}</h1>{action}{children}</main>,
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry }: { error: Error; retry?: () => void }) => <div role="alert">{error.message}{retry && <button onClick={retry}>Retry</button>}</div>,
  Modal: ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) => <section role="dialog" aria-label={title}>{children}<button onClick={onClose}>Close dialog</button></section>,
  DestructiveDialog: ({ title, confirmLabel, children, onConfirm }: { title: string; confirmLabel: string; children: ReactNode; onConfirm: () => void }) => <section role="alertdialog" aria-label={title}>{children}<button onClick={onConfirm}>{confirmLabel}</button></section>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.length ? rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>) : 'No records'}</div>,
}))

const identity: Schema['IdentityProjection'] = {
  credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'ACCESS_ONE', azure_account: 'accountone',
  access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
  enabled: true, virtual_bucket_count: 2, policy_attachment_count: 1,
}
const query = (overrides: Record<string, unknown> = {}) => ({ data: undefined, isError: false, isPending: false, isFetching: false, error: null, refetch: vi.fn(), ...overrides })

function mockQueries(identities: ReturnType<typeof query>, backends = query({ data: [] }), capabilities = query()) {
  const identityData = Array.isArray(identities.data)
    ? { ...identities, data: { items: identities.data, next_after_id: null, default_page_size: 100, max_page_size: 200 } }
    : identities
  const backendData = Array.isArray(backends.data)
    ? { ...backends, data: { items: backends.data, next_after_id: null, default_page_size: 100, max_page_size: 200 } }
    : backends
  vi.mocked(useQuery).mockImplementation(options => {
    const key = (options as { queryKey?: readonly unknown[] }).queryKey ?? []
    if (key[1] === 'backends' && key[3] === 'page') return backendData as never
    if (key[1] === 'backends') return query() as never
    if (key.includes('capabilities')) return capabilities as never
    if (key[2] === 'detail') return query() as never
    return identityData as never
  })
}

beforeEach(() => {
  vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), routerMocks.setSearchParams] as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('IdentitiesPage', () => {
  it('renders loading and request errors with retry behavior', () => {
    mockQueries(query({ isPending: true }))
    const { unmount } = render(<IdentitiesPage />)
    expect(screen.getByRole('status').textContent).toBe('Loading...')
    unmount()
    const refetch = vi.fn()
    mockQueries(query({ isError: true, error: new Error('identity load failed'), refetch }))
    render(<IdentitiesPage />)
    expect(screen.getByRole('alert').textContent).toContain('identity load failed')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('renders data, opens details, and deletes the selected identity', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValue(undefined)
    render(<IdentitiesPage />)
    expect(screen.getByText('ACCESS_ONE')).toBeTruthy()
    expect(screen.getByText('2 routes / 1 policies')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View ACCESS_ONE' }))
    expect(screen.getByRole('dialog', { name: 'Identity details' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete ACCESS_ONE' }))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete identity' })).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('deleteCredential', { parameters: { path: { access_key: 'ACCESS_ONE' } } }))
  })

  it('moves through server-backed identity pages and resets the cursor when filtering', () => {
    const second = { ...identity, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'ACCESS_TWO' }
    vi.mocked(useQuery).mockImplementation(options => {
      const key = (options as { queryKey?: readonly unknown[] }).queryKey ?? []
      if (key[1] === 'backends' && key[3] === 'page') return query({ data: { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 } }) as never
      if (key[1] === 'backends') return query() as never
      if (key.includes('capabilities')) return query() as never
      const page = key.at(-1) as { afterId: string | null; accessMode: 'direct' | null }
      return query({ data: page.afterId
        ? { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 }
        : { items: [identity], next_after_id: identity.credential_id, default_page_size: 100, max_page_size: 200 } }) as never
    })
    render(<IdentitiesPage />)

    expect(screen.getByText('ACCESS_ONE')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Previous identity page' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    expect(screen.getByText('ACCESS_TWO')).toBeTruthy()
    expect(screen.getByText('Page 2')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    expect(routerMocks.setSearchParams).toHaveBeenCalledWith({ mode: 'direct' })
    expect(screen.getByText('Page 1')).toBeTruthy()
  })

  it('deletes selected obsolete virtual identities through the reviewed delete', async () => {
    const obsolete = { ...identity, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OBSOLETE', access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 }
    const active = { ...obsolete, credential_id: '33333333-3333-4333-8333-333333333333', s3_access_key: 'ACTIVE', virtual_bucket_count: 1 }
    mockQueries(query({ data: [obsolete, active] }))
    // Intentional change (US5): each identity's deletion review is read when the confirmation opens and its token is sent.
    const token = 'b'.repeat(64)
    vi.mocked(api).mockImplementation(async operationId => operationId === 'getAdminIdentityDeletionReview' ? { credential_id: obsolete.credential_id, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0, active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true, evaluated_at: '2026-12-14T10:00:00Z', impact_token: token } : undefined)
    render(<IdentitiesPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates on this page' }))
    expect(screen.getByRole('checkbox', { name: 'Select OBSOLETE for cleanup' })).toHaveProperty('checked', true)
    expect(screen.queryByRole('checkbox', { name: 'Select ACTIVE for cleanup' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete obsolete identities' })
    await clickConfirm(dialog, 'Delete 1 identities')
    expect(dialog.textContent).toContain('0 mappings, 0 policy attachments, 0 scoped bucket policies, 0 active STS sessions, 0 blocking IAM roles')

    await waitFor(() => expect(api).toHaveBeenCalledWith('deleteReviewedAdminIdentity', { parameters: { path: { credential_id: obsolete.credential_id } }, body: { expected_impact_token: token } }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', '1 deleted, 0 failed, 0 need verification.')
  })

  it('creates an identity and reports asynchronous creation failure', async () => {
    mockQueries(query({ data: [] }))
    vi.mocked(api).mockResolvedValueOnce({ credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'NEW_ACCESS', s3_secret_key: 'secret', s3_endpoint: 'https://example.test', azure_account: 'newaccount', access_mode: 'direct', use_managed_identity: true, default_backend_id: null })
    const { unmount } = render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Create identity' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.submit(within(screen.getByRole('dialog', { name: 'Create S3 identity' })).getByRole('button', { name: 'Create identity' }).closest('form')!)
    expect(await screen.findByText(/created credentials\s+NEW_ACCESS/)).toBeTruthy()
    unmount()

    mockQueries(query({ data: [] }))
    vi.mocked(api).mockRejectedValueOnce(new Error('offline'))
    render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Create identity' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.submit(within(screen.getByRole('dialog', { name: 'Create S3 identity' })).getByRole('button', { name: 'Create identity' }).closest('form')!)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Identity creation failed')
  })

  it('blocks duplicate identity creation when the transport outcome is indeterminate', async () => {
    mockQueries(query({ data: [] }))
    vi.mocked(api).mockRejectedValueOnce(new ApiError(408, 'timed out', null, 'timeout'))
    render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Create identity' }))
    fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    const dialog = screen.getByRole('dialog', { name: 'Create S3 identity' })
    const submit = within(dialog).getByRole('button', { name: 'Create identity' })
    fireEvent.submit(submit.closest('form')!)

    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('may have completed'))
    expect(submit).toHaveProperty('disabled', true)
    expect(invalidateControl).toHaveBeenCalledOnce()
    expect(api).toHaveBeenCalledTimes(1)
  })

  it('recovers an indeterminate rotation by explicitly rotating the same identity again', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError(408, 'timed out', null, 'timeout'))
      .mockResolvedValueOnce({ credential_id: identity.credential_id, s3_access_key: identity.s3_access_key, s3_secret_key: 'replacement-secret' })
    render(<IdentitiesPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Rotate ACCESS_ONE' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Rotate secret' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate ACCESS_ONE' }))

    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('may have completed'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate again ACCESS_ONE' }))
    expect(await screen.findByText(/created credentials ACCESS_ONE replacement-secret/)).toBeTruthy()
    expect(api).toHaveBeenCalledTimes(2)
    expect(api).toHaveBeenNthCalledWith(1, 'rotateCredentialSecret', { parameters: { path: { credential_id: identity.credential_id } } })
    expect(api).toHaveBeenNthCalledWith(2, 'rotateCredentialSecret', { parameters: { path: { credential_id: identity.credential_id } } })
  })

  it('rejects rotated credentials for a different identity', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce({ credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: identity.s3_access_key, s3_secret_key: 'wrong-target-secret' })
    render(<IdentitiesPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Rotate ACCESS_ONE' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Rotate secret' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rotate ACCESS_ONE' }))

    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', 'Secret rotation failed')
    expect(screen.queryByText(/wrong-target-secret/)).toBeNull()
  })

  it('creates a server-generated virtual identity and continues to mapping creation after acknowledgement', async () => {
    const credentialId = '22222222-2222-4222-8222-222222222222'
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('create=virtual&return=buckets'), routerMocks.setSearchParams] as never)
    mockQueries(query({ data: [] }))
    vi.mocked(api).mockResolvedValueOnce({ credential_id: credentialId, s3_access_key: 'GENERATED_ACCESS', s3_secret_key: 'generated-secret', s3_endpoint: 'https://example.test', azure_account: 'newaccount', access_mode: 'virtual', use_managed_identity: true, default_backend_id: null })
    render(<IdentitiesPage />)

    const dialog = await screen.findByRole('dialog', { name: 'Create S3 identity' })
    expect(within(dialog).getByLabelText('Mode')).toHaveProperty('value', 'virtual')
    fireEvent.change(within(dialog).getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Create identity' }).closest('form')!)

    await waitFor(() => expect(api).toHaveBeenCalledWith('createCredential', {
      body: { s3_access_key: '', s3_secret_key: '', azure_account: 'newaccount', use_managed_identity: true, access_mode: 'virtual', versioning_enabled: false, default_backend_id: null },
    }))
    expect(await screen.findByText(/generated-secret/)).toBeTruthy()
    routerMocks.navigate.mockImplementationOnce(() => {
      expect(screen.queryByText(/generated-secret/)).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: 'I stored these securely; continue' }))
    expect(screen.queryByText(/generated-secret/)).toBeNull()
    expect(queryClientMocks.setQueryData).not.toHaveBeenCalled()
    expect(routerMocks.navigate).toHaveBeenCalledWith(`/buckets?create=mapping&credential_id=${credentialId}`)
  })

  it.each([
    ['blank access key', { s3_access_key: '   ' }],
    ['blank secret key', { s3_secret_key: '   ' }],
    ['invalid credential UUID', { credential_id: 'not-a-uuid' }],
    ['non-virtual access mode', { access_mode: 'direct' }],
  ])('rejects a virtual credential response with %s', async (_case, override) => {
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('create=virtual&return=buckets'), routerMocks.setSearchParams] as never)
    mockQueries(query({ data: [] }))
    vi.mocked(api).mockResolvedValueOnce({
      credential_id: '22222222-2222-4222-8222-222222222222',
      s3_access_key: 'GENERATED_ACCESS',
      s3_secret_key: 'generated-secret',
      s3_endpoint: 'https://example.test',
      azure_account: 'newaccount',
      access_mode: 'virtual',
      use_managed_identity: true,
      default_backend_id: null,
      ...override,
    })
    render(<IdentitiesPage />)

    const dialog = await screen.findByRole('dialog', { name: 'Create S3 identity' })
    fireEvent.change(within(dialog).getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Create identity' }).closest('form')!)

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Identity creation failed')
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(routerMocks.navigate).not.toHaveBeenCalled()
  })

  it('clears the mapping continuation when virtual identity creation is cancelled', async () => {
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('create=virtual&return=buckets'), routerMocks.setSearchParams] as never)
    mockQueries(query({ data: [] }))
    render(<IdentitiesPage />)

    await screen.findByRole('dialog', { name: 'Create S3 identity' })
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create identity' }))
    expect(screen.getByLabelText('Mode')).toHaveProperty('value', 'direct')
  })

  it('blocks mapping continuation until identity invalidation settles', async () => {
    const credentialId = '22222222-2222-4222-8222-222222222222'
    let releaseRefresh: () => void = () => undefined
    vi.mocked(invalidateControl).mockReturnValue(new Promise<void>(resolve => { releaseRefresh = resolve }))
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('create=virtual&return=buckets'), routerMocks.setSearchParams] as never)
    mockQueries(query({ data: [] }))
    vi.mocked(api).mockResolvedValueOnce({ credential_id: credentialId, s3_access_key: 'GENERATED_ACCESS', s3_secret_key: 'generated-secret', s3_endpoint: 'https://example.test', azure_account: 'newaccount', access_mode: 'virtual', use_managed_identity: true, default_backend_id: null })
    render(<IdentitiesPage />)

    const dialog = await screen.findByRole('dialog', { name: 'Create S3 identity' })
    fireEvent.change(within(dialog).getByLabelText('Azure account'), { target: { value: 'newaccount' } })
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Create identity' }).closest('form')!)

    const acknowledge = await screen.findByRole('button', { name: 'I stored these securely; continue' })
    expect(acknowledge).toHaveProperty('disabled', true)
    expect(routerMocks.navigate).not.toHaveBeenCalled()
    releaseRefresh()
    await waitFor(() => expect(acknowledge).toHaveProperty('disabled', false))
    fireEvent.click(acknowledge)
    expect(routerMocks.navigate).toHaveBeenCalledWith(`/buckets?create=mapping&credential_id=${credentialId}`)
  })
})
describe('IdentitiesPage single identity delete', () => {
  function openDelete() {
    fireEvent.click(screen.getByRole('button', { name: 'Delete ACCESS_ONE' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete identity' })
    return { dialog, confirm: () => fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' })) }
  }
  const deleteCalls = () => api.mock.calls.filter(([operationId]) => operationId === 'deleteCredential')

  it('closes the dialog and refreshes the list after a successful 204 delete', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValue(undefined)
    render(<IdentitiesPage />)
    const { confirm } = openDelete()
    confirm()
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Delete identity' })).toBeNull())
    expect(deleteCalls()).toHaveLength(1)
    expect(invalidateControl).toHaveBeenCalledOnce()
  })

  it('keeps the dialog open with the generic status message when the delete fails with another status', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockRejectedValue(new ApiError(503, 'upstream said: role admins uses AKIASECRET'))
    render(<IdentitiesPage />)
    const { dialog, confirm } = openDelete()
    confirm()
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Identity delete failed (HTTP 503)')
    expect(screen.getByRole('alertdialog', { name: 'Delete identity' })).toBeTruthy()
    expect(deleteCalls()).toHaveLength(1)
    expect(invalidateControl).not.toHaveBeenCalled()
  })

  it('keeps the generic message for the declared 404 (no dedicated behavior exists)', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockRejectedValue(new ApiError(404, 'not found'))
    render(<IdentitiesPage />)
    const { dialog, confirm } = openDelete()
    confirm()
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Identity delete failed (HTTP 404)')
  })
})

describe('IdentitiesPage single identity delete: backend 409 (identity still referenced)', () => {
  it('shows the fixed in-use message without echoing the response, and does not retry or mutate anything else', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockRejectedValue(new ApiError(409, 'identity ACCESS_ONE is used by role payments-admin (AKIASECRET)', 'identity_in_use'))
    render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete ACCESS_ONE' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete identity' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toBe('This identity is still in use and cannot be deleted.')
    expect(dialog.textContent).not.toMatch(/payments-admin|AKIASECRET|identity_in_use|HTTP 409/)
    expect(screen.getByRole('alertdialog', { name: 'Delete identity' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /retry|refresh|review/i })).toBeNull()
    expect(api.mock.calls.map(([operationId]) => operationId)).toEqual(['deleteCredential'])
    expect(invalidateControl).not.toHaveBeenCalled()
  })
})
