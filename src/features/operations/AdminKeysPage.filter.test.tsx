// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminKeysPage from './AdminKeysPage'

// 009 US3 (T017): instant filter over the complete Admin API key list. No request.
const api = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: api.invoke }))

const key = (name: string) => ({ id: `id-${name}`, key_name: name, description: null, enabled: true, created_at: '2026-09-01T00:00:00Z', last_used_at: null, expires_at: null, created_by: 'test', status: 'active' })

beforeEach(() => {
  api.invoke.mockReset()
  api.invoke.mockResolvedValue([key('automation'), key('Deploy-CI'), key('backup'), key('ci-nightly')])
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(cleanup)

const rowNames = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell')[0].textContent)
const type = (value: string) => fireEvent.change(screen.getByLabelText('Filter API keys'), { target: { value } })
async function open() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminKeysPage /></QueryClientProvider>)
  await screen.findByText('automation')
}

describe('Admin keys filter', () => {
  it('lists every key unchanged before any filter is typed', async () => {
    await open()
    expect(rowNames()).toEqual(['automation', 'Deploy-CI', 'backup', 'ci-nightly'])
    expect(api.invoke).toHaveBeenCalledTimes(1)
    expect(api.invoke.mock.calls[0][0]).toBe('listAdminKeys')
  })

  it('filters by name, case-insensitively, with "x of y", and sends no request', async () => {
    await open()
    type('CI')
    expect(rowNames()).toEqual(['Deploy-CI', 'ci-nightly'])
    expect(screen.getByRole('status').textContent).toBe('2 of 4 API keys shown')
    expect(api.invoke).toHaveBeenCalledTimes(1)
  })

  it('reports no match and clears', async () => {
    await open()
    type('zzz')
    expect(screen.getByRole('status').textContent).toBe('No API keys match "zzz"')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
    await waitFor(() => expect(rowNames()).toHaveLength(4))
  })

  it('keeps the delete confirmation for a filtered key', async () => {
    await open()
    type('backup')
    fireEvent.click(screen.getByRole('button', { name: 'Delete backup' }))
    expect(screen.getByRole('alertdialog', { name: 'Delete admin key' })).toBeTruthy()
    expect(api.invoke).toHaveBeenCalledTimes(1)
  })
})
