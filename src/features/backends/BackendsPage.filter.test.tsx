// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useQuery } from '@tanstack/react-query'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import BackendsPage from './BackendsPage'

// 009 US3 (T017): instant filter over the complete, already loaded backend list. No request.
vi.mock('@tanstack/react-query', async importOriginal => ({
  ...await importOriginal<typeof import('@tanstack/react-query')>(),
  useQuery: vi.fn(),
  useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
}))
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

const make = (name: string, azure_account: string): Schema['StorageBackendProjection'] => ({
  id: `id-${name}`, name, azure_account, auth_mode: 'managed_identity', managed_identity_client_id: null, user_delegation_sas_enabled: true,
  has_secret_ref: false, region_label: null, enabled: true, credential_default_count: 0, virtual_bucket_count: 0, impact_token: 'token',
})
const list = [make('archive', 'eastarchive'), make('logs', 'logsacct'), make('East-cold', 'coldacct'), make('hot', 'hotacct')]
const capabilities = { backend_routing_enabled: true, usable_registry_auth_modes: ['managed_identity'] }

beforeEach(() => {
  vi.mocked(invokeOperation).mockReset()
  vi.mocked(useQuery).mockImplementation(options => {
    const key = (options as { queryKey: readonly unknown[] }).queryKey
    const base = { isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn() }
    return (key[1] === 'backends' ? { ...base, data: list } : { ...base, data: capabilities }) as never
  })
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(cleanup)

const rowNames = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell')[0].textContent)
const type = (value: string) => fireEvent.change(screen.getByLabelText('Filter backends'), { target: { value } })

describe('Azure backends filter', () => {
  it('shows every backend, unchanged, before any filter is typed', () => {
    render(<BackendsPage />)
    expect(rowNames()).toEqual(['archive', 'logs', 'East-cold', 'hot'])
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('filters by name or Azure account, case-insensitively, and sends no request', () => {
    render(<BackendsPage />)
    type('east')
    expect(rowNames()).toEqual(['archive', 'East-cold'])
    expect(screen.getByRole('status').textContent).toBe('2 of 4 backends shown')
    expect(invokeOperation).not.toHaveBeenCalled()
  })

  it('reports no match and restores every row when cleared', () => {
    render(<BackendsPage />)
    type('zzz')
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('No backends match "zzz"')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
    expect(rowNames()).toHaveLength(4)
  })

  it('keeps row actions working on a filtered row', () => {
    render(<BackendsPage />)
    type('hot')
    fireEvent.click(screen.getByRole('button', { name: 'View hot' }))
    expect(screen.getByRole('dialog', { name: 'Backend details' })).toBeTruthy()
  })
})
