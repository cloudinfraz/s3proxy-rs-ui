// @vitest-environment jsdom

import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/control'
import { IdentitySelectorPagination, useIdentitySelectorPage } from './identity-selector'

const operationMocks = vi.hoisted(() => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: operationMocks.invokeOperation }))

const first: Schema['IdentityProjection'] = {
  credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'FIRST', azure_account: 'first',
  access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
  enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0,
}
const second: Schema['IdentityProjection'] = { ...first, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'SECOND' }

function Selector() {
  const [selected, setSelected] = useState('')
  const [mode, setMode] = useState<'direct' | 'virtual'>('direct')
  const selector = useIdentitySelectorPage(mode, true, selected)
  return <>
    <select aria-label="Identity" value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Select identity (this page)</option>
      {selector.items.map(identity => <option key={identity.credential_id} value={identity.credential_id}>{identity.s3_access_key}</option>)}
    </select>
    <IdentitySelectorPagination selector={selector} pending={selector.query.isFetching || selector.selectedQuery.isFetching} />
    <button onClick={() => setMode(current => current === 'direct' ? 'virtual' : 'direct')}>Change mode</button>
  </>
}

function renderSelector() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><Selector /></QueryClientProvider>)
}

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('identity selector pagination', () => {
  it('keeps an off-page selection through the bounded detail operation', async () => {
    operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: { parameters?: { query?: { after_id?: string } } }) => {
      if (operationId === 'getIdentityProjection') return first
      if (operationId !== 'listIdentityProjectionPage') throw new Error(`Unexpected operation: ${operationId}`)
      const query = 'parameters' in input ? input.parameters?.query : undefined
      return query?.after_id ? { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 } : { items: [first], next_after_id: first.credential_id, default_page_size: 100, max_page_size: 200 }
    })
    renderSelector()
    const select = await screen.findByLabelText('Identity')
    await screen.findByRole('option', { name: 'FIRST' })
    fireEvent.change(select, { target: { value: first.credential_id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))

    await screen.findByRole('option', { name: 'SECOND' })
    await screen.findByRole('option', { name: 'FIRST' })
    expect(select).toHaveProperty('value', first.credential_id)
    expect(operationMocks.invokeOperation).toHaveBeenCalledWith('getIdentityProjection', expect.objectContaining({ parameters: { path: { credential_id: first.credential_id } } }))
  })

  it('resets the server cursor when the access-mode filter changes', async () => {
    operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: { parameters?: { query?: { after_id?: string; access_mode?: string } } }) => {
      if (operationId !== 'listIdentityProjectionPage') throw new Error(`Unexpected operation: ${operationId}`)
      const query = 'parameters' in input ? input.parameters?.query : undefined
      if (query?.access_mode === 'virtual') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      return query?.after_id ? { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 } : { items: [first], next_after_id: first.credential_id, default_page_size: 100, max_page_size: 200 }
    })
    renderSelector()
    await screen.findByRole('option', { name: 'FIRST' })
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findByText('Identity option page 2')
    fireEvent.click(screen.getByRole('button', { name: 'Change mode' }))

    await waitFor(() => expect(screen.getByText('Identity option page 1')).toBeTruthy())
    expect(operationMocks.invokeOperation).toHaveBeenCalledWith('listIdentityProjectionPage', expect.objectContaining({ parameters: { query: expect.objectContaining({ access_mode: 'virtual', after_id: undefined }) } }))
  })

  it('ignores a late page response for a superseded access-mode filter', async () => {
    let releaseDirect: (page: unknown) => void = () => {}
    const directPage = new Promise(resolve => { releaseDirect = resolve })
    operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: { parameters?: { query?: { access_mode?: string } } }) => {
      if (operationId !== 'listIdentityProjectionPage') throw new Error(`Unexpected operation: ${operationId}`)
      if (input.parameters?.query?.access_mode === 'virtual') return { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      return directPage
    })
    renderSelector()
    await waitFor(() => expect(operationMocks.invokeOperation).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'Change mode' }))
    await screen.findByRole('option', { name: 'SECOND' })
    releaseDirect({ items: [first], next_after_id: null, default_page_size: 100, max_page_size: 200 })
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(screen.queryByRole('option', { name: 'FIRST' })).toBeNull()
    expect(screen.getByRole('option', { name: 'SECOND' })).toBeTruthy()
  })

  it('does not surface a stale detail response after the selection changes', async () => {
    const third: Schema['IdentityProjection'] = { ...first, credential_id: '33333333-3333-4333-8333-333333333333', s3_access_key: 'THIRD' }
    let releaseThird: (identity: unknown) => void = () => {}
    const thirdDetail = new Promise(resolve => { releaseThird = resolve })
    operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: { parameters?: { path?: { credential_id?: string } } }) => {
      if (operationId === 'listIdentityProjectionPage') return { items: [first], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      if (operationId !== 'getIdentityProjection') throw new Error(`Unexpected operation: ${operationId}`)
      return input.parameters?.path?.credential_id === third.credential_id ? thirdDetail : second
    })
    function Harness() {
      const [selected, setSelected] = useState(third.credential_id)
      const selector = useIdentitySelectorPage('direct', true, selected)
      return <>
        <button onClick={() => setSelected(second.credential_id)}>Select second</button>
        <ul>{selector.items.map(identity => <li key={identity.credential_id}>{identity.s3_access_key}</li>)}</ul>
      </>
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
    await screen.findByText('FIRST')
    fireEvent.click(screen.getByRole('button', { name: 'Select second' }))
    await screen.findByText('SECOND')
    releaseThird(third)
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(screen.queryByText('THIRD')).toBeNull()
    expect(screen.getByText('SECOND')).toBeTruthy()
  })

  it('forwards an abort signal on page and detail requests', async () => {
    operationMocks.invokeOperation.mockImplementation(async (operationId: string) => operationId === 'getIdentityProjection'
      ? second
      : { items: [first], next_after_id: null, default_page_size: 100, max_page_size: 200 })
    function Harness() {
      const selector = useIdentitySelectorPage('direct', true, second.credential_id)
      return <span>{selector.items.length} identities</span>
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>)
    await screen.findByText('2 identities')

    for (const operationId of ['listIdentityProjectionPage', 'getIdentityProjection']) {
      expect(operationMocks.invokeOperation).toHaveBeenCalledWith(operationId, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    }
  })

  describe('range, order and more text (009 T007, FR-120)', () => {
    const pageOf = (count: number, next: string | null) => ({ items: Array.from({ length: count }, (_, index) => ({ ...first, credential_id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, s3_access_key: `KEY${index}` })), next_after_id: next, default_page_size: 100, max_page_size: 200 })
    const paging = () => document.querySelector('.picker-paging-text')?.textContent

    it('states range, the declared id order and "more" on the first page, a middle page and the last page', async () => {
      operationMocks.invokeOperation.mockImplementation(async (_op: string, input: { parameters?: { query?: { after_id?: string } } }) => {
        const after = input.parameters?.query?.after_id
        return after === 'c3' ? pageOf(40, null) : after === 'c2' ? pageOf(100, 'c3') : after === 'c1' ? pageOf(100, 'c2') : pageOf(100, 'c1')
      })
      renderSelector()
      await waitFor(() => expect(paging()).toBe('Identities 1–100, ordered by id (not by access key). More on the next page.'))
      fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
      await waitFor(() => expect(paging()).toBe('Identities 101–200, ordered by id (not by access key). More on the next page.'))
      fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
      await waitFor(() => expect(paging()).toBe('Identities 201–300, ordered by id (not by access key). More on the next page.'))
      fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
      await waitFor(() => expect(paging()).toBe('Identities 301–340, ordered by id (not by access key).'))
    })

    it('shows no range while the page is loading', async () => {
      operationMocks.invokeOperation.mockImplementation(() => new Promise(() => {}))
      renderSelector()
      await waitFor(() => expect(operationMocks.invokeOperation).toHaveBeenCalled())
      expect(paging()).toBe('')
    })

    it('shows no range or "more" after a failed refresh even when a cached page exists', async () => {
      operationMocks.invokeOperation.mockResolvedValueOnce(pageOf(5, 'c1')).mockRejectedValue(new Error('boom'))
      renderSelector()
      await waitFor(() => expect(paging()).toContain('More on the next page.'))
      act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
      await waitFor(() => expect(paging()).toBe(''))
    })

    it('shows no range when the page failed', async () => {
      operationMocks.invokeOperation.mockRejectedValue(new Error('boom'))
      renderSelector()
      await waitFor(() => expect(operationMocks.invokeOperation).toHaveBeenCalled())
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(paging()).toBe('')
    })
  })
})
