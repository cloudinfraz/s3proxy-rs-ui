// @vitest-environment jsdom
// #263: a stale CSRF token (another tab read the session, so the backend rotated it) refuses the write before any handler runs.
// Real Shell, real page, real request client; only fetch is replaced by a mocked server that rotates the token on GET /admin/session.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCsrfToken } from '../../api/client'
import { STALE_CSRF_MESSAGE } from '../../api/stale-csrf'
import Shell from '../shell/Shell'
import { SessionRevocationProvider } from '../shell/revocation'
import AdminKeysPage from './AdminKeysPage'

const csrfBody = (message: string, code = 'AccessDenied') => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`
const key = { id: '00000000-0000-4000-8000-000000000001', key_name: 'synthetic-key', enabled: true, status: 'active', created_at: '2026-01-01T00:00:00Z', created_by: null, description: null, expires_at: null, last_used_at: null }

type Refusal = { status: number; contentType: string; body: string } | null
let rotation = 0
let log: string[] = []
let refusal: Refusal = null
let deleteStatus = 204
const currentToken = () => `token-${rotation}`

function server(input: RequestInfo | URL, init?: RequestInit) {
  const path = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  log.push(`${method} ${path}`)
  const json = (value: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }))
  if (path === '/admin/session') { rotation += 1; return json({ authenticated: true, csrf_token: currentToken(), expires_at: '2030-01-01T00:00:00Z' }) }
  if (path === '/admin/capabilities') return json({ plane: 'test' })
  if (path === '/admin/api-keys' && method === 'GET') return json([key])
  if (path === `/admin/api-keys/${key.key_name}` && method === 'DELETE') {
    const sent = new Headers(init?.headers).get('x-csrf-token')
    if (sent !== currentToken()) {
      const r = refusal ?? { status: 403, contentType: 'application/xml', body: csrfBody('Access denied: Invalid CSRF token') }
      return Promise.resolve(new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType } }))
    }
    return Promise.resolve(deleteStatus === 204 ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ error: 'x' }), { status: deleteStatus, headers: { 'content-type': 'application/json' } }))
  }
  return Promise.reject(new Error(`unexpected ${method} ${path}`))
}

const deletes = () => log.filter(line => line.startsWith('DELETE'))
const sessionReads = () => log.filter(line => line === 'GET /admin/session')

beforeEach(() => {
  rotation = 0; log = []; refusal = null; deleteStatus = 204
  vi.stubGlobal('fetch', vi.fn(server))
  window.sessionStorage.clear()
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); setCsrfToken(null); vi.unstubAllGlobals() })

async function openDelete() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionRevocationProvider><MemoryRouter initialEntries={['/keys']}><Routes>
        <Route path="/" element={<Shell />}><Route path="keys" element={<AdminKeysPage />} /></Route>
      </Routes></MemoryRouter></SessionRevocationProvider>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: `Delete ${key.key_name}` }, { timeout: 5000 }))
  return await screen.findByRole('alertdialog', {}, { timeout: 5000 })
}
const confirm = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole('button', { name: `Delete ${key.key_name}` }))
const otherTab = () => { rotation += 1 } // another tab's GET /admin/session rotated the token

vi.setConfig({ testTimeout: 20_000 })

describe('stale CSRF token on an admin write', () => {
  it('shows one clear message, sends the write once, and the next click succeeds after the existing session re-check', async () => {
    const dialog = await openDelete()
    otherTab()
    confirm(dialog)
    const alert = await within(dialog).findByRole('alert', {}, { timeout: 5000 })
    expect(alert.textContent).toBe(STALE_CSRF_MESSAGE)
    expect(deletes()).toHaveLength(1)
    await waitFor(() => expect(sessionReads()).toHaveLength(2), { timeout: 5000 }) // the existing Shell re-check, nothing more
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(deletes()).toHaveLength(1)
    expect(sessionReads()).toHaveLength(2)
    confirm(dialog)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deletes()).toHaveLength(2)
  })

  it.each([
    ['the bare message without the backend prefix', { status: 403, contentType: 'application/xml', body: csrfBody('Invalid CSRF token') }],
    ['a RequestId field', { status: 403, contentType: 'application/xml', body: csrfBody('Access denied: Invalid CSRF token').replace('</Error>', '<RequestId>r1</RequestId></Error>') }],
    ['a different message', { status: 403, contentType: 'application/xml', body: csrfBody('Access denied') }],
    ['a different code', { status: 403, contentType: 'application/xml', body: csrfBody('Access denied: Invalid CSRF token', 'SignatureDoesNotMatch') }],
    ['a message with extra text', { status: 403, contentType: 'application/xml', body: csrfBody('Access denied: Invalid CSRF token, retry') }],
    ['a non-XML body', { status: 403, contentType: 'text/plain', body: 'Access denied: Invalid CSRF token' }],
    ['a JSON body', { status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'AccessDenied', message: 'Access denied: Invalid CSRF token' }) }],
    ['a non-canonical root', { status: 403, contentType: 'application/xml', body: '<Wrapper><Error><Code>AccessDenied</Code><Message>Access denied: Invalid CSRF token</Message></Error></Wrapper>' }],
    ['malformed XML', { status: 403, contentType: 'application/xml', body: '<Error><Code>AccessDenied</Code><Message>Access denied: Invalid CSRF token</Error>' }],
  ] as const)('keeps the old generic text for %s', async (_name, response) => {
    refusal = response
    const dialog = await openDelete()
    otherTab()
    confirm(dialog)
    expect((await within(dialog).findByRole('alert', {}, { timeout: 5000 })).textContent).toBe('Admin key update failed (HTTP 403)')
    expect(deletes()).toHaveLength(1)
  })

  it.each([
    [409, 'Admin key update failed (HTTP 409)'],
    [404, 'Admin key update failed (HTTP 404)'],
  ])('keeps the old text for HTTP %i', async (status, text) => {
    deleteStatus = status
    const dialog = await openDelete()
    confirm(dialog)
    expect((await within(dialog).findByRole('alert', {}, { timeout: 5000 })).textContent).toBe(text)
  })

  it('keeps the old text for a network failure', async () => {
    const dialog = await openDelete()
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith('/admin/api-keys/') ? Promise.reject(new TypeError('offline')) : server(input, init)))
    confirm(dialog)
    expect((await within(dialog).findByRole('alert', {}, { timeout: 5000 })).textContent).toBe('Admin key update failed (HTTP 0)')
  })

  it('deletes normally with a current token', async () => {
    const dialog = await openDelete()
    confirm(dialog)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deletes()).toHaveLength(1)
  })
})
