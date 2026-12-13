// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/control'
import { BackendSelectorPagination, useBackendSelectorPage } from './backend-selector'

const operationMocks = vi.hoisted(() => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: operationMocks.invokeOperation }))

const option = (id: string): Schema['StorageBackendOption'] => ({ id, name: id, azure_account: 'acct', auth_mode: 'managed_identity', enabled: true, revision: 1 } as Schema['StorageBackendOption'])
const page = (id: string, next: string | null) => ({ items: [option(id)], next_after_id: next, default_page_size: 100, max_page_size: 200 })

function Selector() {
  const selector = useBackendSelectorPage()
  return <>
    <output aria-label="items">{selector.query.data?.items.map(item => item.id).join(',')}</output>
    <BackendSelectorPagination page={selector.page} pending={selector.query.isFetching} canPrevious={selector.canPrevious} canNext={selector.canNext} previous={selector.previous} next={selector.next} />
  </>
}

function renderSelector() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><Selector /></QueryClientProvider>)
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('backend selector pagination', () => {
  it('pages forward and back using only server cursors', async () => {
    operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) =>
      input.parameters?.query?.after_id ? page('b2', null) : page('b1', 'cursor-2'))
    renderSelector()
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
    fireEvent.click(screen.getByRole('button', { name: 'Next backend page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b2'))
    expect(screen.getByRole('button', { name: 'Next backend page' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous backend page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
  })

  it('disables Next when the server repeats an already visited cursor instead of offering a dead control', async () => {
    operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) =>
      input.parameters?.query?.after_id ? page('b2', 'cursor-2') : page('b1', 'cursor-2'))
    renderSelector()
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
    fireEvent.click(screen.getByRole('button', { name: 'Next backend page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b2'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next backend page' })).toHaveProperty('disabled', true))
  })
})
