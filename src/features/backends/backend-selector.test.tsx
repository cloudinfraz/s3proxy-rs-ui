// @vitest-environment jsdom

import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/control'
import { BackendSelectorPagination, useBackendSelectorPage } from './backend-selector'

const operationMocks = vi.hoisted(() => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: operationMocks.invokeOperation }))

const option = (id: string): Schema['StorageBackendOption'] => ({ id, name: id, azure_account: 'acct', auth_mode: 'managed_identity', enabled: true, revision: 1 } as Schema['StorageBackendOption'])
const page = (id: string, next: string | null) => ({ items: [option(id)], next_after_id: next, default_page_size: 100, max_page_size: 200 })

function Selector({ disabled = false }: { disabled?: boolean }) {
  const selector = useBackendSelectorPage()
  return <>
    <output aria-label="items">{selector.query.data?.items.map(item => item.id).join(',')}</output>
    <BackendSelectorPagination selector={selector} pending={selector.query.isFetching} disabled={disabled} />
  </>
}

function renderSelector(disabled = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><Selector disabled={disabled} /></QueryClientProvider>)
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('backend selector pagination', () => {
  it('pages forward and back using only server cursors', async () => {
    operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) =>
      input.parameters?.query?.after_id ? page('b2', null) : page('b1', 'cursor-2'))
    renderSelector()
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b2'))
    expect(screen.getByRole('button', { name: 'Next backend options page' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous backend options page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
  })

  it('disables Next when the server repeats an already visited cursor instead of offering a dead control', async () => {
    operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) =>
      input.parameters?.query?.after_id ? page('b2', 'cursor-2') : page('b1', 'cursor-2'))
    renderSelector()
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b1'))
    fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
    await waitFor(() => expect(screen.getByLabelText('items').textContent).toBe('b2'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next backend options page' })).toHaveProperty('disabled', true))
  })

  describe('range and order text (009 T007, FR-120)', () => {
    const many = (count: number, next: string | null) => ({ items: Array.from({ length: count }, (_, index) => option(`b${index}`)), next_after_id: next, default_page_size: 100, max_page_size: 200 })
    const paging = () => document.querySelector('.picker-paging-text')?.textContent
    const serverOrder = 'in server order (the contract does not state the order)'

    it('states the range, that the contract does not declare the order, and "more" only while a next cursor exists', async () => {
      operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) =>
        input.parameters?.query?.after_id ? many(30, null) : many(100, 'cursor-2'))
      renderSelector()
      await waitFor(() => expect(paging()).toBe(`Backends 1–100, ${serverOrder}. More on the next page.`))
      fireEvent.click(screen.getByRole('button', { name: 'Next backend options page' }))
      await waitFor(() => expect(paging()).toBe(`Backends 101–130, ${serverOrder}.`))
    })

    it('shows no range while the picker it belongs to is disabled (US2-4)', async () => {
      operationMocks.invokeOperation.mockResolvedValue(many(5, 'cursor-2'))
      renderSelector(true)
      await waitFor(() => expect(screen.getByLabelText('items').textContent).toContain('b0'))
      expect(paging()).toBe('')
    })

    it('shows no range or "more" after a failed refresh even when a cached page exists', async () => {
      operationMocks.invokeOperation.mockResolvedValueOnce(many(5, 'cursor-2')).mockRejectedValue(new Error('boom'))
      renderSelector()
      await waitFor(() => expect(paging()).toContain('More on the next page.'))
      act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
      await waitFor(() => expect(paging()).toBe(''))
    })

    it('shows no range while loading or after a failure', async () => {
      operationMocks.invokeOperation.mockImplementation(() => new Promise(() => {}))
      renderSelector()
      await waitFor(() => expect(operationMocks.invokeOperation).toHaveBeenCalled())
      expect(paging()).toBe('')
    })
  })
})
