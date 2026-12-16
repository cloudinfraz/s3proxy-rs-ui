// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { policyKeys } from './policy-state'

vi.mock('../../api/client', () => ({ ApiError: class extends Error { status = 409 }, isIndeterminateMutationError: () => false }))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: OperationMockInput) => Promise<unknown>>
type OperationMockInput = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  DialogFlow: ({ children }: { children: ReactNode }) => <>{children}</>,
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry }: { error: Error; retry?: () => void }) => <div role="alert">{error.message}{retry && <button onClick={retry}>Retry</button>}</div>,
  Modal: ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => <section role="dialog" aria-label={title}>{actions}{children}</section>,
  DestructiveDialog: ({ title, confirmLabel, children, onConfirm }: { title: string; confirmLabel: string; children: ReactNode; onConfirm: () => void }) => <section role="alertdialog" aria-label={title}>{children}<button onClick={onConfirm}>{confirmLabel}</button></section>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

const summary = { id: 'policy-id', name: 'ReadOnly', description: 'read access', revision: 2, built_in: false, deletable: true, credential_attachment_count: 1, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z' }
const detail = { policy: summary, document: { Version: '2012-10-17', Statement: [] }, impact_token: 'impact' }
const validation = { valid: true, violations: [], json_bytes: 80, statements: 1, compiled_bytes: 40 }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }
function renderView() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>) }
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('ManagedPolicies', () => {
  it('renders loading and list failures', async () => {
    let resolve!: (value: unknown) => void
    vi.mocked(api).mockReturnValueOnce(new Promise(value => { resolve = value }))
    renderView()
    expect(screen.getByRole('status').textContent).toBe('Loading...')
    resolve({ items: [], next_after_id: null, max_page_size: 100 })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
    cleanup()
    vi.mocked(api).mockRejectedValueOnce(new Error('policy list failed'))
    renderView()
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('policy list failed'))
  })

  it('loads detail and completes reviewed deletion', async () => {
    vi.mocked(api).mockImplementation(async operationId => operationId === 'listAdminPolicies' ? { items: [summary], next_after_id: null, max_page_size: 100 } as never : operationId === 'getAdminPolicy' ? detail as never : { detail: null } as never)
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'View ReadOnly' }))
    expect(await screen.findByText('read access')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'ReadOnly' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Delete policy/ }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('region', { name: 'Managed policy detail' })).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete ReadOnly' })).getByRole('button', { name: 'Review change' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete ReadOnly' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('deleteReviewedAdminPolicy', expect.objectContaining({ parameters: { path: { policy_id: 'policy-id' } } })))
  })

  it('batch deletes only unattached policies after authoritative impact review', async () => {
    const unattached = { ...summary, credential_attachment_count: 0, role_attachment_count: 0 }
    const attached = { ...summary, id: 'attached-policy-id', name: 'AttachedPolicy' }
    const authoritative = { ...detail, policy: unattached, impact_token: 'fresh-impact' }
    vi.mocked(api).mockImplementation(async operationId => {
      if (operationId === 'listAdminPolicies') return { items: [unattached, attached], next_after_id: null, max_page_size: 100 } as never
      if (operationId === 'getAdminPolicy') return authoritative as never
      if (operationId === 'deleteReviewedAdminPolicy') return { detail: null } as never
      throw new Error('unexpected request')
    })
    renderView()

    fireEvent.click(await screen.findByRole('button', { name: 'Select unattached on this page' }))
    expect(screen.getByRole('checkbox', { name: 'Select ReadOnly for cleanup' })).toHaveProperty('checked', true)
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected (1)' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete unattached policies' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 policies' }))

    await waitFor(() => expect(api).toHaveBeenCalledWith('getAdminPolicy', { parameters: { path: { policy_id: 'policy-id' } } }))
    expect(api).toHaveBeenCalledWith('deleteReviewedAdminPolicy', {
      parameters: { path: { policy_id: 'policy-id' } },
      body: { expected_impact_token: 'fresh-impact' },
    })
    expect(await screen.findByRole('status')).toHaveProperty('textContent', '1 deleted, 0 failed, 0 need verification.')
  })

  it('validates and creates a policy through the review step', async () => {
    vi.mocked(api).mockImplementation(async operationId => {
      if (operationId === 'listAdminPolicies') return { items: [], next_after_id: null, max_page_size: 100 } as never
      if (operationId === 'validateAdminPolicyDraft') return { valid: true, violations: [], json_bytes: 40, statements: 0, compiled_bytes: 10 } as never
      if (operationId === 'createAdminPolicy') return detail as never
      throw new Error('unexpected request')
    })
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'ReadOnly' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(await screen.findByText('Validated bytes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('createAdminPolicy', expect.objectContaining({ body: expect.objectContaining({ name: 'ReadOnly' }) })))
  })

  it('shows server validation findings and keeps the draft in edit mode', async () => {
    vi.mocked(api).mockImplementation(async operationId => {
      if (operationId === 'listAdminPolicies') return { items: [], next_after_id: null, max_page_size: 100 } as never
      if (operationId === 'validateAdminPolicyDraft') return { valid: false, violations: [{ code: 'invalid_action', field: 'Statement[0].Action', message: 'Unsupported action' }], json_bytes: 40, statements: 1, compiled_bytes: 0 } as never
      throw new Error('unexpected request')
    })
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'InvalidPolicy' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Resolve the server validation findings'))
    expect(screen.getByText(/Unsupported action/)).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Create managed policy' })).toBeTruthy()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('requires revalidation after a managed create draft changes during validation', async () => {
    const staleValidation = deferred<typeof validation>()
    vi.mocked(api)
      .mockResolvedValueOnce({ items: [], next_after_id: null, max_page_size: 100 })
      .mockReturnValueOnce(staleValidation.promise)
      .mockResolvedValueOnce(validation)
      .mockResolvedValueOnce(detail)
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'ReadOnly' } })
    const editor = screen.getByLabelText('Policy document')
    fireEvent.change(editor, { target: { value: JSON.stringify({ Version: '2012-10-17', Statement: [{ Action: 's3:GetObject' }] }) } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.change(editor, { target: { value: JSON.stringify({ Version: '2012-10-17', Statement: [{ Action: 's3:DeleteObject' }] }) } })
    staleValidation.resolve(validation)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirm: Create managed policy' })).toBeNull())
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))

    await waitFor(() => expect(api).toHaveBeenLastCalledWith('createAdminPolicy', expect.objectContaining({
      body: expect.objectContaining({ document: expect.objectContaining({ Statement: [expect.objectContaining({ Action: 's3:DeleteObject' })] }) }),
    })))
    // Inspect every create call over the whole scenario, not only the last one.
    await new Promise(resolve => setTimeout(resolve, 20))
    const creates = vi.mocked(api).mock.calls.filter(([id]) => id === 'createAdminPolicy')
    expect(creates).toHaveLength(1)
    for (const [, input] of creates) expect(JSON.stringify(input?.body)).not.toContain('s3:GetObject')
  })

  it('discards a delayed managed edit validation after the document changes', async () => {
    const staleValidation = deferred<typeof validation>()
    vi.mocked(api)
      .mockResolvedValueOnce({ items: [summary], next_after_id: null, max_page_size: 100 })
      .mockResolvedValueOnce(detail)
      .mockReturnValueOnce(staleValidation.promise)
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'View ReadOnly' }))
    await screen.findByText('read access')
    fireEvent.click(screen.getByRole('button', { name: 'Edit policy' }))
    const editor = screen.getByLabelText('Policy document')
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.change(editor, { target: { value: JSON.stringify({ Version: '2012-10-17', Statement: [{ Action: 's3:DeleteObject' }] }) } })
    staleValidation.resolve(validation)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirm: Edit ReadOnly' })).toBeNull())
    expect(api).toHaveBeenCalledTimes(3)
  })
})
describe('ManagedPolicies mutation lifecycle', () => {
  const page = { items: [summary], next_after_id: null, max_page_size: 100 }
  async function openEditReview(extra: (operationId: string) => unknown) {
    vi.mocked(api).mockImplementation(async operationId => {
      if (operationId === 'listAdminPolicies') return page as never
      if (operationId === 'getAdminPolicy') return detail as never
      if (operationId === 'validateAdminPolicyDraft') return validation as never
      return extra(operationId) as never
    })
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'View ReadOnly' }))
    await screen.findByText('read access')
    fireEvent.click(screen.getByRole('button', { name: 'Edit policy' }))
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'changed' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    await screen.findByText('Validated bytes')
  }

  it('sends one save while pending and locks the dialog until it completes', async () => {
    const save = deferred<unknown>()
    await openEditReview(operationId => operationId === 'updateReviewedAdminPolicy' ? save.promise : undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Applying...' }))
    expect(api.mock.calls.filter(([id]) => id === 'updateReviewedAdminPolicy')).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
    save.resolve({ detail })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirm: Edit ReadOnly' })).toBeNull())
  })

  it('drops the review after a failed save and shows the error with the draft preserved', async () => {
    await openEditReview(operationId => { if (operationId === 'updateReviewedAdminPolicy') throw new Error('save failed') })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect((await screen.findByRole('alert')).textContent).toBe('save failed')
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull()
    expect(screen.queryByText(/The review was stale/)).toBeNull()
    expect(screen.getByLabelText('Description')).toHaveProperty('value', 'changed')
  })

  it('flags a conflict as stale, keeps the draft, retries the review, and clears the notice on the next review', async () => {
    let conflicts = 1
    await openEditReview(operationId => { if (operationId === 'updateReviewedAdminPolicy' && conflicts-- > 0) throw new ApiError(409, 'conflict') })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    expect(await screen.findByText(/The review was stale/)).toBeTruthy()
    expect(screen.getByLabelText('Description')).toHaveProperty('value', 'changed')
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'edited again' } })
    expect(screen.getByText(/The review was stale/)).toBeTruthy()
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    await screen.findByText('Validated bytes')
    expect(screen.queryByText(/The review was stale/)).toBeNull()
  })

  it('does not apply a save that completes after unmount', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const save = deferred<unknown>()
    await openEditReview(operationId => operationId === 'updateReviewedAdminPolicy' ? save.promise : undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
    cleanup()
    save.resolve({ detail })
    await Promise.resolve(); await Promise.resolve()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('cancels an in-flight validation on every input change (A -> B -> A) and re-enables review immediately', async () => {
    const first = deferred<typeof validation>()
    vi.mocked(api)
      .mockResolvedValueOnce({ items: [], next_after_id: null, max_page_size: 100 })
      .mockReturnValueOnce(first.promise)
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'ReadOnly' } })
    const description = screen.getByLabelText('Description')
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect((screen.getByRole('button', { name: 'Validating...' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(description, { target: { value: 'B' } })
    expect((screen.getByRole('button', { name: 'Review change' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.change(description, { target: { value: '' } })
    first.resolve(validation)
    await Promise.resolve(); await Promise.resolve()
    expect(screen.queryByText('Validated bytes')).toBeNull()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('shows reviewed deletion impact, goes back, and a failed delete requires a new review', async () => {
    vi.mocked(api).mockImplementation(async operationId => {
      if (operationId === 'listAdminPolicies') return page as never
      if (operationId === 'getAdminPolicy') return detail as never
      if (operationId === 'deleteReviewedAdminPolicy') throw new Error('delete failed')
      return undefined as never
    })
    renderView()
    fireEvent.click(await screen.findByRole('button', { name: 'View ReadOnly' }))
    await screen.findByText('read access')
    fireEvent.click(screen.getByRole('button', { name: 'Delete policy' }))
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete ReadOnly' }))
    expect((await screen.findByRole('alert')).textContent).toBe('delete failed')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Delete ReadOnly' })).toBeTruthy()
  })

  it('cancels the in-flight second-page request when a create returns the list to page one, and ignores its trailing response', async () => {
    const second = deferred<unknown>()
    let secondSignal: AbortSignal | undefined
    vi.mocked(api).mockImplementation(async (operationId, input) => {
      if (operationId === 'listAdminPolicies' && input?.parameters?.query?.after_id) { secondSignal = input.signal; return second.promise as never }
      if (operationId === 'listAdminPolicies') return { items: [summary], next_after_id: 'cursor-2', max_page_size: 100 } as never
      if (operationId === 'validateAdminPolicyDraft') return validation as never
      if (operationId === 'createAdminPolicy') return detail as never
      throw new Error('unexpected request')
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
    await screen.findByRole('button', { name: 'View ReadOnly' })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy page' }))
    await screen.findByText('Page 2')
    // The exact second-page request is in flight.
    const secondPage = policyKeys.managedList('cursor-2')
    expect(api.mock.calls.filter(([id, input]) => id === 'listAdminPolicies' && input?.parameters?.query?.after_id === 'cursor-2')).toHaveLength(1)
    expect(client.getQueryState(secondPage)?.fetchStatus).toBe('fetching')
    expect(secondSignal?.aborted).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'NewPolicy' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByText('Page 1')
    // Leaving the page cancels the request: the signal it consumed is aborted and the query is idle without data.
    await waitFor(() => expect(secondSignal?.aborted).toBe(true))
    await waitFor(() => expect(client.getQueryState(secondPage)?.fetchStatus).toBe('idle'))

    // The trailing response after cancellation is ignored: not cached, not displayed.
    second.resolve({ items: [{ ...summary, id: 'late-id', name: 'LatePolicy' }], next_after_id: null, max_page_size: 100 })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(client.getQueryData(secondPage)).toBeUndefined()
    expect(client.getQueryState(secondPage)?.fetchStatus).toBe('idle')
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(screen.queryByText('LatePolicy')).toBeNull()
    expect(screen.getByRole('button', { name: 'View ReadOnly' })).toBeTruthy()
  })

  it('retries a failed second page with the same cursor and stays on that page', async () => {
    let failures = 1
    vi.mocked(api).mockImplementation(async (operationId, input) => {
      if (operationId !== 'listAdminPolicies') throw new Error('unexpected request')
      if (!input?.parameters?.query?.after_id) return { items: [summary], next_after_id: 'cursor-2', max_page_size: 100 } as never
      if (failures-- > 0) throw new Error('second page failed')
      return { items: [{ ...summary, id: 'second-id', name: 'SecondPolicy' }], next_after_id: null, max_page_size: 100 } as never
    })
    renderView()
    await screen.findByRole('button', { name: 'View ReadOnly' })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy page' }))
    expect((await screen.findByRole('alert')).textContent).toContain('second page failed')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'View SecondPolicy' })).toBeTruthy()
    expect(screen.getByText('Page 2')).toBeTruthy()
    const secondPageCalls = api.mock.calls.filter(([id, input]) => id === 'listAdminPolicies' && input?.parameters?.query?.after_id === 'cursor-2')
    expect(secondPageCalls).toHaveLength(2)
  })

  it('requests list pages with limit 100 and the server cursor only, and opens a detail with exactly one getAdminPolicy (MNC-F1, MNC-F8)', async () => {
    vi.mocked(api).mockImplementation(async (operationId, input) => {
      if (operationId === 'listAdminPolicies') return (input?.parameters?.query?.after_id ? { items: [{ ...summary, id: 'second-id', name: 'SecondPolicy' }], next_after_id: null, max_page_size: 100 } : { items: [summary], next_after_id: 'cursor-2', max_page_size: 100 }) as never
      if (operationId === 'getAdminPolicy') return { ...detail, policy: { ...summary, id: 'second-id', name: 'SecondPolicy' } } as never
      throw new Error('unexpected request')
    })
    renderView()
    await screen.findByRole('button', { name: 'View ReadOnly' })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy page' }))
    fireEvent.click(await screen.findByRole('button', { name: 'View SecondPolicy' }))
    expect(await screen.findByRole('dialog', { name: 'SecondPolicy' })).toBeTruthy()
    await screen.findByText('second-id')
    expect(api.mock.calls.map(([id, input]) => [id, input?.parameters])).toEqual([
      ['listAdminPolicies', { query: { limit: 100, after_id: undefined } }],
      ['listAdminPolicies', { query: { limit: 100, after_id: 'cursor-2' } }],
      ['getAdminPolicy', { path: { policy_id: 'second-id' } }],
    ])
  })

  it('advances only with the server cursor, keeps the cleanup selection across the page change (009 US4-1; was: cleared), and returns to page one after a create', async () => {
    vi.mocked(api).mockImplementation(async (operationId, input) => {
      if (operationId === 'listAdminPolicies') return (input?.parameters?.query?.after_id ? { items: [], next_after_id: null, max_page_size: 100 } : { items: [{ ...summary, credential_attachment_count: 0 }], next_after_id: 'cursor-2', max_page_size: 100 }) as never
      if (operationId === 'validateAdminPolicyDraft') return validation as never
      if (operationId === 'createAdminPolicy') return detail as never
      throw new Error('unexpected request')
    })
    renderView()
    await screen.findByText('Page 1')
    const selectCleanup = await screen.findByRole('button', { name: 'Select unattached on this page' })
    fireEvent.click(selectCleanup)
    expect(screen.getByRole('button', { name: /Delete selected \(1\)/ })).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Next policy page' }))
    await screen.findByText('Page 2')
    expect(api).toHaveBeenCalledWith('listAdminPolicies', expect.objectContaining({ parameters: { query: { limit: 100, after_id: 'cursor-2' } } }))
    expect((screen.getByRole('button', { name: 'Next policy page' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('button', { name: /Delete selected \(1\)/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'NewPolicy' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByText('Page 1')
  })
})
