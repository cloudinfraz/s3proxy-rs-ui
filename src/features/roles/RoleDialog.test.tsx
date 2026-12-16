// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { Schema } from '../../api/control'
import RoleDialog from './RoleDialog'

vi.mock('@tanstack/react-query', async importOriginal => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQuery: vi.fn(), useQueryClient: () => ({ invalidateQueries: vi.fn() }) }))
vi.mock('../../api/client', () => ({ ApiError: class extends Error { status = 409 } }))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: OperationMockInput) => Promise<unknown>>
type OperationMockInput = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn(), controlKeys: { list: (value: string) => ['control', value], identityPage: (afterId: string | null) => ['control', 'identities', 'page', afterId], detail: (resource: string, id: string) => ['control', resource, 'detail', id] } }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, confirmLabel, children, onConfirm }: { title: string; confirmLabel: string; children: ReactNode; onConfirm: () => void }) => <section role="alertdialog" aria-label={title}>{children}<button onClick={onConfirm}>{confirmLabel}</button></section>,
}))

const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }
const credentialId = '11111111-1111-4111-8111-111111111111'
const identity = { credential_id: credentialId, s3_access_key: 'OWNER_KEY', enabled: true }
const role: Schema['AdminIamRole'] = { id: 'role-id', role_id: 'stable-role', account_id: '123456789012', role_path: '/', role_name: 'Reader', role_arn: 'arn:aws:iam::123456789012:role/Reader', resource_credential_id: credentialId, max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 1, trust_revision: 1, attachment_revision: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
const detail: Schema['AdminIamRoleDetail'] = { role, trust: { statements: [] }, policies: [], retained_sessions: { count: 0, truncated: false, deletion_eligible: false }, impact_token: 'impact', limits }
const policy: Schema['AdminIamRolePolicy'] = { id: 'policy-id', name: 'ReadOnly', revision: 2 }
const identityPage = { items: [identity], next_after_id: null }
const identityQuery = { data: identityPage, isError: false, isFetching: false, refetch: vi.fn().mockResolvedValue({ data: identityPage, isError: false }) }
const identityDetailQuery = { data: identity, isError: false, isFetching: false, refetch: vi.fn().mockResolvedValue({ data: identity, isError: false }) }
const policyQuery = { data: { items: [], next_after_id: null }, isError: false, isFetching: false, refetch: vi.fn() }
beforeEachMock()
function beforeEachMock() {
  identityQuery.refetch.mockResolvedValue({ data: identityPage, isError: false })
  identityDetailQuery.refetch.mockResolvedValue({ data: identity, isError: false })
  policyQuery.refetch.mockResolvedValue(undefined)
  vi.mocked(useQuery).mockImplementation(options => {
    const key = (options as { queryKey?: unknown[] }).queryKey ?? []
    if (key.includes('detail')) return identityDetailQuery as never
    return ((options as { enabled?: boolean }).enabled === false ? policyQuery : identityQuery) as never
  })
}
afterEach(() => { cleanup(); vi.resetAllMocks(); beforeEachMock() })

describe('RoleDialog', () => {
  it('validates required create fields before calling the API', () => {
    render(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(screen.getByRole('alert').textContent).toContain('Role name must contain')
    expect(api).not.toHaveBeenCalled()
  })

  it('reviews and creates a role from controlled form state', async () => {
    const close = vi.fn()
    const changed = vi.fn()
    vi.mocked(api).mockResolvedValue(detail)
    render(<RoleDialog operation="create" limits={limits} close={close} changed={changed} />)
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Reader' } })
    fireEvent.change(screen.getByLabelText('Resource owner'), { target: { value: credentialId } })
    const principal = screen.getByLabelText('Statement 1 principals').querySelector('option') as HTMLOptionElement
    principal.selected = true
    fireEvent.change(screen.getByLabelText('Statement 1 principals'))
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByRole('dialog', { name: 'Confirm: Create IAM role' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('createAdminRole', expect.objectContaining({ body: expect.objectContaining({ role_name: 'Reader' }) })))
    expect(changed).toHaveBeenCalledWith(detail)
    expect(close).toHaveBeenCalledOnce()
  })

  it('reviews a duration change and keeps the dialog open after mutation failure', async () => {
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new Error('update rejected'))
    render(<RoleDialog operation="settings" initial={detail} limits={limits} close={vi.fn()} changed={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Maximum duration (seconds)'), { target: { value: '7200' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByText('3600 to 7200 seconds')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('update rejected'))
    expect(screen.getByRole('dialog', { name: 'Change duration' })).toBeTruthy()
  })

  it('refreshes locally owned role details after a mutation conflict', async () => {
    const latest = { ...detail, role: { ...role, max_session_duration_seconds: 7200, lifecycle_revision: 2 } }
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new ApiError(409, 'The resource changed.')).mockResolvedValueOnce(latest)
    const changed = vi.fn()
    render(<RoleDialog operation="settings" initial={detail} limits={limits} close={vi.fn()} changed={changed} />)
    fireEvent.change(screen.getByLabelText('Maximum duration (seconds)'), { target: { value: '7200' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByText('3600 to 7200 seconds')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))

    await waitFor(() => expect(changed).toHaveBeenCalledWith(latest))
    expect(api).toHaveBeenLastCalledWith('getAdminRole', { parameters: { path: { role_id: 'role-id' } } })
  })

  it('rejects create review when the selected owner becomes unavailable', async () => {
    identityQuery.refetch.mockResolvedValueOnce({ data: { items: [{ ...identity, enabled: false }], next_after_id: null }, isError: false })
    render(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Reader' } })
    fireEvent.change(screen.getByLabelText('Resource owner'), { target: { value: credentialId } })
    const principal = screen.getByLabelText('Statement 1 principals').querySelector('option') as HTMLOptionElement
    principal.selected = true
    fireEvent.change(screen.getByLabelText('Statement 1 principals'))

    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('owner is unavailable'))
    expect(api).not.toHaveBeenCalled()
  })

  it('pages policy options and persists a reviewed attachment', async () => {
    const firstPage = { items: [policy], next_after_id: 'next policy' }
    const attachQuery = { data: firstPage, isError: false, isFetching: false, refetch: vi.fn().mockResolvedValue({ data: firstPage, isError: false }) }
    vi.mocked(useQuery).mockImplementation(options => {
      const key = (options as { queryKey?: unknown[] }).queryKey ?? []
      if (key.includes('role-options')) return attachQuery as never
      if (key.includes('detail')) return identityDetailQuery as never
      return identityQuery as never
    })
    vi.mocked(api).mockResolvedValueOnce(detail).mockResolvedValueOnce({ detail: { ...detail, policies: [policy] }, retired_sessions: null })
    const close = vi.fn()
    const changed = vi.fn()
    render(<RoleDialog operation="attach" initial={detail} limits={limits} close={close} changed={changed} />)

    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    expect(screen.getByText('Policy option page 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Previous policy options page' }))
    fireEvent.change(screen.getByLabelText('Policy'), { target: { value: policy.id } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByText('ReadOnly')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))

    await waitFor(() => expect(api).toHaveBeenLastCalledWith('attachReviewedRolePolicy', expect.objectContaining({ parameters: { path: { role_id: 'role-id' } } })))
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ policies: [policy] }))
    expect(close).toHaveBeenCalledOnce()
  })

  it('shows a retirement outcome and allows reviewing another batch', async () => {
    const disabled = { ...detail, role: { ...role, enabled: false }, retained_sessions: { count: 3, truncated: false, deletion_eligible: false } }
    const remaining = { ...disabled, retained_sessions: { count: 1, truncated: false, deletion_eligible: false } }
    vi.mocked(api).mockResolvedValueOnce(disabled).mockResolvedValueOnce({ detail: remaining, retired_sessions: 2 })
    const changed = vi.fn()
    render(<RoleDialog operation="retire" initial={disabled} limits={limits} close={vi.fn()} changed={changed} />)

    fireEvent.change(screen.getByLabelText('Maximum rows this batch'), { target: { value: '2' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByRole('alertdialog', { name: 'Retire sessions' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retire this batch' }))

    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('Retired 2 session rows. Remaining: 1'))
    expect(changed).toHaveBeenCalledWith(remaining)
    fireEvent.click(screen.getByRole('button', { name: 'Review next batch' }))
    expect(screen.getByRole('button', { name: 'Review change' })).toBeTruthy()
  })
})

describe('RoleDialog cross-page resource owner selection', () => {
  const other = { credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OTHER_KEY', enabled: true }
  let details: Record<string, unknown>
  const pending = { data: undefined, isError: false, isPending: true, isFetching: true, refetch: vi.fn() }
  const ready = (data: unknown) => ({ data, isError: false, isPending: false, isFetching: false, refetch: vi.fn() })
  function mockPaged() {
    details = { [credentialId]: pending }
    vi.mocked(useQuery).mockImplementation(options => {
      const key = (options as { queryKey?: readonly unknown[] }).queryKey ?? []
      if ((options as { enabled?: boolean }).enabled === false) return ready(undefined) as never
      if (key.includes('page')) return ready(key[3] ? { items: [other], next_after_id: null } : { items: [identity], next_after_id: other.credential_id }) as never
      if (key.includes('detail')) return (details[key.at(-1) as string] ?? ready(undefined)) as never
      return ready({ items: [], next_after_id: null }) as never
    })
  }
  const label = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent

  it('keeps the selected owner value and label while the cross-page detail is pending', () => {
    mockPaged()
    const view = render(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    const select = screen.getByLabelText('Resource owner') as HTMLSelectElement
    fireEvent.change(select, { target: { value: credentialId } })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    expect(select.value).toBe(credentialId)
    expect(label(select)).toBe('OWNER_KEY')
    details[credentialId] = ready(identity)
    view.rerender(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    expect(select.value).toBe(credentialId)
    expect(label(select)).toBe('OWNER_KEY')
  })

  it('does not let a superseded detail response replace a newer selection', () => {
    mockPaged()
    const view = render(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    const select = screen.getByLabelText('Resource owner') as HTMLSelectElement
    fireEvent.change(select, { target: { value: credentialId } })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    fireEvent.change(select, { target: { value: other.credential_id } })
    details[credentialId] = ready(identity)
    view.rerender(<RoleDialog operation="create" limits={limits} close={vi.fn()} changed={vi.fn()} />)
    expect(select.value).toBe(other.credential_id)
    expect(label(select)).toBe('OTHER_KEY')
  })
})

function deferredCall<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('RoleDialog mutation lifecycle', () => {
  async function reviewDuration(changed = vi.fn(), close = vi.fn()) {
    render(<RoleDialog operation="settings" initial={detail} limits={limits} close={close} changed={changed} />)
    fireEvent.change(screen.getByLabelText('Maximum duration (seconds)'), { target: { value: '7200' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    await screen.findByText('3600 to 7200 seconds')
    return { changed, close }
  }

  it('sends one request while a save is pending, locks the dialog, then closes once on success', async () => {
    const save = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(detail).mockReturnValueOnce(save.promise)
    const { changed, close } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Applying...' }))
    expect(api.mock.calls.filter(([id]) => id === 'updateReviewedRoleSettings')).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
    save.resolve({ detail, retired_sessions: null })
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(changed).toHaveBeenCalledOnce()
  })

  it('Back discards the review without a request, and an input changed afterwards is reviewed and saved', async () => {
    vi.mocked(api).mockResolvedValueOnce(detail).mockResolvedValueOnce(detail).mockResolvedValueOnce({ detail, retired_sessions: null })
    const { close } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByText('3600 to 7200 seconds')).toBeNull()
    expect(api.mock.calls.filter(([id]) => id === 'updateReviewedRoleSettings')).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('Maximum duration (seconds)'), { target: { value: '10800' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    await screen.findByText('3600 to 10800 seconds')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(JSON.stringify(api.mock.calls.find(([id]) => id === 'updateReviewedRoleSettings')?.[1]?.body)).toContain('10800')
  })

  it('does not let a late save from a closed dialog reach a reopened one (A -> B -> A across unmount)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const save = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(detail).mockReturnValueOnce(save.promise)
    const first = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect(api.mock.calls.filter(([id]) => id === 'updateReviewedRoleSettings')).toHaveLength(1)
    cleanup()
    // B: another action on the same role, then back to A.
    const other = { close: vi.fn(), changed: vi.fn() }
    render(<RoleDialog operation="enabled" initial={detail} limits={limits} close={other.close} changed={other.changed} />)
    cleanup()
    const again = { close: vi.fn(), changed: vi.fn() }
    render(<RoleDialog operation="settings" initial={detail} limits={limits} close={again.close} changed={again.changed} />)

    save.resolve({ detail, retired_sessions: null })
    await Promise.resolve(); await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
    for (const callback of [first.close, first.changed, other.close, other.changed, again.close, again.changed]) expect(callback).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Review change' })).toHaveProperty('disabled', false)
    expect(screen.getByLabelText('Maximum duration (seconds)')).toHaveProperty('value', '3600')
    expect(screen.queryByText('3600 to 7200 seconds')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('requires a new review after a failed save and does not resend the old review', async () => {
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new Error('update rejected')).mockResolvedValueOnce(detail)
    await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await screen.findByText('update rejected')
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull()
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByText('3600 to 7200 seconds')).toBeTruthy()
    expect(screen.queryByText('update rejected')).toBeNull()
  })

  it('does not report a late save success or conflict recovery after unmount', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const save = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(detail).mockReturnValueOnce(save.promise)
    const { changed, close } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    cleanup()
    save.resolve({ detail, retired_sessions: null })
    await Promise.resolve(); await Promise.resolve()
    expect(changed).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('stays pending through conflict recovery and drops the refreshed detail after unmount', async () => {
    const latestRead = deferredCall<unknown>()
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new ApiError(409, 'changed')).mockReturnValueOnce(latestRead.promise)
    const { changed } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('getAdminRole', { parameters: { path: { role_id: 'role-id' } } }))
    // Documented difference (docs/mutation-lifecycles.md section 9): the review stays visible, locked, until recovery settles.
    expect((screen.getByRole('button', { name: 'Applying...' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    latestRead.resolve(detail)
    await Promise.resolve(); await Promise.resolve()
    expect(changed).not.toHaveBeenCalled()
  })

  it('does not re-read the role after a conflict when the dialog was closed during cache invalidation', async () => {
    const invalidate = deferredCall<void>()
    vi.mocked(invalidateControl).mockReturnValueOnce(invalidate.promise)
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new ApiError(409, 'changed'))
    const { changed } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(invalidateControl).toHaveBeenCalled())
    cleanup()
    invalidate.resolve()
    await Promise.resolve(); await Promise.resolve()
    expect(api.mock.calls.filter(([id]) => id === 'getAdminRole')).toHaveLength(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it('reports when the role changed but the refresh failed', async () => {
    vi.mocked(api).mockResolvedValueOnce(detail).mockRejectedValueOnce(new ApiError(409, 'changed')).mockRejectedValueOnce(new Error('offline'))
    const { changed } = await reviewDuration()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The role changed, but current details could not be refreshed.')
    expect(changed).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull()
  })

  it('fails the retirement when the outcome is missing and drops the review', async () => {
    const disabled = { ...detail, role: { ...role, enabled: false }, retained_sessions: { count: 3, truncated: false, deletion_eligible: false } }
    vi.mocked(api).mockResolvedValueOnce(disabled).mockResolvedValueOnce({ detail: disabled, retired_sessions: null })
    render(<RoleDialog operation="retire" initial={disabled} limits={limits} close={vi.fn()} changed={vi.fn()} />)
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Retire this batch' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Retirement outcome unavailable')
    expect(screen.queryByRole('button', { name: 'Retire this batch' })).toBeNull()
  })

  it('discards a late review after unmount and ignores a repeated submit while preparing', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const read = deferredCall<unknown>()
    vi.mocked(api).mockReturnValueOnce(read.promise)
    render(<RoleDialog operation="settings" initial={detail} limits={limits} close={vi.fn()} changed={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Maximum duration (seconds)'), { target: { value: '7200' } })
    const form = screen.getByRole('button', { name: 'Review change' }).closest('form')!
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(api).toHaveBeenCalledTimes(1)
    cleanup()
    read.resolve(detail)
    await Promise.resolve(); await Promise.resolve()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('keeps trust condition values out of the review, storage and request URLs', async () => {
    const secret = 'external-id-secret-value'
    localStorage.clear(); sessionStorage.clear()
    vi.mocked(api).mockResolvedValue(detail)
    render(<RoleDialog operation="trust" initial={detail} limits={limits} close={vi.fn()} changed={vi.fn()} />)
    const principal = screen.getByLabelText('Statement 1 principals').querySelector('option') as HTMLOptionElement
    principal.selected = true
    fireEvent.change(screen.getByLabelText('Statement 1 principals'))
    fireEvent.click(screen.getByRole('button', { name: /add condition/i }))
    fireEvent.change(screen.getByLabelText('New value'), { target: { value: secret } })
    fireEvent.click(screen.getByLabelText(/Replace all existing trust statements/))
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    await screen.findByText('Write-only')
    expect(document.body.textContent).not.toContain(secret)
    expect(JSON.stringify([localStorage, sessionStorage, Object.entries(localStorage)])).not.toContain(secret)
    for (const [, input] of api.mock.calls) expect(JSON.stringify(input?.parameters ?? {})).not.toContain(secret)
  })
})
