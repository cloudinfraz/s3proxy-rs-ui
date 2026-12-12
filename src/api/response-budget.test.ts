import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, requestTransport, responseBudgetBytes, setCsrfToken } from './client'
import { operationMetadata } from './generated/operations'
import { invokeOperation } from './operations'

const json = { 'content-type': 'application/json' }
const encoder = new TextEncoder()
const invalid = { status: 502, kind: 'invalid-response', message: 'The control service returned an invalid response.' }

// A JSON string literal body of exactly `bytes` bytes: `"aaa…"`.
function payload(bytes: number) {
  return `"${'a'.repeat(bytes - 2)}"`
}

function stream(chunks: Uint8Array[], onCancel = vi.fn()) {
  let index = 0
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    const chunk = chunks[index++]
    if (chunk) controller.enqueue(chunk)
    else controller.close()
  })
  return { pull, cancel: onCancel, body: new ReadableStream<Uint8Array>({ pull, cancel: onCancel }) }
}

afterEach(() => {
  setCsrfToken(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('successful JSON response budgets', () => {
  it('documents reviewed byte budgets for ordinary and document-bearing responses', () => {
    expect(responseBudgetBytes).toEqual({ object: 2_097_152, document: 8_388_608 })
  })

  it('rejects a declared Content-Length above the budget before consuming the body', async () => {
    const source = stream([encoder.encode('{"secret":"leak"}')])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(source.body, {
      status: 200,
      headers: { ...json, 'content-length': String(responseBudgetBytes.object + 1) },
    })))

    const failure = await requestTransport('/admin/health').catch((cause: unknown) => cause)
    expect(failure).toBeInstanceOf(ApiError)
    expect(failure).toMatchObject(invalid)
    expect(String((failure as Error).message)).not.toContain('leak')
    expect(source.pull).not.toHaveBeenCalledTimes(2)
    expect(source.cancel).toHaveBeenCalledOnce()
  })

  it('cancels and rejects a chunked body without Content-Length once streamed bytes exceed the budget', async () => {
    const chunk = encoder.encode('a'.repeat(1024 * 1024))
    const source = stream([encoder.encode('"'), chunk, chunk, chunk, chunk])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(source.body, { status: 200, headers: json })))

    await expect(requestTransport('/admin/health')).rejects.toMatchObject(invalid)
    expect(source.cancel).toHaveBeenCalledOnce()
    // 1 byte + 2 MiB exceeds on the third chunk; the fourth is never pulled.
    expect(source.pull.mock.calls.length).toBeLessThanOrEqual(4)
  })

  it('does not trust a lying Content-Length smaller than the streamed body', async () => {
    const body = payload(responseBudgetBytes.object + 1)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: { ...json, 'content-length': '10' } })))
    await expect(requestTransport('/admin/health')).rejects.toMatchObject(invalid)
  })

  it.each([
    ['object', undefined],
    ['document', 'document' as const],
  ] as const)('accepts an exact-boundary %s payload and rejects one byte more', async (kind, budget) => {
    const limit = responseBudgetBytes[kind]
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(payload(limit), { status: 200, headers: json }))
      .mockResolvedValueOnce(new Response(payload(limit + 1), { status: 200, headers: json })))

    const accepted = await requestTransport('/admin/health', {}, budget)
    expect((accepted.value as string).length).toBe(limit - 2)
    await expect(requestTransport('/admin/health', {}, budget)).rejects.toMatchObject(invalid)
  })

  it('accepts an exact-boundary Content-Length declaration', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload(responseBudgetBytes.object), {
      status: 200,
      headers: { ...json, 'content-length': String(responseBudgetBytes.object) },
    })))
    await expect(requestTransport('/admin/health')).resolves.toMatchObject({ status: 200 })
  })

  it('decodes multi-byte characters split across chunks', async () => {
    const bytes = encoder.encode('{"name":"€"}')
    const split = bytes.indexOf(0xe2) + 1
    const source = stream([bytes.slice(0, split), bytes.slice(split)])
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(source.body, { status: 200, headers: json })))
    await expect(requestTransport('/admin/health')).resolves.toMatchObject({ value: { name: '€' } })
  })

  it('returns a sanitized invalid-response error for malformed JSON within budget', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"secret":"leak"', { status: 200, headers: json })))
    const failure = await requestTransport('/admin/health').catch((cause: unknown) => cause)
    expect(failure).toMatchObject(invalid)
    expect(JSON.stringify(failure)).not.toContain('leak')
  })

  it('never calls response.json() for successful payloads', async () => {
    const jsonSpy = vi.spyOn(Response.prototype, 'json')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200, headers: json })))
    await requestTransport('/admin/health')
    expect(jsonSpy).not.toHaveBeenCalled()
  })

  it('aborts a stalled body read when the caller cancels', async () => {
    const onCancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(encoder.encode('{"a"')) }, cancel: onCancel })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: json })))
    const controller = new AbortController()

    const pending = requestTransport('/admin/health', { signal: controller.signal })
    await Promise.resolve()
    controller.abort(new DOMException('query cancelled', 'AbortError'))

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(onCancel).toHaveBeenCalled())
  })

  it('times out a stalled body read after the finite 30 second budget', async () => {
    vi.useFakeTimers()
    const onCancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(encoder.encode('{"a"')) }, cancel: onCancel })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: json })))

    const pending = requestTransport('/admin/health')
    const rejection = expect(pending).rejects.toMatchObject({ status: 408, kind: 'timeout' })
    await vi.advanceTimersByTimeAsync(30_000)
    await rejection
    expect(onCancel).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('operation-selected response budgets', () => {
  it('classifies representative page/object and document-bearing operations', () => {
    for (const id of ['getAdminOverview', 'listIdentityProjectionPage', 'listAdminPolicies', 'listAdminRoles', 'listCredentials', 'getSession'] as const) {
      expect(operationMetadata[id].responseBudget, id).toBe('object')
    }
    for (const id of ['getAdminPolicy', 'createAdminPolicy', 'getAdminDirectBucketPolicy', 'getBucketPolicy', 'getRole', 'controlOpenApi', 'listPolicies'] as const) {
      expect(operationMetadata[id].responseBudget, id).toBe('document')
    }
  })

  it('applies the object budget to page operations and the document budget to document operations', async () => {
    const oversizedForObject = String(responseBudgetBytes.object + 1)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 200, headers: { ...json, 'content-length': oversizedForObject } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ openapi: '3.1.0', info: { pad: 'a'.repeat(responseBudgetBytes.object) }, paths: {} }), { status: 200, headers: json }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(invokeOperation('getAdminOverview', {})).rejects.toMatchObject(invalid)
    await expect(invokeOperation('controlOpenApi', {})).resolves.toMatchObject({ openapi: '3.1.0' })
  })
})

describe('reader cleanup and budget invariance', () => {
  it('surfaces a budget rejection even when canceling the source never settles', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(encoder.encode('"' + 'a'.repeat(responseBudgetBytes.object))) },
      cancel: () => new Promise<void>(() => {}),
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: json })))
    await expect(requestTransport('/admin/health')).rejects.toMatchObject(invalid)
  })

  it('surfaces caller cancellation even when canceling the source never settles', async () => {
    const body = new ReadableStream<Uint8Array>({ cancel: () => new Promise<void>(() => {}) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: json })))
    const controller = new AbortController()
    const pending = requestTransport('/admin/health', { signal: controller.signal })
    await Promise.resolve()
    controller.abort(new DOMException('query cancelled', 'AbortError'))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not let a declared-oversize rejection wait on canceling the body', async () => {
    const body = new ReadableStream<Uint8Array>({ cancel: () => new Promise<void>(() => {}) })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, {
      status: 200,
      headers: { ...json, 'content-length': String(responseBudgetBytes.object + 1) },
    })))
    await expect(requestTransport('/admin/health')).rejects.toMatchObject(invalid)
  })

  it('keeps the budgets immutable and fails closed to the ordinary budget for an unknown class', async () => {
    expect(Object.isFrozen(responseBudgetBytes)).toBe(true)
    expect(() => { (responseBudgetBytes as { object: number }).object = Number.MAX_SAFE_INTEGER }).toThrow()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload(responseBudgetBytes.object + 1), { status: 200, headers: json })))
    await expect(requestTransport('/admin/health', {}, 'unbounded' as never)).rejects.toMatchObject(invalid)
  })
})

describe('invalid budget classes fail closed', () => {
  const invalidClasses: Array<[string, unknown]> = [
    ['unknown string', 'unbounded'], ['empty string', ''], ['constructor', 'constructor'], ['toString', 'toString'],
    ['__proto__', '__proto__'], ['hasOwnProperty', 'hasOwnProperty'], ['valueOf', 'valueOf'], ['null', null],
    ['number', 1], ['object', { object: 1 }], ['array', ['object']], ['capitalized', 'Object'],
  ]

  it.each(invalidClasses)('applies the ordinary budget to %s at the transport boundary', async (_name, invalidClass) => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(payload(responseBudgetBytes.object), { status: 200, headers: json }))
      .mockResolvedValueOnce(new Response(payload(responseBudgetBytes.object + 1), { status: 200, headers: json }))
      .mockResolvedValueOnce(new Response('{}', { status: 200, headers: { ...json, 'content-length': String(responseBudgetBytes.object + 1) } })))
    await expect(requestTransport('/admin/health', {}, invalidClass as never)).resolves.toMatchObject({ status: 200 })
    await expect(requestTransport('/admin/health', {}, invalidClass as never)).rejects.toMatchObject(invalid)
    await expect(requestTransport('/admin/health', {}, invalidClass as never)).rejects.toMatchObject(invalid)
  })

  it('treats an omitted class (undefined) as the ordinary budget', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(payload(responseBudgetBytes.object + 1), { status: 200, headers: json })))
    await expect(requestTransport('/admin/health', {}, undefined)).rejects.toMatchObject(invalid)
  })

  it.each(invalidClasses)('invokeOperation applies the ordinary budget when metadata carries %s', async (_name, invalidClass) => {
    const metadata = operationMetadata.controlOpenApi as { responseBudget: unknown }
    const original = metadata.responseBudget
    metadata.responseBudget = invalidClass
    try {
      // Schema-valid and larger than the ordinary budget, so only the budget lookup can reject it.
      const body = JSON.stringify({ openapi: '3.1.0', info: { pad: 'a'.repeat(responseBudgetBytes.object) }, paths: {} })
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 200, headers: json })))
      await expect(invokeOperation('controlOpenApi', {})).rejects.toMatchObject(invalid)
    } finally {
      metadata.responseBudget = original
    }
  })
})
