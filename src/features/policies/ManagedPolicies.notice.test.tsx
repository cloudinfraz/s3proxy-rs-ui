// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'

vi.mock('../../api/client', () => ({ ApiError: class extends Error { status = 409 }, isIndeterminateMutationError: () => false }))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  DialogFlow: ({ children }: { children: ReactNode }) => <>{children}</>,
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => <section role="dialog" aria-label={title}>{actions}{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
  DataTable: ({ rows, columns }: { rows: unknown[]; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { query?: Record<string, unknown> } }) => Promise<unknown>>

const row = { id: 'policy-id', name: 'ReadOnly', description: 'read access', revision: 1, built_in: false, deletable: true, credential_attachment_count: 1, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z' }
const created = { policy: { ...row, id: 'new-id', name: 'NewPolicy' }, document: { Version: '2012-10-17', Statement: [] }, impact_token: 'i' }
const NOTICE = /created\. The list is ordered by id, so the new policy may be on a later page\. Its detail opened automatically\./

function setup(createResult: 'ok' | 'fail' = 'ok') {
  vi.mocked(api).mockImplementation(async (operationId, input) => {
    if (operationId === 'listAdminPolicies') return (input?.parameters?.query?.after_id ? { items: [], next_after_id: null, max_page_size: 100 } : { items: [row], next_after_id: 'c2', max_page_size: 100 }) as never
    if (operationId === 'validateAdminPolicyDraft') return { valid: true, violations: [], json_bytes: 1, statements: 0, compiled_bytes: 1 } as never
    if (operationId === 'getAdminPolicy') return created as never
    if (operationId === 'createAdminPolicy') { if (createResult === 'fail') throw new Error('create failed'); return created as never }
    throw new Error('unexpected request')
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
}
async function startCreate(name = 'NewPolicy') {
  fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
  fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: name } })
  fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
}
const live = () => document.querySelector('.policy-create-notice')!
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('ManagedPolicies create notice', () => {
  it('has an empty polite live region and no notice before any create', async () => {
    setup()
    await screen.findByText('Page 1')
    expect(live().getAttribute('aria-live')).toBe('polite')
    expect(live().textContent).toBe('')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('shows the notice only after a successful create, in the page region and the opened detail', async () => {
    setup()
    await startCreate()
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByText('Page 1')
    await waitFor(() => expect(live().textContent).toMatch(NOTICE))
    expect(live().textContent).toContain('NewPolicy')
    expect(within(screen.getByRole('dialog', { name: 'NewPolicy' })).getByText(NOTICE)).toBeTruthy()
  })

  it('shows no notice on a validation error or a failed create', async () => {
    setup('fail')
    fireEvent.click(await screen.findByRole('button', { name: /Create policy/ }))
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    expect(live().textContent).toBe('')
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'NewPolicy' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(api).toHaveBeenCalledWith('createAdminPolicy', expect.anything()))
    expect(live().textContent).toBe('')
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('clears the notice on page change, a new create, and viewing another policy', async () => {
    setup()
    await startCreate()
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(live().textContent).toMatch(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Next policy page' }))
    await screen.findByText('Page 2')
    expect(live().textContent).toBe('')

    await startCreate('Another')
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(live().textContent).toMatch(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
    expect(live().textContent).toBe('')
  })
})
