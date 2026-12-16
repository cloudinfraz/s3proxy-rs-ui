// @vitest-environment jsdom
// T002 (#229): find a policy by exact name on Managed policies. Rendered page, real React Query,
// request log of every invokeOperation call; the wanted policy is on option page 7 of synthetic data.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import ManagedPolicies from './ManagedPolicies'
import { policyDetail, policyPage, policyResponse, summary, wanted, wantedName } from './policy-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  DialogFlow: ({ children }: { children: ReactNode }) => <>{children}</>,
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => <section role="dialog" aria-label={title}>{actions}{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

const FINDER = 'Find policy by exact name'
const NOT_FOUND = (name: string) => `No policy is named "${name}". The match is exact.`
const FOUND = `Policy "${wantedName}" found. Its detail is open.`
const RULE = 'Exact name: 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'
const created = policyDetail(summary(900, { name: 'created-policy' }))

function setup(override?: Override) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    if (operationId === 'listAdminPolicies') return policyPage(input?.parameters?.query?.after_id as string | undefined)
    if (operationId === 'getPolicy') {
      if (input?.parameters?.path?.name === wantedName) return policyResponse()
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    if (operationId === 'getAdminPolicy') return input?.parameters?.path?.policy_id === created.policy.id ? created : policyDetail()
    if (operationId === 'validateAdminPolicyDraft') return { valid: true, violations: [], json_bytes: 1, statements: 0, compiled_bytes: 1 }
    if (operationId === 'createAdminPolicy') return created
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
  return { view, client }
}

const ids = () => api.mock.calls.map(([id]) => id)
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
async function find(name: string, how: 'enter' | 'button' = 'enter') {
  fireEvent.change(finder(), { target: { value: name } })
  if (how === 'enter') fireEvent.submit(finder().closest('form')!)
  else fireEvent.click(within(finder().closest('form')!).getByRole('button', { name: 'Find' }))
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }

afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('ManagedPolicies find by exact name', () => {
  it('US1-1: opens the detail of a policy on page 7 with getPolicy then one getAdminPolicy, and requests no list page', async () => {
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    expect(ids()).toEqual(['listAdminPolicies'])
    await find(wantedName)
    expect(await screen.findByRole('dialog', { name: wantedName })).toBeTruthy()
    await screen.findByText(wanted.id)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    await settle()
    expect(api.mock.calls.slice(1).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getPolicy', { path: { name: wantedName } }],
      ['getAdminPolicy', { path: { policy_id: wanted.id } }],
    ])
    expect(screen.getByText('Page 1')).toBeTruthy()
  })

  it('US1-1: submits with the Find button as with Enter', async () => {
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    await find(wantedName, 'button')
    expect(await screen.findByRole('dialog', { name: wantedName })).toBeTruthy()
    expect(ids().filter(id => id === 'getPolicy')).toHaveLength(1)
  })

  it('US1-3: says a missing name is not found, exactly, and changes nothing else (page, cleanup selection, create notice)', async () => {
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    fireEvent.click(screen.getByRole('button', { name: /Create policy/ }))
    fireEvent.change(screen.getByLabelText('Policy name'), { target: { value: 'created-policy' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm change' }))
    await screen.findByRole('dialog', { name: 'created-policy' })
    const notice = document.querySelector('.policy-create-notice')!
    await waitFor(() => expect(notice.textContent).toContain('created-policy'))
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    const deleteLabel = screen.getByRole('button', { name: /Delete selected/ }).textContent
    const before = api.mock.calls.length

    await find('Smoke-1215B-B')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('Smoke-1215B-B')))
    expect(api.mock.calls.slice(before).map(([id]) => id)).toEqual(['getPolicy'])
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Delete selected/ }).textContent).toBe(deleteLabel)
    expect(notice.textContent).toContain('created-policy')
    expect(screen.getByRole('dialog', { name: 'created-policy' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-4: sends nothing for a value outside the declared pattern and shows the rule', async () => {
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    expect(screen.getByText(RULE)).toBeTruthy()
    for (const value of ['', 'has space', 'a/b', 'x'.repeat(129)]) {
      await find(value)
      expect(finder().getAttribute('aria-invalid')).toBe('true')
      expect(status().textContent).toBe('Not looked up. A policy name has 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).')
    }
    expect(finder().getAttribute('pattern')).toBe('[a-zA-Z0-9_.\\-]{1,128}')
    expect(finder().maxLength).toBe(128)
    expect(ids()).toEqual(['listAdminPolicies'])
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
    ['invalid response', () => new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')],
  ])('US1-6: a %s failure is an error of the finder only; page and selection stay; retry works', async (_, failure) => {
    let failures = 1
    setup(operationId => operationId === 'getPolicy' && failures-- > 0 ? Promise.reject(failure()) : undefined)
    await screen.findByRole('button', { name: 'View policy-0001' })
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    const deleteLabel = screen.getByRole('button', { name: /Delete selected/ }).textContent
    await find(wantedName)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(failure().message)
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Delete selected/ }).textContent).toBe(deleteLabel)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    expect(await screen.findByRole('dialog', { name: wantedName })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(ids().filter(id => id === 'listAdminPolicies')).toHaveLength(1)
  })

  it('US1-7: a second submit aborts the first lookup and only the second result opens', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    const other = summary(250)
    setup((operationId, input) => {
      if (operationId === 'getPolicy' && input?.parameters?.path?.name === wantedName) { firstSignal = input.signal; return first.promise }
      if (operationId === 'getPolicy' && input?.parameters?.path?.name === other.name) return Promise.resolve(policyResponse(other))
      if (operationId === 'getAdminPolicy' && input?.parameters?.path?.policy_id === other.id) return Promise.resolve(policyDetail(other))
      return undefined
    })
    await screen.findByRole('button', { name: 'View policy-0001' })
    await find(wantedName)
    await find(other.name)
    expect(firstSignal?.aborted).toBe(true)
    expect(await screen.findByRole('dialog', { name: other.name })).toBeTruthy()
    first.resolve(policyResponse())
    await settle()
    expect(screen.queryByRole('dialog', { name: wantedName })).toBeNull()
    expect(api.mock.calls.filter(([id, input]) => id === 'getAdminPolicy' && input?.parameters?.path?.policy_id === wanted.id)).toHaveLength(0)
  })

  it('US1-7: leaving the page aborts the lookup and drops its result', async () => {
    const first = deferred<unknown>()
    let signal: AbortSignal | undefined
    const { view } = setup((operationId, input) => operationId === 'getPolicy' ? (signal = input?.signal, first.promise) : undefined)
    await screen.findByRole('button', { name: 'View policy-0001' })
    await find(wantedName)
    view.unmount()
    expect(signal?.aborted).toBe(true)
    first.resolve(policyResponse())
    await settle()
    expect(ids().filter(id => id === 'getAdminPolicy')).toHaveLength(0)
  })

  it('opens the existing detail flow: viewing another policy afterwards reads its detail as before', async () => {
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    await find(wantedName)
    await screen.findByRole('dialog', { name: wantedName })
    expect(screen.getByRole('button', { name: /Edit policy/ })).toHaveProperty('disabled', false)
    fireEvent.click(screen.getByRole('button', { name: 'View policy-0003' }))
    await waitFor(() => expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy').map(([, input]) => input?.parameters?.path?.policy_id)).toEqual([wanted.id, summary(3).id]))
  })

  it('keeps the search term and result in memory only', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const url = window.location.href
    setup()
    await screen.findByRole('button', { name: 'View policy-0001' })
    await find(wantedName)
    await screen.findByRole('dialog', { name: wantedName })
    expect(setItem).not.toHaveBeenCalled()
    expect(window.location.href).toBe(url)
    setItem.mockRestore()
  })
})
