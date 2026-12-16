// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useQuery } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import PolicyDiagnostics from './PolicyDiagnostics'

vi.mock('@tanstack/react-query', async importOriginal => ({ ...(await importOriginal<typeof import('@tanstack/react-query')>()), useQuery: vi.fn() }))
vi.mock('../../api/client', async importOriginal => ({
  ...await importOriginal<typeof import('../../api/client')>(),
}))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: OperationMockInput) => Promise<unknown>>
type OperationMockInput = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error, retry }: { error: Error; retry?: () => void }) => <div role="alert">{error.message}{retry && <button onClick={retry}>Retry</button>}</div>,
  DataTable: ({ rows, columns }: { rows: unknown[]; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

const identity = { credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'SIMULATOR_KEY' }
const identityPage = { items: [identity], next_after_id: null }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, resolve, reject }
}
beforeEach(() => vi.mocked(useQuery).mockReturnValue({ data: identityPage, isError: false, isFetching: false, refetch: vi.fn() } as never))
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('PolicyDiagnostics', () => {
  it('runs preflight and renders bounded findings', async () => {
    vi.mocked(api).mockResolvedValue({ returned: 1, limit: 100, truncated: false, items: [{ kind: 'managed_policy', stable_id: 'policy', name: 'BrokenPolicy', reasons: ['unsupported action'] }] })
    render(<PolicyDiagnostics />)
    fireEvent.click(screen.getByRole('button', { name: /Run preflight/ }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('Returned 1 of limit 100'))
    expect(screen.getByText('unsupported action')).toBeTruthy()
  })

  it('recovers from a preflight error and reports truncated results', async () => {
    vi.mocked(api).mockRejectedValueOnce(new Error('preflight unavailable')).mockResolvedValueOnce({ returned: 100, limit: 100, truncated: true, items: [] })
    render(<PolicyDiagnostics />)
    fireEvent.click(screen.getByRole('button', { name: /Run preflight/ }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('preflight unavailable'))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('Results are truncated'))
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('validates duplicate conditions before making a request', () => {
    render(<PolicyDiagnostics />)
    fireEvent.click(screen.getByRole('button', { name: /Add condition/ }))
    fireEvent.click(screen.getByRole('button', { name: /Add condition/ }))
    const keys = screen.getAllByLabelText('Condition key')
    fireEvent.change(keys[0], { target: { value: 'aws:SecureTransport' } })
    fireEvent.change(keys[1], { target: { value: 'aws:SecureTransport' } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    expect(screen.getByRole('alert').textContent).toContain('Condition keys must be unique')
    expect(api).not.toHaveBeenCalled()
  })

  it('simulates an identity and renders allow results, then fails closed on 503', async () => {
    vi.mocked(api).mockResolvedValueOnce({ allowed: true, effect: 'Allow', matched_sid: 'ReadObjects', evaluated_policies: 2 })
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    expect(await screen.findByText('Allowed')).toBeTruthy()
    expect(screen.getByText(/Matched statement: ReadObjects/)).toBeTruthy()
    cleanup()
    vi.mocked(useQuery).mockReturnValue({ data: identityPage, isError: false, isFetching: false, refetch: vi.fn() } as never)
    vi.mocked(api).mockRejectedValueOnce(new ApiError(503, 'unavailable'))
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('failed closed'))
  })

  it('retries the failed request instead of the previous successful request', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce({ allowed: true, effect: 'Allow', matched_sid: 'ReadObjects', evaluated_policies: 1 })
      .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockResolvedValueOnce({ allowed: false, effect: 'ExplicitDeny', matched_sid: 'DenyDelete', evaluated_policies: 1 })
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    expect(await screen.findByText('Allowed')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('S3 action'), { target: { value: 's3:DeleteObject' } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Explicit deny')).toBeTruthy()

    expect(vi.mocked(api).mock.calls.map(([, options]) => options?.body)).toEqual([
      expect.objectContaining({ action: 's3:GetObject' }),
      expect.objectContaining({ action: 's3:DeleteObject' }),
      expect.objectContaining({ action: 's3:DeleteObject' }),
    ])
  })

  it('offers Retry when the first simulation attempt fails', async () => {
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockResolvedValueOnce({ allowed: true, effect: 'Allow', matched_sid: 'ReadObjects', evaluated_policies: 1 })
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Allowed')).toBeTruthy()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('discards a delayed result when displayed inputs change', async () => {
    const first = deferred<{ allowed: boolean; effect: string; matched_sid: string; evaluated_policies: number }>()
    vi.mocked(api).mockReturnValueOnce(first.promise)
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)

    fireEvent.change(screen.getByLabelText('S3 action'), { target: { value: 's3:DeleteObject' } })
    first.resolve({ allowed: true, effect: 'Allow', matched_sid: 'ReadObjects', evaluated_policies: 1 })

    await waitFor(() => expect(screen.queryByText('Allowed')).toBeNull())
    expect(screen.getByRole('button', { name: /Simulate/ })).toHaveProperty('disabled', false)
  })

  it('keeps the newest result when requests complete out of order', async () => {
    const first = deferred<{ allowed: boolean; effect: string; matched_sid: string; evaluated_policies: number }>()
    const second = deferred<{ allowed: boolean; effect: string; matched_sid: string; evaluated_policies: number }>()
    vi.mocked(api).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)
    fireEvent.change(screen.getByLabelText('S3 action'), { target: { value: 's3:DeleteObject' } })
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)

    second.resolve({ allowed: false, effect: 'ExplicitDeny', matched_sid: 'DenyDelete', evaluated_policies: 1 })
    expect(await screen.findByText('Explicit deny')).toBeTruthy()
    first.reject(new Error('stale request failed'))

    await waitFor(() => expect(screen.queryByText('stale request failed')).toBeNull())
    expect(screen.getByText('Explicit deny')).toBeTruthy()
  })

  it('removes condition input and renders a deny without an optional statement match', async () => {
    vi.mocked(api).mockResolvedValueOnce({ allowed: false, effect: 'ImplicitDeny', matched_sid: null, evaluated_policies: 0 })
    render(<PolicyDiagnostics />)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identity.credential_id } })
    fireEvent.click(screen.getByRole('button', { name: /Add condition/ }))
    expect(screen.getByLabelText('Condition key')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove condition' }))
    expect(screen.queryByLabelText('Condition key')).toBeNull()
    fireEvent.submit(screen.getByRole('button', { name: /Simulate/ }).closest('form')!)

    expect(await screen.findByText('Implicit deny')).toBeTruthy()
    expect(screen.getByText('No matching statement ID')).toBeTruthy()
    expect(screen.getByText(/0 persisted policies evaluated/)).toBeTruthy()
  })
})

describe('PolicyDiagnostics cross-page identity selection', () => {
  const other = { credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'OTHER_KEY' }
  let details: Record<string, unknown>
  const pending = { data: undefined, isError: false, isPending: true, isFetching: true, refetch: vi.fn() }
  const ready = (data: unknown) => ({ data, isError: false, isPending: false, isFetching: false, refetch: vi.fn() })
  beforeEach(() => {
    details = { [identity.credential_id]: pending }
    vi.mocked(useQuery).mockImplementation(options => {
      const key = (options as { queryKey?: readonly unknown[] }).queryKey ?? []
      if ((options as { enabled?: boolean }).enabled === false) return ready(undefined) as never
      if (key[2] === 'page') return ready((key[3] as { afterId: string | null }).afterId ? { items: [other], next_after_id: null } : { items: [identity], next_after_id: other.credential_id }) as never
      if (key[2] === 'detail') return (details[key[3] as string] ?? ready(undefined)) as never
      return ready(undefined) as never
    })
  })
  const label = (select: HTMLSelectElement) => select.selectedOptions[0]?.textContent

  it('keeps the selected identity value and label while the cross-page detail is pending', () => {
    const view = render(<PolicyDiagnostics />)
    const select = screen.getByLabelText('Identity') as HTMLSelectElement
    fireEvent.change(select, { target: { value: identity.credential_id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    expect(screen.getByText('Identity option page 2')).toBeTruthy()
    expect(select.value).toBe(identity.credential_id)
    expect(label(select)).toBe('SIMULATOR_KEY')
    details[identity.credential_id] = ready(identity)
    view.rerender(<PolicyDiagnostics />)
    expect(select.value).toBe(identity.credential_id)
    expect(within(select).getAllByRole('option', { name: 'SIMULATOR_KEY' })).toHaveLength(1)
  })

  it('does not let a superseded detail response replace a newer selection', () => {
    const view = render(<PolicyDiagnostics />)
    const select = screen.getByLabelText('Identity') as HTMLSelectElement
    fireEvent.change(select, { target: { value: identity.credential_id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    fireEvent.change(select, { target: { value: other.credential_id } })
    details[identity.credential_id] = ready(identity)
    view.rerender(<PolicyDiagnostics />)
    expect(select.value).toBe(other.credential_id)
    expect(label(select)).toBe('OTHER_KEY')
  })
})
