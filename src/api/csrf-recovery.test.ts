// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runOwned } from '../write-ownership'
import { ApiError, invalidateSession, setCsrfToken, setProtectedForbiddenHandler } from './client'
import { csrfRejectionXml, json, otherForbiddenXml, RotatingSessionServer } from '../testing/csrf-rotation.test-support'
import { getSession, invokeOperation } from './operations'

// Item 134 / #263. DELETE /admin/credentials/{access_key} is only a convenient mutating operation from the pinned contract.
let server: RotatingSessionServer
// A write replays only when its caller supplied the ownership gate, as the page hooks do.
const remove = (key: string, signal?: AbortSignal, isCurrent: () => boolean = () => true) => runOwned(isCurrent, () => invokeOperation('deleteCredential', { parameters: { path: { access_key: key } }, signal }))
const removeUngated = (key: string) => invokeOperation('deleteCredential', { parameters: { path: { access_key: key } } })
const deletions = () => server.log.filter(entry => entry.method === 'DELETE')

beforeEach(() => {
  server = new RotatingSessionServer()
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  setCsrfToken(server.current)
  server.rotateFromOtherTab()
})
afterEach(() => { setCsrfToken(null); setProtectedForbiddenHandler(null); vi.unstubAllGlobals() })

/** Holds the response of any request whose path ends with HOLD (the server has accepted it); returns the release. */
function holdResponses() {
  let release: () => void = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  const original = server.fetch
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await original(input, init)
    if (String(input).endsWith('HOLD')) await held
    return response
  }))
  return release
}

describe('CSRF recovery in the request client', () => {
  it('re-reads the session once and replays the identical request once with the new token', async () => {
    await remove('SYNTH1')
    expect(server.log.map(entry => `${entry.method} ${entry.path}`)).toEqual(['DELETE /admin/credentials/SYNTH1', 'GET /admin/session', 'DELETE /admin/credentials/SYNTH1'])
    expect(deletions().map(entry => entry.token)).toEqual(['csrf-0', server.current])
  })

  it('never reads the session while another mutation is on the wire', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    const original = server.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await original(input, init)
      // The server accepted SLOW (current token) but its response is held; the session read must wait for it.
      if (String(input).endsWith('SLOW')) await held
      return response
    }))
    setCsrfToken(server.current)
    const slow = remove('SLOW')
    await vi.waitFor(() => expect(deletions().some(entry => entry.path.endsWith('SLOW'))).toBe(true), { interval: 1 })
    // A second tab rotates the token; this tab's next write is stale while SLOW is still unanswered.
    server.rotateFromOtherTab()
    const stale = remove('A')
    await vi.waitFor(() => expect(deletions().some(entry => entry.path.endsWith('/A'))).toBe(true), { interval: 1 })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(server.sessionReads()).toHaveLength(0)
    release()
    await Promise.all([slow, stale])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().filter(entry => entry.path.endsWith('/A'))).toHaveLength(2)
  })

  it('two concurrent stale mutations share one session read and each is replayed once', async () => {
    await Promise.all([remove('A'), remove('B')])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().map(entry => entry.path).sort()).toEqual(['/admin/credentials/A', '/admin/credentials/A', '/admin/credentials/B', '/admin/credentials/B'])
    expect(deletions().filter(entry => entry.token === server.current)).toHaveLength(2)
  })

  it('a write issued while the session read is on the wire waits for it and then sends once with the new token', async () => {
    server.sessionDelay = 100
    const first = remove('A')
    await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
    const late = remove('B')
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(deletions().some(entry => entry.path.endsWith('/B'))).toBe(false)
    await Promise.all([first, late])
    expect(server.sessionReads()).toHaveLength(1)
    const lateSends = deletions().filter(entry => entry.path.endsWith('/B'))
    expect(lateSends).toHaveLength(1)
    expect(lateSends[0].token).toBe(server.current)
  })

  it('a write without an ownership gate is sent once and never replayed (ordinary 403 path)', async () => {
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await expect(removeUngated('A')).rejects.toMatchObject({ status: 403 })
    expect(deletions()).toHaveLength(1)
    expect(server.sessionReads()).toHaveLength(0)
    expect(forbidden).toHaveBeenCalledTimes(1)
  })

  it('a write issued while a read is still waiting for the wire to clear waits and uses the new token', async () => {
    const release = holdResponses()
    setCsrfToken(server.current)
    const hold = remove('HOLD')
    await vi.waitFor(() => expect(deletions()).toHaveLength(1), { interval: 1 })
    server.rotateFromOtherTab()
    const stale = remove('A')
    await vi.waitFor(() => expect(deletions()).toHaveLength(2), { interval: 1 })
    const queued = remove('Q')
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(deletions().some(entry => entry.path.endsWith('/Q'))).toBe(false)
    release()
    await Promise.all([hold, stale, queued])
    expect(server.sessionReads()).toHaveLength(1)
    expect(deletions().filter(entry => entry.path.endsWith('/Q'))).toHaveLength(1)
    expect(deletions().filter(entry => entry.path.endsWith('/Q'))[0].token).toBe(server.current)
  })

  it('a second CSRF refusal ends in the normal 403 failure: two DELETEs, one session read', async () => {
    server.forceRefusal = () => new Response(csrfRejectionXml, { status: 403, headers: { 'content-type': 'application/xml' } })
    const forbidden = vi.fn()
    setProtectedForbiddenHandler(forbidden)
    await expect(remove('A')).rejects.toMatchObject({ status: 403, code: 'AccessDenied' })
    expect(deletions()).toHaveLength(2)
    expect(server.sessionReads()).toHaveLength(1)
    // The session was just read: the shell must not rotate the token again for a second same-kind refusal.
    expect(forbidden).not.toHaveBeenCalled()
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
    await expect(request).rejects.toBeDefined()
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

  const reviewedDelete = (isCurrent: () => boolean = () => true, signal?: AbortSignal) => runOwned(isCurrent, () => invokeOperation('deleteReviewedAdminIdentity', {
    parameters: { path: { credential_id: '00000000-0000-4000-8000-000000000001' } }, body: { expected_impact_token: 'c'.repeat(64) }, signal,
  }))

  it('replays the same method, path, body and content type; only the CSRF header differs', async () => {
    await reviewedDelete()
    const [first, replay] = deletions()
    expect(deletions()).toHaveLength(2)
    expect(replay.method).toBe(first.method)
    expect(replay.path).toBe(first.path)
    expect(replay.body).toBe(JSON.stringify({ expected_impact_token: 'c'.repeat(64) }))
    expect(replay.body).toBe(first.body)
    expect(replay.contentType).toBe('application/json')
    expect(replay.contentType).toBe(first.contentType)
    expect(replay.token).not.toBe(first.token)
  })

  describe('ownership (page lifecycle)', () => {
    it('sends nothing when the owner is already gone', async () => {
      await expect(reviewedDelete(() => false)).rejects.toBeDefined()
      expect(server.log).toHaveLength(0)
    })

    it('does not replay when the owner left while the session read ran, and sends nothing afterwards', async () => {
      server.sessionDelay = 150
      let current = true
      const request = reviewedDelete(() => current)
      await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
      current = false
      await expect(request).rejects.toBeDefined()
      expect(deletions()).toHaveLength(1)
    })

    it('does not send a write queued behind a pending session read once the owner left', async () => {
      const release = holdResponses()
      setCsrfToken(server.current)
      const hold = remove('HOLD')
      await vi.waitFor(() => expect(deletions()).toHaveLength(1), { interval: 1 })
      server.rotateFromOtherTab()
      const stale = remove('A')
      await vi.waitFor(() => expect(deletions()).toHaveLength(2), { interval: 1 })
      let current = true
      const queued = reviewedDelete(() => current)
      current = false
      release()
      await Promise.all([hold, stale])
      await expect(queued).rejects.toBeDefined()
      expect(deletions().filter(entry => entry.path.includes('identities'))).toHaveLength(0)
    })
  })

  describe('session binding', () => {
    async function queueBehindPendingRead() {
      const release = holdResponses()
      setCsrfToken(server.current)
      const hold = remove('HOLD')
      await vi.waitFor(() => expect(deletions()).toHaveLength(1), { interval: 1 })
      server.rotateFromOtherTab()
      const stale = remove('A')
      await vi.waitFor(() => expect(deletions()).toHaveLength(2), { interval: 1 })
      return { release, settle: Promise.all([hold, stale].map(request => request.catch(() => undefined))), queued: remove('QUEUED') }
    }

    it('does not send a queued write when the session ended while it waited', async () => {
      const { release, settle, queued } = await queueBehindPendingRead()
      setCsrfToken(null)
      release()
      await settle
      await expect(queued).rejects.toBeDefined()
      expect(deletions().some(entry => entry.path.endsWith('QUEUED'))).toBe(false)
    })

    it('invalidates pending writes as soon as sign-out starts', async () => {
      const { release, settle, queued } = await queueBehindPendingRead()
      invalidateSession()
      release()
      await settle
      await expect(queued).rejects.toBeDefined()
      expect(deletions().some(entry => entry.path.endsWith('QUEUED'))).toBe(false)
    })
  })

  describe('one coordination for every session read', () => {
    it('a shell read and a recovery share one GET', async () => {
      server.sessionDelay = 60
      const write = remove('A')
      await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
      const shell = getSession()
      await Promise.all([shell, write])
      expect(server.sessionReads()).toHaveLength(1)
      expect(deletions()).toHaveLength(2)
    })

    it('a shell read waits for a mutation on the wire instead of rotating the token under it', async () => {
      let release: () => void = () => {}
      const held = new Promise<void>(resolve => { release = resolve })
      const original = server.fetch
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const response = await original(input, init)
        if (String(input).endsWith('SLOW')) await held
        return response
      }))
      setCsrfToken(server.current)
      const slow = remove('SLOW')
      await vi.waitFor(() => expect(deletions()).toHaveLength(1), { interval: 1 })
      const shell = getSession()
      await new Promise(resolve => setTimeout(resolve, 30))
      expect(server.sessionReads()).toHaveLength(0)
      release()
      await Promise.all([slow, shell])
      expect(server.sessionReads()).toHaveLength(1)
    })

    it('a recovery whose session read fails for a transient reason does not ask the shell to rotate again', async () => {
      server.readRoute = null
      const original = server.fetch
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input) === '/admin/session' ? new Response(null, { status: 503 }) : original(input, init)))
      const forbidden = vi.fn()
      setProtectedForbiddenHandler(forbidden)
      await expect(remove('A')).rejects.toMatchObject({ status: 403 })
      expect(forbidden).not.toHaveBeenCalled()
    })

    it('an ordinary 403 still notifies the shell exactly once', async () => {
      server.forceRefusal = () => new Response(otherForbiddenXml, { status: 403, headers: { 'content-type': 'application/xml' } })
      const forbidden = vi.fn()
      setProtectedForbiddenHandler(forbidden)
      await expect(remove('A')).rejects.toMatchObject({ status: 403 })
      expect(forbidden).toHaveBeenCalledTimes(1)
    })
  })

  describe('cancellation while waiting', () => {
    it('one caller leaves promptly on abort while the other waiter still shares the refresh', async () => {
      server.sessionDelay = 300
      const controller = new AbortController()
      const leaving = remove('A', controller.signal)
      const staying = remove('B')
      await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
      const started = Date.now()
      controller.abort()
      await expect(leaving).rejects.toBeDefined()
      expect(Date.now() - started).toBeLessThan(150)
      await staying
      expect(server.sessionReads()).toHaveLength(1)
      expect(deletions().filter(entry => entry.path.endsWith('/A'))).toHaveLength(1)
      expect(deletions().filter(entry => entry.path.endsWith('/B'))).toHaveLength(2)
    })

    it('a stalled session read ends the wait by the request timeout', async () => {
      vi.useFakeTimers()
      try {
        const original = server.fetch
        vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input) === '/admin/session' ? new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new TypeError('aborted')))) : original(input, init)))
        const outcome = remove('A').then(() => 'resolved', (cause: unknown) => cause)
        await vi.advanceTimersByTimeAsync(30_001)
        // Either the wait budget or the read's own timeout ends it, at the request timeout and never later.
        expect([403, 408]).toContain((await outcome as ApiError).status)
        expect(deletions()).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(31_000)
      } finally { vi.useRealTimers() }
    })
  })

  describe('only the canonical CSRF envelope is recognized', () => {
    const xml = (inner: string, root = 'Error') => `<?xml version="1.0" encoding="UTF-8"?><${root}>${inner}</${root}>`
    const code = '<Code>AccessDenied</Code>'
    const message = '<Message>Invalid CSRF token</Message>'
    it.each([
      ['an extra unknown child', xml(`${code}${message}<Extra>x</Extra>`), 'application/xml'],
      ['a different root element', xml(`${code}${message}`, 'Failure'), 'application/xml'],
      ['a nested Error element', xml(`<Wrapper><Error>${code}${message}</Error></Wrapper>`), 'application/xml'],
      ['a duplicated Code', xml(`${code}${code}${message}`), 'application/xml'],
      ['a message with extra words', xml(`${code}<Message>Invalid CSRF token, sign in</Message>`), 'application/xml'],
      ['a message with surrounding whitespace', xml(`${code}<Message> Invalid CSRF token </Message>`), 'application/xml'],
      ['another code', xml(`<Code>SignatureDoesNotMatch</Code>${message}`), 'application/xml'],
      ['a plain-text media type', xml(`${code}${message}`), 'text/plain'],
      ['a suffix media type', xml(`${code}${message}`), 'application/problem+xml'],
      ['a namespaced envelope', `<?xml version="1.0"?><Error xmlns="urn:other">${code}${message}</Error>`, 'application/xml'],
    ])('%s is an ordinary 403', async (_name, body, contentType) => {
      server.forceRefusal = () => new Response(body, { status: 403, headers: { 'content-type': contentType } })
      await expect(remove('A')).rejects.toMatchObject({ status: 403 })
      expect(deletions()).toHaveLength(1)
      expect(server.sessionReads()).toHaveLength(0)
    })

    it('accepts the canonical envelope with metadata, text/xml and a charset parameter', async () => {
      server.forceRefusal = () => new Response(xml(`${code}${message}<RequestId>r</RequestId><Resource>/x</Resource>`), { status: 403, headers: { 'content-type': 'text/xml; charset=utf-8' } })
      await expect(remove('A')).rejects.toMatchObject({ status: 403 })
      expect(deletions()).toHaveLength(2)
    })
  })

  describe('a replaced login session', () => {
    it('discards the old session read and never replays into the new session', async () => {
      server.sessionDelay = 100
      const request = remove('A')
      await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
      // Another login replaced the session while the read was on the wire.
      setCsrfToken('other-login-token')
      await expect(request).rejects.toBeDefined()
      expect(deletions()).toHaveLength(1)
      // The old read's token was not installed over the new session's token.
      server.current = 'other-login-token'
      await remove('NEXT')
      expect(deletions().filter(entry => entry.path.endsWith('NEXT'))[0].token).toBe('other-login-token')
    })
  })

  describe('one deadline and cleanup of abandoned reads', () => {
    it('a write that waited behind a read has only the rest of its 30 s for the send', async () => {
      vi.useFakeTimers()
      try {
        server.sessionDelay = 25_000
        const original = server.fetch
        vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => (init?.method ?? 'GET') === 'DELETE'
          ? new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new TypeError('aborted'))))
          : original(input, init)))
        const shell = getSession()
        const write = remove('A').then(() => 'resolved', (cause: unknown) => cause)
        await vi.advanceTimersByTimeAsync(25_000)
        await shell
        await vi.advanceTimersByTimeAsync(4_999)
        let settled = false
        void write.then(() => { settled = true })
        await vi.advanceTimersByTimeAsync(0)
        expect(settled).toBe(false)
        await vi.advanceTimersByTimeAsync(2)
        expect(await write).toMatchObject({ status: 408 })
      } finally { vi.useRealTimers() }
    })

    it('a cancelled shell reader aborts the shared read when nobody else waits', async () => {
      server.sessionDelay = 200
      const seen: AbortSignal[] = []
      const original = server.fetch
      vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => { if (init?.signal) seen.push(init.signal); return original(input, init) }))
      const controller = new AbortController()
      const reader = getSession(controller.signal)
      await vi.waitFor(() => expect(server.sessionReads()).toHaveLength(1), { interval: 1 })
      controller.abort()
      await expect(reader).rejects.toBeDefined()
      expect(seen.some(signal => signal.aborted)).toBe(true)
    })

    it('a pending read whose only waiter left is dropped and held writes go on without a session read', async () => {
      const release = holdResponses()
      setCsrfToken(server.current)
      const hold = remove('HOLD')
      await vi.waitFor(() => expect(deletions()).toHaveLength(1), { interval: 1 })
      server.rotateFromOtherTab()
      const controller = new AbortController()
      const stale = remove('A', controller.signal)
      await vi.waitFor(() => expect(deletions()).toHaveLength(2), { interval: 1 })
      const queued = remove('Q')
      server.current = server.log[0].token ?? ''
      controller.abort()
      await expect(stale).rejects.toBeDefined()
      release()
      await Promise.all([hold, queued])
      expect(server.sessionReads()).toHaveLength(0)
      expect(deletions().filter(entry => entry.path.endsWith('/Q'))).toHaveLength(1)
    })
  })

  describe('structurally explicit CSRF refusal', () => {
    const wrap = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>${body}`
    const ok = '<Code>AccessDenied</Code><Message>Invalid CSRF token</Message>'
    it.each([
      ['an attribute on the envelope', wrap(`<Error a="1">${ok}</Error>`)],
      ['a DOCTYPE', `<?xml version="1.0"?><!DOCTYPE Error [<!ENTITY x "y">]><Error>${ok}</Error>`],
      ['a duplicated Message', wrap(`<Error>${ok}<Message>Invalid CSRF token</Message></Error>`)],
      ['text between the elements', wrap(`<Error>stray${ok}</Error>`)],
      ['a nested element inside Message', wrap('<Error><Code>AccessDenied</Code><Message><b>Invalid CSRF token</b></Message></Error>')],
      ['a CDATA message', wrap('<Error><Code>AccessDenied</Code><Message><![CDATA[Invalid CSRF token]]></Message></Error>')],
      ['a duplicated RequestId', wrap(`<Error>${ok}<RequestId>1</RequestId><RequestId>2</RequestId></Error>`)],
    ])('%s is an ordinary 403', async (_name, body) => {
      server.forceRefusal = () => new Response(body, { status: 403, headers: { 'content-type': 'application/xml' } })
      await expect(remove('A')).rejects.toMatchObject({ status: 403 })
      expect(deletions()).toHaveLength(1)
      expect(server.sessionReads()).toHaveLength(0)
    })
  })
})
