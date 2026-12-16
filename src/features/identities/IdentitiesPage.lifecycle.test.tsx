// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import { invalidateControl } from '../../api/query-keys'
import IdentitiesPage from './IdentitiesPage'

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

// Bulk cleanup reads one deletion review per identity when the confirmation opens; the confirm button waits for it (US5).
const reviewAnswer = (credentialId: string) => ({ credential_id: credentialId, virtual_bucket_count: 0, policy_attachment_count: 0, scoped_bucket_policy_count: 0, blocking_role_count: 0, active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true, evaluated_at: '2026-12-14T10:00:00Z', impact_token: 'a'.repeat(64) })
const answerReviews = (reviewed: (operation: string) => Promise<unknown>) => vi.mocked(api).mockImplementation(async (operation, input) => operation === 'getAdminIdentityDeletionReview' ? reviewAnswer(input?.parameters?.path?.credential_id ?? '') : reviewed(operation))
async function clickConfirm(open: HTMLElement, name: string) {
  await waitFor(() => expect(within(open).getByRole('button', { name })).toHaveProperty('disabled', false))
  fireEvent.click(within(open).getByRole('button', { name }))
}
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
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); window.localStorage.clear(); window.sessionStorage.clear() })

// Page-level evidence for the one-time credential boundaries (D2 prerequisite in docs/mutation-lifecycles.md).
const secret = 'synthetic-page-level-secret'
const other = 'synthetic-second-secret'
const created = (accessKey: string, secretKey: string) => ({ credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: accessKey, s3_secret_key: secretKey, s3_endpoint: 'https://example.test', azure_account: 'newaccount', access_mode: 'direct' as const, use_managed_identity: true, default_backend_id: null })
const rotated = (secretKey: string) => ({ credential_id: identity.credential_id, s3_access_key: identity.s3_access_key, s3_secret_key: secretKey })

function deferred<Value>() {
  let resolve: (value: Value) => void = () => undefined
  let reject: (cause: unknown) => void = () => undefined
  const promise = new Promise<Value>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

function submitCreate() {
  fireEvent.click(screen.getByRole('button', { name: 'Create identity' }))
  fireEvent.change(screen.getByLabelText('Azure account'), { target: { value: 'newaccount' } })
  fireEvent.submit(within(screen.getByRole('dialog', { name: 'Create S3 identity' })).getByRole('button', { name: 'Create identity' }).closest('form')!)
}

function startRotation() {
  fireEvent.click(screen.getByRole('button', { name: 'Rotate ACCESS_ONE' }))
  fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Rotate secret' })).getByRole('button', { name: 'Rotate ACCESS_ONE' }))
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

function expectNoSecretAnywhere(...secrets: string[]) {
  for (const value of secrets) {
    expect(document.body.textContent).not.toContain(value)
    expect(window.location.href).not.toContain(value)
    expect(JSON.stringify([...Object.entries(window.localStorage), ...Object.entries(window.sessionStorage)])).not.toContain(value)
    expect(JSON.stringify([queryClientMocks.setQueryData.mock.calls, queryClientMocks.invalidateQueries.mock.calls])).not.toContain(value)
  }
}

describe('IdentitiesPage one-time credential lifetime', () => {
  it('keeps the secret out of the URL, storage, query cache, logs and errors while it is displayed', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error'), vi.spyOn(console, 'info'), vi.spyOn(console, 'debug')]
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    render(<IdentitiesPage />)
    startRotation()

    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()
    expect(routerMocks.setSearchParams).not.toHaveBeenCalled()
    expect(routerMocks.navigate).not.toHaveBeenCalled()
    expect(JSON.stringify(vi.mocked(invalidateControl).mock.calls)).not.toContain(secret)
    expect(JSON.stringify(logs.map(spy => spy.mock.calls))).not.toContain(secret)
    expect(window.location.href).not.toContain(secret)
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0)
    expect(queryClientMocks.setQueryData).not.toHaveBeenCalled()
  })

  it('removes a rotated secret synchronously on acknowledgement', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    render(<IdentitiesPage />)
    startRotation()
    fireEvent.click(await screen.findByRole('button', { name: 'I have stored this securely' }))

    expectNoSecretAnywhere(secret)
    expect(screen.queryByRole('button', { name: 'I have stored this securely' })).toBeNull()
  })

  it('clears a displayed secret when the user switches the view filter', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    render(<IdentitiesPage />)
    startRotation()
    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()

    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    expectNoSecretAnywhere(secret)
  })

  it('clears a displayed secret when another dialog is opened', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    render(<IdentitiesPage />)
    startRotation()
    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Edit ACCESS_ONE' }))
    expect(screen.getByRole('dialog', { name: 'Edit identity' })).toBeTruthy()
    expectNoSecretAnywhere(secret)
  })

  it('removes the displayed secret when the page unmounts (navigation away or session end)', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    const view = render(<IdentitiesPage />)
    startRotation()
    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()

    view.unmount()
    expect(view.container.textContent).toBe('')
    expectNoSecretAnywhere(secret)
  })

  it.each([
    ['unmount', (view: ReturnType<typeof render>) => { view.unmount() }],
    ['view filter change', () => { fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } }) }],
    ['opening another dialog', () => { fireEvent.click(screen.getByRole('button', { name: 'Edit ACCESS_ONE' })) }],
    ['page navigation', () => { fireEvent.click(screen.getByRole('button', { name: 'Next identity page' })) }],
  ])('drops a late rotation response after %s', async (_name, interrupt) => {
    const error = vi.spyOn(console, 'error')
    const pageData = { ...query({ data: { items: [identity], next_after_id: 'cursor-2', default_page_size: 100, max_page_size: 200 } }) }
    mockQueries(pageData)
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    const view = render(<IdentitiesPage />)
    startRotation()
    interrupt(view)

    late.resolve(rotated(secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(error).not.toHaveBeenCalled()
    expect(routerMocks.navigate).not.toHaveBeenCalled()
    expect(invalidateControl).not.toHaveBeenCalled()
  })

  it.each([
    ['unmount', (view: ReturnType<typeof render>) => { view.unmount() }],
    ['view filter change', () => { fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } }) }],
    ['cancel', () => { fireEvent.click(screen.getByRole('button', { name: 'Close dialog' })) }],
  ])('drops a late creation response after %s', async (_name, interrupt) => {
    mockQueries(query({ data: [] }))
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    const view = render(<IdentitiesPage />)
    submitCreate()
    interrupt(view)

    late.resolve(created('LATE_ACCESS', secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(invalidateControl).not.toHaveBeenCalled()
  })

  it('does not let a superseded creation response replace the newer attempt (A -> B -> A)', async () => {
    mockQueries(query({ data: [] }))
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<IdentitiesPage />)
    submitCreate()
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'all' } })
    submitCreate()

    second.resolve(created('SECOND_ACCESS', other))
    expect(await screen.findByText(new RegExp(other))).toBeTruthy()
    first.resolve(created('FIRST_ACCESS', secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.getByText(new RegExp(other))).toBeTruthy()
  })

  it('does not let a superseded rotation response replace the newer attempt (A -> B -> A)', async () => {
    mockQueries(query({ data: [identity] }))
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<IdentitiesPage />)
    startRotation()
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'all' } })
    startRotation()

    second.resolve(rotated(other))
    expect(await screen.findByText(new RegExp(other))).toBeTruthy()
    first.resolve(rotated(secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.getByText(new RegExp(other))).toBeTruthy()
  })

  it('does not let a superseded replacement response replace the newer attempt (A -> B -> A)', async () => {
    mockQueries(query({ data: [identity] }))
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<IdentitiesPage />)
    const submitReplacement = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Replace ACCESS_ONE' }))
      fireEvent.submit(within(screen.getByRole('dialog', { name: 'Create replacement' })).getByRole('button', { name: 'Create replacement' }).closest('form')!)
    }
    submitReplacement()
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'all' } })
    submitReplacement()
    expect(api.mock.calls.filter(([id]) => id === 'createCredential')).toHaveLength(2)

    second.resolve(created('SECOND_ACCESS', other))
    expect(await screen.findByText(new RegExp(other))).toBeTruthy()
    first.resolve(created('FIRST_ACCESS', secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.getByText(new RegExp(other))).toBeTruthy()
  })

  it('drops a late creation response after page navigation', async () => {
    mockQueries(query({ data: { items: [identity], next_after_id: 'cursor-2', default_page_size: 100, max_page_size: 200 } }))
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    render(<IdentitiesPage />)
    submitCreate()
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    expect(screen.getByText('Page 2')).toBeTruthy()

    late.resolve(created('LATE_ACCESS', secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Create S3 identity' })).toBeNull()
    expect(invalidateControl).not.toHaveBeenCalled()
  })

  it('does not reveal an earlier secret when the later request fails with the secret in the response', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce({ ...rotated(secret), credential_id: '33333333-3333-4333-8333-333333333333' })
    render(<IdentitiesPage />)
    startRotation()

    expect(await screen.findByText('Secret rotation failed')).toBeTruthy()
    expectNoSecretAnywhere(secret)
  })
})

describe('IdentitiesPage mutation lifecycle', () => {
  const openDelete = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Delete ACCESS_ONE' }))
    return screen.getByRole('alertdialog', { name: 'Delete identity' })
  }

  it('ignores a second submission while a request is pending', async () => {
    mockQueries(query({ data: [identity] }))
    const pending = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(pending.promise)
    render(<IdentitiesPage />)
    const dialog = openDelete()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    expect(api).toHaveBeenCalledTimes(1)
    pending.resolve(undefined)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('keeps the dialog open with a fixed error after a failed write and allows a retry', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockRejectedValueOnce(new ApiError(503, 'raw backend detail')).mockResolvedValueOnce(undefined)
    render(<IdentitiesPage />)
    const dialog = openDelete()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', 'Identity delete failed (HTTP 503)')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('words a failed delete as a delete failure on an HTTP 500 and sends only the delete', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockRejectedValueOnce(new ApiError(500, 'raw backend detail'))
    render(<IdentitiesPage />)
    const dialog = openDelete()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', 'Identity delete failed (HTTP 500)')
    expect(within(dialog).queryByText(/update/i)).toBeNull()
    expect(api.mock.calls.map(call => call[0])).toEqual(['deleteCredential'])
  })

  it('clears the previous error as soon as a retry begins', async () => {
    mockQueries(query({ data: [identity] }))
    const retry = deferred<unknown>()
    vi.mocked(api).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise)
    render(<IdentitiesPage />)
    const dialog = openDelete()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    expect(await within(dialog).findByRole('alert')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    expect(within(dialog).queryByRole('alert')).toBeNull()
    retry.resolve(undefined)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('still invalidates control data when a delete that reached the server completes after the dialog was left', async () => {
    mockQueries(query({ data: [identity] }))
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    render(<IdentitiesPage />)
    fireEvent.click(within(openDelete()).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    late.resolve(undefined)
    await flush()
    expect(invalidateControl).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('does not report a stale failure into a newer dialog (A -> B -> A)', async () => {
    mockQueries(query({ data: [identity] }))
    const first = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(first.promise)
    render(<IdentitiesPage />)
    fireEvent.click(within(openDelete()).getByRole('button', { name: 'Delete ACCESS_ONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit ACCESS_ONE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    const reopened = openDelete()
    first.reject(new Error('late failure'))
    await flush()
    expect(within(reopened).queryByRole('alert')).toBeNull()
    expect(within(reopened).getByRole('button', { name: 'Delete ACCESS_ONE' })).toHaveProperty('disabled', false)
  })

  it('does not apply batch cleanup results after unmount', async () => {
    const obsolete = { ...identity, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OBSOLETE', access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 }
    mockQueries(query({ data: [obsolete] }))
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    const error = vi.spyOn(console, 'error')
    const view = render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates on this page' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    await clickConfirm(screen.getByRole('alertdialog', { name: 'Delete obsolete identities' }), 'Delete 1 identities')
    view.unmount()
    late.resolve(undefined)
    await flush()
    expect(error).not.toHaveBeenCalled()
    expect(invalidateControl).not.toHaveBeenCalled()
  })

  it('discards a superseded batch cleanup result and re-enables the controls', async () => {
    const obsolete = { ...identity, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OBSOLETE', access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 }
    mockQueries(query({ data: [obsolete] }))
    const late = deferred<unknown>()
    answerReviews(() => late.promise)
    render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates on this page' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    await clickConfirm(screen.getByRole('alertdialog', { name: 'Delete obsolete identities' }), 'Delete 1 identities')
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    late.resolve(undefined)
    await flush()
    expect(screen.queryByText(/deleted,/)).toBeNull()
  })
})

describe('IdentitiesPage cursor history', () => {
  const pageOf = (items: unknown[], next: string | null) => query({ data: { items, next_after_id: next, default_page_size: 100, max_page_size: 200 } })

  it('returns to the first page when the view filter changes through the URL', () => {
    mockQueries(pageOf([identity], 'cursor-2'))
    const view = render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    expect(screen.getByText('Page 2')).toBeTruthy()

    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('mode=direct'), routerMocks.setSearchParams] as never)
    view.rerender(<IdentitiesPage />)
    expect(screen.getByText('Page 1')).toBeTruthy()
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), routerMocks.setSearchParams] as never)
    view.rerender(<IdentitiesPage />)
    expect(screen.getByText('Page 1')).toBeTruthy()
  })

  it('retries a failed page through its query and keeps the cursor of that page', () => {
    mockQueries(pageOf([identity], 'cursor-2'))
    const view = render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    const refetch = vi.fn()
    mockQueries(query({ isError: true, error: new Error('page 2 failed'), refetch }))
    view.rerender(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledOnce()
    expect(screen.getByText('Page 2')).toBeTruthy()
    const listKeys = vi.mocked(useQuery).mock.calls.map(([options]) => JSON.stringify((options as { queryKey?: readonly unknown[] }).queryKey)).filter(key => key.includes('"identities"') && key.includes('afterId'))
    expect(listKeys.at(-1)).toContain('cursor-2')
  })

  it('refuses a repeated server cursor instead of looping', () => {
    mockQueries(pageOf([identity], 'cursor-2'))
    render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    // The displayed second page offers the same cursor again: Next is disabled.
    expect(screen.getByRole('button', { name: 'Next identity page' })).toHaveProperty('disabled', true)
    expect(screen.getByText('Page 2')).toBeTruthy()
  })

  it('never requests pages the user did not navigate to', () => {
    mockQueries(pageOf([identity], 'cursor-2'))
    render(<IdentitiesPage />)
    const cursors = vi.mocked(useQuery).mock.calls.map(([options]) => (options as { queryKey?: readonly unknown[] }).queryKey?.at(-1)).filter(key => typeof key === 'object' && key !== null && 'afterId' in key)
    expect(cursors.every(key => (key as { afterId: string | null }).afterId === null)).toBe(true)
  })
})

// Router-driven navigation on the same route path (back/forward, deep link, external setSearchParams).
describe('IdentitiesPage semantic navigation boundary', () => {
  const navigateSearch = (view: ReturnType<typeof render>, search: string) => {
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(search), routerMocks.setSearchParams] as never)
    view.rerender(<IdentitiesPage />)
  }

  it('clears displayed material when the view filter changes through router state', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    const view = render(<IdentitiesPage />)
    startRotation()
    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()

    navigateSearch(view, 'mode=direct')
    expectNoSecretAnywhere(secret)
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(routerMocks.navigate).not.toHaveBeenCalled()
    expect(routerMocks.setSearchParams).not.toHaveBeenCalled()
  })

  it('clears displayed material when the readiness deep link changes', async () => {
    mockQueries(query({ data: [identity] }))
    vi.mocked(api).mockResolvedValueOnce(rotated(secret))
    const view = render(<IdentitiesPage />)
    startRotation()
    expect(await screen.findByText(new RegExp(secret))).toBeTruthy()

    navigateSearch(view, `finding=identity_no_enabled_mapping&credential_id=${identity.credential_id}`)
    expectNoSecretAnywhere(secret)
  })

  it('does not accept a late result issued before the navigation, but accepts a new attempt after it', async () => {
    mockQueries(query({ data: [identity] }))
    const before = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(before.promise).mockResolvedValueOnce(rotated(other))
    const view = render(<IdentitiesPage />)
    startRotation()
    navigateSearch(view, 'mode=direct')
    navigateSearch(view, '')

    before.resolve(rotated(secret))
    await flush()
    expectNoSecretAnywhere(secret)
    expect(screen.queryByText(/created credentials/)).toBeNull()
    expect(invalidateControl).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()

    startRotation()
    expect(await screen.findByText(new RegExp(other))).toBeTruthy()
    expectNoSecretAnywhere(secret)
  })

  it('does not apply a late failure from before the navigation to the new view', async () => {
    mockQueries(query({ data: [identity] }))
    const before = deferred<unknown>()
    vi.mocked(api).mockReturnValueOnce(before.promise)
    const view = render(<IdentitiesPage />)
    startRotation()
    navigateSearch(view, 'mode=direct')
    before.reject(new Error('late failure'))
    await flush()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('closes an open bulk-delete confirmation and sends nothing when the scope changes', async () => {
    const obsolete = { ...identity, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OBSOLETE', access_mode: 'virtual' as const, virtual_bucket_count: 0, policy_attachment_count: 0 }
    mockQueries(query({ data: [obsolete] }))
    const view = render(<IdentitiesPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates on this page' }))
    answerReviews(async () => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    const open = screen.getByRole('alertdialog', { name: 'Delete obsolete identities' })
    // Completed review, enabled non-zero confirm button: the scope change must still close the dialog and send nothing.
    await waitFor(() => expect(within(open).getByRole('button', { name: 'Delete 1 identities' })).toHaveProperty('disabled', false))
    const confirmButton = within(open).getByRole('button', { name: 'Delete 1 identities' })

    navigateSearch(view, 'mode=direct')
    expect(screen.queryByRole('alertdialog', { name: 'Delete obsolete identities' })).toBeNull()
    expect(screen.queryByText('Delete 0 identities')).toBeNull()
    fireEvent.click(confirmButton)
    await flush()
    expect(api.mock.calls.map(call => call[0])).not.toContain('deleteReviewedAdminIdentity')
    expect(screen.queryByText(/deleted,/)).toBeNull()
  })

  it('keeps the mapping flow dialog open across its own query normalization', async () => {
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams('create=virtual&return=buckets'), routerMocks.setSearchParams] as never)
    mockQueries(query({ data: [] }))
    const view = render(<IdentitiesPage />)
    await screen.findByRole('dialog', { name: 'Create S3 identity' })
    expect(routerMocks.setSearchParams).toHaveBeenCalledWith({}, { replace: true })

    navigateSearch(view, '')
    expect(screen.getByRole('dialog', { name: 'Create S3 identity' })).toBeTruthy()
    expect(screen.getByLabelText('Mode')).toHaveProperty('value', 'virtual')
  })
})
