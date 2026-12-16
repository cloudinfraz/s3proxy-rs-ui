// @vitest-environment jsdom
// Item 134 / #263: policy cleanup on a stale CSRF token (second tab rotated it). Real page, real client, mocked rotating server.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCsrfToken } from '../../api/client'
import { json, RotatingSessionServer, type LoggedRequest } from '../../testing/csrf-rotation.test-support'
import ManagedPolicies from './ManagedPolicies'
import { page, policy } from './ManagedPolicies.cleanup.fixtures'

let server: RotatingSessionServer
const rows = [1, 2, 3].map(n => policy({ id: `00000000-0000-4000-8000-00000000030${n}`, name: `SyntheticCandidate${n}` }))
const token = 'b'.repeat(64)
const deletions = () => server.log.filter(entry => entry.method === 'DELETE')

beforeEach(() => {
  server = new RotatingSessionServer()
  server.readRoute = (request: LoggedRequest) => {
    if (request.path.startsWith('/admin/ui/policies?') || request.path === '/admin/ui/policies') return json(page(rows))
    const row = rows.find(candidate => request.path.startsWith(`/admin/ui/policies/${candidate.id}`))
    if (row) return json({ policy: row, document: { Version: '2012-10-17', Statement: [] }, impact_token: token })
    return undefined
  }
  server.mutationHandler = () => json({ changed: true, deleted: true, detail: null })
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
  setCsrfToken(server.current)
  server.rotateFromOtherTab()
})
afterEach(() => { cleanup(); setCsrfToken(null); vi.unstubAllGlobals() })

describe('policy cleanup with a token rotated by a second tab', () => {
  it('replays only the refused delete once; order, count and result text are preserved', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><ManagedPolicies /></QueryClientProvider>)
    await screen.findAllByText('SyntheticCandidate1')
    fireEvent.click(screen.getByRole('button', { name: 'Select unattached on this page' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete selected (3)' }))
    const open = await screen.findByRole('alertdialog', { name: 'Delete unattached policies' })
    const confirm = within(open).getByRole('button', { name: 'Delete 3 policies' }) as HTMLButtonElement
    await waitFor(() => expect(confirm.disabled).toBe(false))
    fireEvent.click(confirm)
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    // Only the first delete met the stale token; later ones reuse the refreshed token with no extra session read.
    expect(deletions().map(entry => entry.path)).toEqual([rows[0], rows[0], rows[1], rows[2]].map(row => `/admin/ui/policies/${row.id}`))
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().map(entry => entry.token)).toEqual(['csrf-0', server.current, server.current, server.current])
  })
})
