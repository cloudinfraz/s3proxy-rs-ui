// @vitest-environment jsdom
// #263: strict recognition of the backend's pre-handler stale-CSRF refusal. Everything else keeps its old ApiError.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, requestTransport, setCsrfToken, setProtectedForbiddenHandler } from './client'
import { isStaleCsrf, STALE_CSRF_MESSAGE } from './stale-csrf'

afterEach(() => { setCsrfToken(null); setProtectedForbiddenHandler(null); vi.unstubAllGlobals() })

const reply = (body: string, status = 403, contentType = 'application/xml') => new Response(body, { status, headers: { 'content-type': contentType } })
const canonical = '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Access denied: Invalid CSRF token</Message></Error>'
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
    ['another message', reply(canonical.replace('Access denied: Invalid CSRF token', 'Other'))],
    ['a case change', reply(canonical.replace('Access denied: Invalid CSRF token', 'access denied: invalid csrf token'))],
    ['another code', reply(canonical.replace('AccessDenied', 'InvalidRequest'))],
    ['a wrapped envelope', reply(`<Outer>${canonical.replace(/<\?xml[^>]*\?>/, '')}</Outer>`)],
    ['a duplicated code', reply('<Error><Code>AccessDenied</Code><Code>X</Code><Message>Access denied: Invalid CSRF token</Message></Error>')],
    ['a nested message', reply('<Error><Code>AccessDenied</Code><Detail><Message>Access denied: Invalid CSRF token</Message></Detail></Error>')],
    ['malformed XML', reply('<Error><Code>AccessDenied</Code><Message>Access denied: Invalid CSRF token</Error>')],
    ['the bare message without the backend prefix', reply(canonical.replace('Access denied: Invalid CSRF token', 'Invalid CSRF token'))],
    ['an extra non-standard element', reply(canonical.replace('</Error>', '<Debug>x</Debug></Error>'))],
    ['a namespaced envelope', reply(canonical.replace('<Error>', '<Error xmlns="urn:other">'))],
    ['an HTML media type', reply(canonical, 403, 'text/html')],
    ['a lookalike XML media type', reply(canonical, 403, 'application/xhtml+xml')],
    ['a RequestId field', reply(canonical.replace('</Error>', '<RequestId>r</RequestId></Error>'))],
    ['a Resource field', reply(canonical.replace('</Error>', '<Resource>/admin/x</Resource></Error>'))],
    ['text/xml', reply(canonical, 403, 'text/xml')],
    ['a charset parameter', reply(canonical, 403, 'application/xml; charset=utf-8')],
    ['an attribute on a field', reply(canonical.replace('<Code>', '<Code id="1">'))],
    ['an attribute on the root', reply(canonical.replace('<Error>', '<Error a="1">'))],
    ['a missing Message', reply('<Error><Code>AccessDenied</Code></Error>')],
    ['a comment inside', reply(canonical.replace('<Code>', '<!-- x --><Code>'))],
    ['a CDATA value', reply(canonical.replace('Access denied: Invalid CSRF token', '<![CDATA[Access denied: Invalid CSRF token]]>'))],
    ['text outside the fields', reply(canonical.replace('<Code>', 'stray<Code>'))],
    ['a child element in a field', reply(canonical.replace('AccessDenied', '<b>AccessDenied</b>'))],
    ['a doctype', reply(`<!DOCTYPE Error>${canonical}`)],
    ['padded field text', reply(canonical.replace('<Code>AccessDenied', '<Code> AccessDenied'))],
    ['a JSON body', reply('{"Code":"AccessDenied","Message":"Access denied: Invalid CSRF token"}', 403, 'application/json')],
    ['a plain text body', reply(canonical, 403, 'text/plain')],
    ['status 401', reply(canonical, 401)],
    ['status 409', reply(canonical, 409)],
  ])('keeps the old ApiError for %s', async (_name, response) => {
    const error = await failure(response)
    expect(error).toBeInstanceOf(ApiError)
    expect(isStaleCsrf(error)).toBe(false)
    expect(error.message).not.toBe(STALE_CSRF_MESSAGE)
  })

  it('recognizes ordinary XML formatting whitespace between the two fields', async () => {
    const pretty = '<?xml version="1.0" encoding="UTF-8"?>\n<Error>\n  <Code>AccessDenied</Code>\n  <Message>Access denied: Invalid CSRF token</Message>\n</Error>\n'
    expect(isStaleCsrf(await failure(reply(pretty)))).toBe(true)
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
