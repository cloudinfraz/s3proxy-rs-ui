// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'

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
const validation = { valid: true, violations: [], json_bytes: 80, statements: 1, compiled_bytes: 40 }
const legacy = 'L'.repeat(1500)
function renderView() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>) }
const reviewForm = () => screen.getByRole('button', { name: 'Review change' }).closest('form')!
const validateCalls = () => api.mock.calls.filter(([id]) => id === 'validateAdminPolicyDraft')
afterEach(() => { cleanup(); vi.resetAllMocks() })

function mockApi(description: string | null) {
  const row = { ...summary, description }
  vi.mocked(api).mockImplementation(async operationId => {
    if (operationId === 'listAdminPolicies') return { items: [row], next_after_id: null, max_page_size: 100 } as never
    if (operationId === 'getAdminPolicy') return { policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: 'impact' } as never
    if (operationId === 'validateAdminPolicyDraft') return validation as never
    return { detail: { policy: row, document: {}, impact_token: 'impact' } } as never
  })
}
async function openCreate() {
  mockApi('read access')
  renderView()
  fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
}
async function openEdit(description: string) {
  mockApi(description)
  renderView()
  fireEvent.click(await screen.findByRole('button', { name: 'View ReadOnly' }))
  await waitFor(() => expect(api).toHaveBeenCalledWith('getAdminPolicy', expect.anything()))
  await screen.findByText(description.length > 1000 ? /^L{20}/ : description, { selector: 'dd, p, span, div' })
  fireEvent.click(screen.getByRole('button', { name: 'Edit policy' }))
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } })

describe('managed policy field limits from the pinned contract', () => {
  it('declares the contract pattern natively and does not truncate input with maxlength', async () => {
    await openCreate()
    const name = screen.getByLabelText(/^Policy name/) as HTMLInputElement
    expect(name.maxLength).toBe(-1)
    expect((screen.getByLabelText(/^Description/) as HTMLInputElement).maxLength).toBe(-1)
    new RegExp(`^(?:${name.getAttribute('pattern')})$`, 'v')
    for (const [value, ok] of [['Valid.name_1-x', true], ['bad name', false], ['a/b', false], ['', true]] as const) {
      name.value = value
      expect(name.validity.patternMismatch, value).toBe(!ok)
    }
  })

  it.each([['129 characters', 'a'.repeat(129)], ['a space', 'My Policy'], ['a slash', 'a/b']])('flags a create name with %s and does not validate or submit', async (_label, value) => {
    await openCreate()
    change('Policy name', value)
    expect(screen.getByRole('alert').textContent).toMatch(/name/i)
    fireEvent.submit(reviewForm())
    await Promise.resolve()
    expect(validateCalls()).toHaveLength(0)
  })

  it('flags a create description over 1000 characters and does not validate', async () => {
    await openCreate()
    change('Policy name', 'Ok')
    change('Description', 'd'.repeat(1001))
    expect(screen.getByRole('alert').textContent).toMatch(/1000/)
    fireEvent.submit(reviewForm())
    await Promise.resolve()
    expect(validateCalls()).toHaveLength(0)
  })

  it('submits boundary values (128-character name, 1000-character description) unchanged', async () => {
    await openCreate()
    const name = 'a._-'.repeat(32)
    const description = 'd'.repeat(1000)
    change('Policy name', name)
    change('Description', description)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.submit(reviewForm())
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('createAdminPolicy', { body: { name, description, document: { Version: '2012-10-17', Statement: [] } } }))
  })

  it('shows a legacy over-long description in full on edit and preserves it by omitting it from the update', async () => {
    await openEdit(legacy)
    expect((screen.getByLabelText(/^Description/) as HTMLInputElement).value).toBe(legacy)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.submit(reviewForm())
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('updateReviewedAdminPolicy', expect.anything()))
    const body = (api.mock.calls.at(-1)![1] as { body: { change: Record<string, unknown> } }).body
    expect('description' in body.change).toBe(false)
    expect(body.change.document).toEqual({ Version: '2012-10-17', Statement: [] })
  })

  it('flags a still over-long edited legacy description but accepts one trimmed to 1000', async () => {
    await openEdit(legacy)
    change('Description', legacy.slice(0, 1200))
    expect(screen.getByRole('alert').textContent).toMatch(/1000/)
    fireEvent.submit(reviewForm())
    await Promise.resolve()
    expect(validateCalls()).toHaveLength(0)
    change('Description', 'k'.repeat(1000))
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.submit(reviewForm())
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('updateReviewedAdminPolicy', expect.objectContaining({ body: expect.objectContaining({ change: expect.objectContaining({ description: 'k'.repeat(1000) }) }) })))
  })

  it('keeps the ordinary edit request unchanged for a normal description', async () => {
    await openEdit('read access')
    change('Description', 'new text')
    fireEvent.submit(reviewForm())
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenLastCalledWith('updateReviewedAdminPolicy', { body: { expected_impact_token: 'impact', change: { description: 'new text', document: { Version: '2012-10-17', Statement: [] } } }, parameters: { path: { policy_id: 'policy-id' } } }))
  })

  describe.each([['typing', 'type'], ['paste', 'paste']])('Unicode characters by code point (%s)', (_label, mode) => {
    const emoji = (n: number) => '😀'.repeat(n)
    function enter(value: string) {
      const field = screen.getByLabelText(/^Description/) as HTMLInputElement
      if (mode === 'type') fireEvent.change(field, { target: { value } })
      else { fireEvent.paste(field, { clipboardData: { getData: () => value } }); fireEvent.change(field, { target: { value } }) }
      expect(field.value).toBe(value)
    }
    it.each([[999, true], [1000, true], [1001, false]])('create description of %i emoji', async (n, valid) => {
      await openCreate()
      change('Policy name', 'Ok')
      enter(emoji(n))
      if (valid) expect(screen.getByText(`${n}/1000 characters`)).toBeTruthy()
      expect(screen.queryByRole('alert') === null).toBe(valid)
      fireEvent.submit(reviewForm())
      if (!valid) { await Promise.resolve(); expect(validateCalls()).toHaveLength(0); return }
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
      await waitFor(() => expect(api).toHaveBeenLastCalledWith('createAdminPolicy', { body: { name: 'Ok', description: emoji(n), document: { Version: '2012-10-17', Statement: [] } } }))
    })
    it('edit description of 1000 emoji is sent whole', async () => {
      await openEdit('read access')
      enter(emoji(1000))
      fireEvent.submit(reviewForm())
      fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
      await waitFor(() => expect(api).toHaveBeenLastCalledWith('updateReviewedAdminPolicy', expect.objectContaining({ body: expect.objectContaining({ change: expect.objectContaining({ description: emoji(1000) }) }) })))
    })
  })
})
