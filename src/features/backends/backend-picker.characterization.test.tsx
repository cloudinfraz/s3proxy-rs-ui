// @vitest-environment jsdom
// T006 (#233) safety net: the identity default-backend picker as it behaves today. Passes on the unchanged code.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { IdentityCreateDialog } from '../identities/IdentityDialogs'
import { useBackendChoice } from '../identities/use-backend-choice'
import { useBackendSelectorPage } from './backend-selector'
import { backendId, backendOption, backendOptionPage } from './backend-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  RefreshButton: () => null,
}))
const api = invokeOperation as unknown as Mock<(operationId: string, input?: { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> } }) => Promise<unknown>>

function Harness() {
  const selector = useBackendSelectorPage()
  const choice = useBackendChoice(selector)
  return <IdentityCreateDialog draft={undefined} directMappingsOnly={false} virtualMapping={false} pending={false} indeterminate={null} error={null} choice={choice} selector={selector} submit={event => event.preventDefault()} close={() => undefined} />
}
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('identity default-backend picker (old behavior)', () => {
  it('lists one option page with limit 100, keeps an explicit choice visible after paging with exactly one detail read, and never walks the list', async () => {
    api.mockImplementation(async (operationId, input) => {
      if (operationId === 'listBackendOptions') return backendOptionPage(input?.parameters?.query?.after_id as string | undefined)
      if (operationId === 'getBackendOption') return backendOption(5)
      throw new Error(`unexpected request ${operationId}`)
    })
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Harness /></QueryClientProvider>)
    await screen.findByRole('option', { name: 'backend-001' })
    const select = screen.getByLabelText('Default backend') as HTMLSelectElement
    fireEvent.change(select, { target: { value: backendId(5) } })
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await screen.findByRole('option', { name: 'backend-101' })
    expect(select.value).toBe(backendId(5))
    await waitFor(() => expect(within(select).getByRole('option', { name: 'backend-005' })).toBeTruthy())
    expect(api.mock.calls.filter(([id]) => id === 'getBackendOption').map(([, input]) => input?.parameters?.path)).toEqual([{ backend_id: backendId(5) }])
    expect(api.mock.calls.filter(([id]) => id === 'listBackendOptions').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined }, { limit: 100, after_id: backendId(100) }])
  })
})
