// @vitest-environment jsdom
// T006 (#233): find a backend by exact name in the identity default-backend picker.
// Real hooks and React Query, the real create dialog, request log of every invokeOperation call.
// Synthetic data only; the wanted backend is on option page 3 while page 1 is shown.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { IdentityCreateDialog } from '../identities/IdentityDialogs'
import { useBackendChoice } from '../identities/use-backend-choice'
import { useBackendSelectorPage } from './backend-selector'
import { backendId, backendOption, backendOptionPage, backendProjection, wantedBackend, wantedBackendName } from './backend-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
  RefreshButton: () => null,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

const FINDER = 'Find backend by exact name'
const FOUND = `Backend "${wantedBackendName}" found and selected.`
const NOT_FOUND = (name: string) => `No backend is named "${name}". The match is exact.`
const INVALID = 'Not looked up. Enter the name exactly as shown: 1 to 255 characters, no line breaks, no space at either end.'

function Harness() {
  const selector = useBackendSelectorPage()
  const choice = useBackendChoice(selector)
  return <IdentityCreateDialog draft={undefined} directMappingsOnly={false} virtualMapping={false} pending={false} indeterminate={null} error={null} choice={choice} selector={selector} submit={event => event.preventDefault()} close={() => undefined} />
}

function setup(override?: Override) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    if (operationId === 'listBackendOptions') return backendOptionPage(input?.parameters?.query?.after_id as string | undefined)
    if (operationId === 'getBackendProjection') {
      const name = input?.parameters?.path?.name
      if (name === wantedBackendName) return backendProjection()
      if (name === 'backend-005') return backendProjection(backendOption(5))
      if (name === 'backend-disabled') return backendProjection(backendOption(7, { name: 'backend-disabled', enabled: false }))
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    if (operationId === 'getBackendOption') return [wantedBackend, backendOption(5)].find(item => item.id === input?.parameters?.path?.backend_id) ?? Promise.reject(new ApiError(404, 'gone'))
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
}

afterEach(() => { cleanup(); vi.resetAllMocks() })

const select = () => screen.getByLabelText('Default backend') as HTMLSelectElement
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
const optionNames = () => within(select()).getAllByRole('option').map(option => option.textContent)
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }
function find(name: string) {
  fireEvent.change(finder(), { target: { value: name } })
  fireEvent.click(within(finder().closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
}
async function ready() { await screen.findByRole('option', { name: 'backend-001' }) }
const listRequests = () => api.mock.calls.filter(([id]) => id === 'listBackendOptions').map(([, input]) => input?.parameters?.query)

describe('backend picker: find by exact name', () => {
  it('US1-2: selects a backend from option page 3 while page 1 is shown, using getBackendProjection then the existing getBackendOption, and no further option page', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find(wantedBackendName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    await waitFor(() => expect(select().value).toBe(wantedBackend.id))
    expect(optionNames()).toContain(wantedBackendName)
    expect(screen.getByText('Backend option page 1')).toBeTruthy()
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getBackendProjection', { path: { name: wantedBackendName } }],
      ['getBackendOption', { path: { backend_id: wantedBackend.id } }],
    ])
    expect(listRequests()).toEqual([{ limit: 100, after_id: undefined }])
  })

  it('a backend on the shown page is selected with no second read', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find('backend-005')
    await waitFor(() => expect(select().value).toBe(backendId(5)))
    expect(api.mock.calls.slice(before).map(([id]) => id)).toEqual(['getBackendProjection'])
  })

  it('refuses a disabled backend and says why; the choice stays', async () => {
    setup()
    await ready()
    fireEvent.change(select(), { target: { value: backendId(5) } })
    find('backend-disabled')
    await waitFor(() => expect(status().textContent).toBe('Backend "backend-disabled" is disabled and cannot be chosen.'))
    expect(select().value).toBe(backendId(5))
  })

  it('US1-3: a missing name is reported as not found; the choice and page stay', async () => {
    setup()
    await ready()
    fireEvent.change(select(), { target: { value: backendId(5) } })
    find('missing-backend')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('missing-backend')))
    expect(select().value).toBe(backendId(5))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find(' padded ')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    find('')
    expect(api.mock.calls.length).toBe(before)
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
  ])('US1-6: a %s failure stays in the finder; the choice stays; retry works', async (_, failure) => {
    let failures = 1
    setup(operationId => operationId === 'getBackendProjection' && failures-- > 0 ? Promise.reject(failure()) : undefined)
    await ready()
    fireEvent.change(select(), { target: { value: backendId(5) } })
    find(wantedBackendName)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(select().value).toBe(backendId(5))
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await waitFor(() => expect(select().value).toBe(wantedBackend.id))
  })

  it('US1-7: a second submit aborts the first lookup and only the second result is selected', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    setup((operationId, input) => operationId === 'getBackendProjection' && input?.parameters?.path?.name === wantedBackendName && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined)
    await ready()
    find(wantedBackendName)
    find('backend-005')
    expect(firstSignal?.aborted).toBe(true)
    await waitFor(() => expect(select().value).toBe(backendId(5)))
    first.resolve(backendProjection())
    await settle()
    expect(select().value).toBe(backendId(5))
  })

  it('FR-145: nothing is stored and the URL is unchanged', async () => {
    const before = location.href
    setup()
    await ready()
    find(wantedBackendName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    expect(localStorage.length + sessionStorage.length).toBe(0)
    expect(location.href).toBe(before)
  })
})
