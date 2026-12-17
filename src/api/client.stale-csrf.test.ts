// @vitest-environment jsdom
// #263: strict recognition of the backend's pre-handler stale-CSRF refusal. Everything else keeps its old ApiError.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, requestTransport, setCsrfToken, setProtectedForbiddenHandler } from './client'
import { isStaleCsrf, STALE_CSRF_MESSAGE } from './stale-csrf'

afterEach(() => { setCsrfToken(null); setProtectedForbiddenHandler(null); vi.unstubAllGlobals() })

const reply = (body: string, status = 403, contentType = 'application/xml') => new Response(body, { status, headers: { 'content-type': contentType } })
const canonical = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Invalid CSRF token</Message><RequestId>r</RequestId></Error>'
async function failure(response: Response, init: RequestInit = { method: 'DELETE' }) {
  setCsrfToken('t')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  return await requestTransport('/admin/x', init).then(() => { throw new Error('expected a failure') }, (cause: unknown) => cause as ApiError)
}

describe('stale CSRF refusal recognition', () => {
  it('recognizes only the canonical XML refusal of a mutating request, keeping status and code', async () => {
    const error = await failure(reply(canonical))
    expect(isStaleCsrf(error)).toBe(true)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 403, code: 'AccessDenied', kind: 'response', message: STALE_CSRF_MESSAGE })
  })

  it.each([
    ['another message', reply(canonical.replace('Invalid CSRF token', 'Other'))],
    ['a case change', reply(canonical.replace('Invalid CSRF token', 'invalid csrf token'))],
    ['another code', reply(canonical.replace('AccessDenied', 'InvalidRequest'))],
    ['a wrapped envelope', reply(`<Outer>${canonical.replace(/<\?xml[^>]*\?>/, '')}</Outer>`)],
    ['a duplicated code', reply('<Error><Code>AccessDenied</Code><Code>X</Code><Message>Invalid CSRF token</Message></Error>')],
    ['a nested message', reply('<Error><Code>AccessDenied</Code><Detail><Message>Invalid CSRF token</Message></Detail></Error>')],
    ['malformed XML', reply('<Error><Code>AccessDenied</Code><Message>Invalid CSRF token</Error>')],
    ['a JSON body', reply('{"Code":"AccessDenied","Message":"Invalid CSRF token"}', 403, 'application/json')],
    ['a plain text body', reply(canonical, 403, 'text/plain')],
    ['status 401', reply(canonical, 401)],
    ['status 409', reply(canonical, 409)],
  ])('keeps the old ApiError for %s', async (_name, response) => {
    const error = await failure(response)
    expect(error).toBeInstanceOf(ApiError)
    expect(isStaleCsrf(error)).toBe(false)
    expect(error.message).not.toBe(STALE_CSRF_MESSAGE)
  })

  it('does not treat a read as a CSRF refusal', async () => {
    expect(isStaleCsrf(await failure(reply(canonical), { method: 'GET' }))).toBe(false)
  })

  it('still asks for the existing session check, like any protected 403', async () => {
    const handler = vi.fn()
    setProtectedForbiddenHandler(handler)
    await failure(reply(canonical))
    expect(handler).toHaveBeenCalledOnce()
  })
})
