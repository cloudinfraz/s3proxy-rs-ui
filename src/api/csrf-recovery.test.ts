// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setCsrfToken, setProtectedForbiddenHandler } from './client'
import { csrfRejectionXml, json, otherForbiddenXml, RotatingSessionServer } from '../testing/csrf-rotation.test-support'
import { invokeOperation } from './operations'

// Item 134 / #263. DELETE /admin/credentials/{access_key} is only a convenient mutating operation from the pinned contract.
let server: RotatingSessionServer
const remove = (key: string, signal?: AbortSignal) => invokeOperation('deleteCredential', { parameters: { path: { access_key: key } }, signal })
const deletions = () => server.log.filter(entry => entry.method === 'DELETE')

beforeEach(() => {
  server = new RotatingSessionServer()
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  setCsrfToken(server.current)
  server.rotateFromOtherTab()
})
afterEach(() => { setCsrfToken(null); setProtectedForbiddenHandler(null); vi.unstubAllGlobals() })

describe('CSRF recovery in the request client', () => {
  it('re-reads the session once and replays the identical request once with the new token', async () => {
    await remove('SYNTH1')
    expect(server.log.map(entry => `${entry.method} ${entry.path}`)).toEqual(['DELETE /admin/credentials/SYNTH1', 'GET /admin/session', 'DELETE /admin/credentials/SYNTH1'])
    expect(deletions().map(entry => entry.token)).toEqual(['csrf-0', server.current])
  })

  it('shares one session read between concurrent stale mutations and never reads while a mutation is in flight', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const original = server.fetch
    let slowSeen = false
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await original(input, init)
      // The third mutation is accepted by the server but its response is held; the session read must wait for it.
      if (String(input).endsWith('SLOW') && !slowSeen) { slowSeen = true; await held }
      return response
    }))
    const stale = [remove('A'), remove('B')]
    await vi.waitFor(() => expect(deletions().length).toBeGreaterThanOrEqual(2))
    // A mutation sent with the current token is on the wire; the recovery must wait for it.
    server.current = 'csrf-0'
    const slow = remove('SLOW')
    await vi.waitFor(() => expect(deletions().some(entry => entry.path.endsWith('SLOW'))).toBe(true))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(server.sessionReads()).toHaveLength(0)
    release()
    await Promise.all([...stale, slow])
    expect(server.sessionReads()).toHaveLength(1)
  })

  it('two concurrent stale mutations share one session read and each is replayed once', async () => {
    await Promise.all([remove('A'), remove('B')])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().map(entry => entry.path).sort()).toEqual(['/admin/credentials/A', '/admin/credentials/A', '/admin/credentials/B', '/admin/credentials/B'])
    expect(deletions().filter(entry => entry.token === server.current)).toHaveLength(2)
  })

  it('a mutation started while a recovery is pending waits and uses the new token (one session read)', async () => {
    server.sessionDelay = 150
    const first = remove('A')
    await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1))
    const late = remove('B')
    await Promise.all([first, late])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().filter(entry => entry.path.endsWith('/B'))).toHaveLength(1)
    expect(deletions().filter(entry => entry.path.endsWith('/B'))[0].token).toBe(server.current)
  })

  it('a second CSRF refusal ends in the normal 403 failure: two DELETEs, one session read', async () => {
    server.forceRefusal = () => new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await expect(remove('A')).rejects.toMatchObject({ status: 403, code: 'AccessDenied' })
    expect(deletions()).toHaveLength(2)
    expect(server.sessionReads()).toHaveLength(1)
    expect(forbidden).toHaveBeenCalledTimes(1)
  })

  it('a CSRF refusal that is recovered does not trigger the protected-forbidden handler', async () => {
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await remove('A')
    expect(forbidden).not.toHaveBeenCalled()
  })

  it('does not replay when the session can no longer be read; the original 403 follows the normal path', async () => {
    server.sessionExpired = true
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await expect(remove('A')).rejects.toMatchObject({ status: 403 })
    expect(deletions()).toHaveLength(1)
    expect(forbidden).toHaveBeenCalledTimes(1)
  })

  it('does not replay when the session ended while the recovery ran', async () => {
    server.sessionDelay = 150
    const request = remove('A')
    await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1))
    setCsrfToken(null)
    await expect(request).rejects.toBeInstanceOf(ApiError)
    expect(deletions()).toHaveLength(1)
  })

  it('does not replay after the caller aborted', async () => {
    server.sessionDelay = 150
    const controller = new AbortController()
    const request = remove('A', controller.signal)
    await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1))
    controller.abort()
    await expect(request).rejects.toBeDefined()
    expect(deletions()).toHaveLength(1)
  })

  it.each([
    ['another 403 message', () => new Response(otherForbiddenXml, { status: 403, headers: { 'content-type': 'application/xml' } })],
    ['unparsable 403', () => new Response('<Error><Code>', { status: 403, headers: { 'content-type': 'application/xml' } })],
    ['JSON 403 with the CSRF words', () => json({ Code: 'AccessDenied', Message: 'Invalid CSRF token' }, 403)],
    ['empty 403', () => new Response(null, { status: 403 })],
  ])('%s: normal 403, no session read, no replay', async (_name, refusal) => {
    server.forceRefusal = refusal
    await expect(remove('A')).rejects.toMatchObject({ status: 403 })
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads()).toHaveLength(0)
  })

  it.each([
    [409, 'Conflict'], [404, 'NotFound'], [500, null],
  ])('status %i is unchanged: one request, no session read', async (status, code) => {
    server.mutationHandler = () => json(code ? { Code: code } : {}, status)
    setCsrfToken(server.current)
    await expect(remove('A')).rejects.toMatchObject({ status })
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads()).toHaveLength(0)
  })

  it('204 succeeds with one request, and a network failure is not retried', async () => {
    setCsrfToken(server.current)
    await remove('A')
    expect(deletions()).toHaveLength(1)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(remove('B')).rejects.toMatchObject({ status: 0, kind: 'transport' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('GET requests never recover: a stale-token style 403 on a read is a normal 403', async () => {
    server.readRoute = () => new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    await expect(invokeOperation('getCredential', { parameters: { path: { access_key: 'A' } } })).rejects.toMatchObject({ status: 403 })
    expect(server.log).toHaveLength(1)
  })

  it('never exposes the token in an error or message', async () => {
    server.forceRefusal = () => new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    const error = await remove('A').then(() => null, (cause: unknown) => cause as ApiError)
    expect(error).toBeInstanceOf(ApiError)
    expect(JSON.stringify([error?.message, error?.code])).not.toContain('csrf-')
  })
})
