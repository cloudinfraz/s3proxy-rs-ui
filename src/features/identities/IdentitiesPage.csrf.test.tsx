// @vitest-environment jsdom
// Item 134 / #263: the backend rotates the browser CSRF token on every session read, so a second tab makes the
// first tab's token stale. A stale-token mutation is refused with 403 "Invalid CSRF token" before any handler
// runs. These tests render the real page and the real client against a mocked server that rotates the token.
// Characterization cases (3, 6) pass on the old code too; the recovery cases (1, 2, 4, 5) describe the new behavior.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCsrfToken, setProtectedForbiddenHandler } from '../../api/client'
import { csrfRejectionXml, json, otherForbiddenXml, RotatingSessionServer, type LoggedRequest } from '../../testing/csrf-rotation.test-support'
import { active, id, identityRow, reviewOf } from './IdentitiesPage.cleanup.fixtures'
import IdentitiesPage from './IdentitiesPage'

let server: RotatingSessionServer
const rows = [1, 2, 3].map(n => identityRow(n))
const deletions = () => server.log.filter(entry => entry.method === 'DELETE')

beforeEach(() => {
  server = new RotatingSessionServer()
  server.readRoute = (request: LoggedRequest) => {
    if (request.path.startsWith('/admin/ui/identity-pages')) return json({ items: [...rows, active(30)], next_after_id: null, default_page_size: 100, max_page_size: 200 })
    const review = /\/admin\/ui\/identities\/([^/]+)\/deletion-review/.exec(request.path)
    if (review) return json(reviewOf(rows.find(row => row.credential_id === review[1]) ?? rows[0], { impact_token: 'a'.repeat(64) }))
    if (request.path.startsWith('/admin/ui/identities/cleanup-summary')) return json({ unmapped_virtual_count: 0, truncated: false, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z' })
    if (request.path.startsWith('/admin/ui/backend-options') || request.path.startsWith('/admin/ui/backends')) return json({ items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 })
    if (request.path.startsWith('/admin/capabilities')) return json({})
    return undefined
  }
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
  // The tab under test read the session once and holds that token; then a second tab rotates it.
  setCsrfToken(server.current)
})
afterEach(() => { cleanup(); setCsrfToken(null); setProtectedForbiddenHandler(null); vi.unstubAllGlobals() })

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/']}><IdentitiesPage /></MemoryRouter></QueryClientProvider>)
}

async function runCleanup(keys: string[]) {
  renderPage()
  await screen.findAllByText(keys[0])
  for (const key of keys) fireEvent.click(screen.getByRole('checkbox', { name: `Select ${key} for cleanup` }))
  fireEvent.click(await screen.findByRole('button', { name: `Delete selected (${keys.length})`, hidden: true }))
  const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
  const confirm = within(open).getByRole('button', { name: `Delete ${keys.length} identities` }) as HTMLButtonElement
  await waitFor(() => expect(confirm.disabled).toBe(false))
  fireEvent.click(confirm)
  return open
}


const ids = () => deletions().map(entry => entry.path)

describe('CSRF token rotation by a second tab (identity cleanup page)', () => {
  it('(1) stale token: re-reads the session once, replays the same DELETE once with the new token, user sees success', async () => {
    server.rotateFromOtherTab()
    await runCleanup(['KEY001'])
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    expect(deletions()).toHaveLength(2)
    expect(ids()[0]).toBe(ids()[1])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions()[0].token).toBe('csrf-0')
    expect(deletions()[1].token).toBe(server.current)
    expect(deletions()[1].token).not.toBe('csrf-0')
  })

  it('(2) a second refusal after the replay shows the normal failure and sends no third request', async () => {
    server.forceRefusal = () => new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    await runCleanup(['KEY001'])
    await screen.findByText('0 deleted, 1 failed, 0 need verification.')
    expect(deletions()).toHaveLength(2)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(deletions()).toHaveLength(2)
    expect(server.sessionReads()).toHaveLength(1)
    expect(screen.queryByText('1 deleted, 0 failed, 0 need verification.')).toBeNull()
  })

  it('(3) a 403 that is not the CSRF body is not replayed', async () => {
    server.forceRefusal = () => new Response(otherForbiddenXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await runCleanup(['KEY001'])
    await waitFor(() => expect(forbidden).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads().length).toBe(0)
    expect(screen.queryByText('1 deleted, 0 failed, 0 need verification.')).toBeNull()
  })

  it.each([
    ['an unparsable 403 body', () => new Response('not xml at all', { status: 403 })],
    ['a JSON 403 body naming the CSRF message', () => json({ Code: 'AccessDenied', Message: 'Invalid CSRF token' }, 403)],
  ])('(3) %s is a normal 403 with no replay', async (_name, refusal) => {
    server.forceRefusal = refusal
    await runCleanup(['KEY001'])
    await new Promise(resolve => setTimeout(resolve, 80))
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads().length).toBe(0)
  })

  it('(5) batch: one item with a stale token is replayed once; order, count and result text are preserved', async () => {
    // KEY002 is the only request that meets a stale token: the server rotates right before it is processed.
    let seen = 0
    const original = server.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'DELETE') { seen += 1; if (seen === 2 && server.sessionReads().length === 0) server.rotateFromOtherTab() }
      return original(input, init)
    }))
    await runCleanup(['KEY001', 'KEY002', 'KEY003'])
    await screen.findByText('3 deleted, 0 failed, 0 need verification.')
    // J then I style: KEY001 ok, KEY002 refused then replayed, KEY003 uses the refreshed token with no extra read.
    expect(ids()).toEqual([`/admin/ui/identities/${id(1)}`, `/admin/ui/identities/${id(2)}`, `/admin/ui/identities/${id(2)}`, `/admin/ui/identities/${id(3)}`])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().map(entry => entry.token)).toEqual(['csrf-0', 'csrf-0', server.current, server.current])
  })

  it.each([
    ['409', () => json({ Code: 'Conflict' }, 409), '0 deleted, 1 failed, 0 need verification.', 'KEY001: changed since review, not deleted'],
    ['404', () => json({ Code: 'NotFound' }, 404), '1 deleted, 0 failed, 0 need verification.', null],
    ['500', () => json({}, 500), '0 deleted, 1 failed, 0 need verification.', 'KEY001: deletion failed'],
    ['network error', () => { throw new TypeError('offline') }, '0 deleted, 0 failed, 1 need verification.', 'KEY001: deletion outcome needs verification'],
  ])('(6) %s is shown as before and never replayed or followed by a session read', async (_name, outcome, result, failure) => {
    server.rotateFromOtherTab()
    setCsrfToken(server.current)
    server.mutationHandler = outcome
    await runCleanup(['KEY001'])
    await screen.findByText(result)
    if (failure) await screen.findByText(failure)
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads()).toHaveLength(0)
  })

  it('replay keeps the same request: method, path, body with the review token, content type', async () => {
    server.rotateFromOtherTab()
    await runCleanup(['KEY001'])
    await screen.findByText('1 deleted, 0 failed, 0 need verification.')
    const [first, replay] = deletions()
    expect(replay).toMatchObject({ method: 'DELETE', path: first.path, body: JSON.stringify({ expected_impact_token: 'a'.repeat(64) }), contentType: 'application/json' })
    expect(replay.body).toBe(first.body)
    expect(replay.token).not.toBe(first.token)
  })

  it('leaving the page during the session read sends no replay and no later item', async () => {
    server.rotateFromOtherTab()
    server.sessionDelay = 150
    const view = await runCleanup(['KEY001', 'KEY002', 'KEY003']).then(() => undefined)
    await waitFor(() => expect(server.sessionReads()).toHaveLength(1))
    cleanup()
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(deletions()).toHaveLength(1)
    expect(view).toBeUndefined()
  })

  it('leaving the page after the first item finished sends nothing further', async () => {
    server.rotateFromOtherTab()
    setCsrfToken(server.current)
    let held: () => void = () => {}
    const gate = new Promise<void>(resolve => { held = resolve })
    const original = server.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await original(input, init)
      if ((init?.method ?? 'GET') === 'DELETE') await gate
      return response
    }))
    await runCleanup(['KEY001', 'KEY002', 'KEY003'])
    await waitFor(() => expect(deletions()).toHaveLength(1))
    cleanup()
    held()
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(deletions()).toHaveLength(1)
  })

  describe('single identity delete (opted-in write)', () => {
    it('stale token: one session read, one replay of the same DELETE, the dialog closes', async () => {
      server.rotateFromOtherTab()
      renderPage()
      const open = await screen.findByRole('button', { name: 'Delete KEY001' })
      fireEvent.click(open)
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete KEY001' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(deletions().map(entry => entry.path)).toEqual(['/admin/credentials/KEY001', '/admin/credentials/KEY001'])
      expect(server.sessionReads()).toHaveLength(1)
      expect(deletions()[1].token).toBe(server.current)
    })

    it('leaving the page during the session read sends no replay', async () => {
      server.rotateFromOtherTab()
      server.sessionDelay = 150
      renderPage()
      fireEvent.click(await screen.findByRole('button', { name: 'Delete KEY001' }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete KEY001' }))
      await waitFor(() => expect(server.sessionReads()).toHaveLength(1))
      cleanup()
      await new Promise(resolve => setTimeout(resolve, 400))
      expect(deletions()).toHaveLength(1)
    })
  })
})
