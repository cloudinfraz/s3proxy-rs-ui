import { markStaleCsrf, STALE_CSRF_MESSAGE } from './stale-csrf'

export type ApiErrorKind = 'response' | 'transport' | 'timeout' | 'invalid-response'

export class ApiError extends Error {
  readonly status: number
  readonly code: string | null
  readonly kind: ApiErrorKind

  constructor(status: number, message: string, code: string | null = null, kind: ApiErrorKind = 'response') {
    super(message)
    this.status = status
    this.code = code
    this.kind = kind
  }
}

export function isIndeterminateMutationError(cause: unknown): cause is ApiError {
  return cause instanceof ApiError && ['transport', 'timeout', 'invalid-response'].includes(cause.kind)
}
export type ApiErrorContext = Readonly<{ path: string; method: string }>
export type ApiErrorInterceptor = (error: ApiError, context: ApiErrorContext) => void

let csrfToken: string | null = null
let protectedForbiddenHandler: (() => void) | null = null
const apiErrorInterceptors = new Set<ApiErrorInterceptor>()

const statusMessages: Readonly<Record<number, string>> = {
  400: 'The request is invalid. Review the entered values and try again.',
  403: 'The request was denied. Your session will be verified.',
  404: 'The requested resource no longer exists. Refresh and try again.',
  409: 'The resource changed. Refresh it before trying again.',
  422: 'The request contains invalid values. Review the form and try again.',
  429: 'Too many requests were made. Wait and try again.',
  500: 'The control service could not complete the request.',
  501: 'This operation is not supported.',
  503: 'The control service is temporarily unavailable. Retry the request.',
}

const safeCodes = new Set([
  'AccessDenied',
  'Conflict',
  'InvalidArgument',
  'InvalidRequest',
  'NotFound',
  'NotImplemented',
  'ServiceUnavailable',
  'SlowDown',
])

export function setCsrfToken(token: string | null) {
  csrfToken = token
}

export function hasCsrfToken() {
  return csrfToken !== null
}

export function setProtectedForbiddenHandler(handler: (() => void) | null) {
  protectedForbiddenHandler = handler
}

export function addApiErrorInterceptor(interceptor: ApiErrorInterceptor) {
  apiErrorInterceptors.add(interceptor)
  return () => { apiErrorInterceptors.delete(interceptor) }
}

function interceptApiError(error: ApiError, context: ApiErrorContext) {
  for (const interceptor of apiErrorInterceptors) {
    try { interceptor(error, context) } catch { continue }
  }
  return error
}

function safeErrorCode(response: Response, body: string): string | null {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      const value = JSON.parse(body) as { code?: unknown; Code?: unknown }
      const code = typeof value.code === 'string' ? value.code : value.Code
      return typeof code === 'string' && safeCodes.has(code) ? code : null
    } catch {
      return null
    }
  }
  if ((contentType.includes('xml') || body.trimStart().startsWith('<?xml')) && typeof DOMParser !== 'undefined') {
    const code = new DOMParser().parseFromString(body, 'application/xml').querySelector('Code')?.textContent
    return code && safeCodes.has(code) ? code : null
  }
  return null
}

async function readBoundedText(response: Response, maximumBytes = 16_384) {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let result = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) return result + decoder.decode()
    total += value.byteLength
    if (total > maximumBytes) {
      await reader.cancel()
      return ''
    }
    result += decoder.decode(value, { stream: true })
  }
}

// Strict: exactly what the backend serializes (S3ProxyError Display): content type application/xml and an Error root holding
// only the unnamespaced elements Code and Message, each a single text node, with only formatting whitespace between nodes.
// Code=AccessDenied and Message="Access denied: Invalid CSRF token". Any other structure follows the ordinary 403 path.
const isWhitespace = (node: Node) => node.nodeType === Node.TEXT_NODE && (node.nodeValue ?? '').trim() === ''
function onlyText(element: Element) {
  if (element.attributes.length > 0 || element.childNodes.length !== 1) return null
  const [text] = Array.from(element.childNodes)
  return text.nodeType === Node.TEXT_NODE ? text.nodeValue : null
}
function isStaleCsrfRefusal(response: Response, body: string) {
  const mediaType = (response.headers.get('content-type') ?? '').trim().toLowerCase()
  if (response.status !== 403 || mediaType !== 'application/xml' || typeof DOMParser === 'undefined') return false
  const document = new DOMParser().parseFromString(body, 'application/xml')
  if (document.getElementsByTagName('parsererror').length > 0) return false
  const root = document.documentElement
  if (!root || root.localName !== 'Error' || root.namespaceURI !== null || root.attributes.length > 0) return false
  // No doctype, comment or processing instruction around the root.
  if (Array.from(document.childNodes).some(node => node !== root)) return false
  const fields = new Map<string, string | null>()
  for (const node of Array.from(root.childNodes)) {
    if (isWhitespace(node)) continue
    if (node.nodeType !== Node.ELEMENT_NODE) return false
    const element = node as Element
    if (element.namespaceURI !== null || !['Code', 'Message'].includes(element.localName) || fields.has(element.localName)) return false
    fields.set(element.localName, onlyText(element))
  }
  return fields.size === 2 && fields.get('Code') === 'AccessDenied' && fields.get('Message') === 'Access denied: Invalid CSRF token'
}

async function toApiError(response: Response, mutating: boolean) {
  const body = await readBoundedText(response).catch(() => '')
  if (mutating && isStaleCsrfRefusal(response, body)) return markStaleCsrf(new ApiError(403, STALE_CSRF_MESSAGE, 'AccessDenied'))
  const code = safeErrorCode(response, body)
  const message = statusMessages[response.status] ?? `The request failed (HTTP ${response.status}).`
  return new ApiError(response.status, message, code)
}

/**
 * Reviewed byte budgets for successful JSON bodies, chosen per operation from generated metadata.
 * `object` covers ordinary objects and bounded pages; `document` covers operations whose response can
 * carry policy/trust documents or the OpenAPI document. Callers select a class, never a byte count.
 * See docs/api-response-budgets.md.
 */
export const responseBudgetBytes = Object.freeze({ object: 2 * 1024 * 1024, document: 8 * 1024 * 1024 } as const)
export type ResponseBudget = keyof typeof responseBudgetBytes

// Own-property lookup only: inherited keys ('constructor', '__proto__', ...) and non-string values
// must never select a limit, so any invalid class gets the ordinary finite budget.
function budgetLimit(budget: unknown): number {
  return typeof budget === 'string' && Object.hasOwn(responseBudgetBytes, budget)
    ? responseBudgetBytes[budget as ResponseBudget]
    : responseBudgetBytes.object
}

class ResponseTooLargeError extends Error {}

// Cancel a body or reader without waiting: a source whose cancel() never settles must not delay the
// rejection (or the abort/timeout error) the caller is waiting for.
function release(source: { cancel: () => Promise<void> } | null | undefined) {
  source?.cancel().catch(() => undefined)
}

async function readBoundedJson(response: Response, maximumBytes: number, signal: AbortSignal): Promise<unknown> {
  const declared = response.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maximumBytes) {
    release(response.body)
    throw new ResponseTooLargeError()
  }
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  // Reads race the abort signal so a stalled body cannot outlive cancellation or the request timeout.
  let onAbort = () => {}
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => { reject(abortReason(signal)) }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  aborted.catch(() => undefined)
  try {
    while (reader) {
      const { done, value } = await Promise.race([reader.read(), aborted])
      if (done) break
      total += value.byteLength
      if (total > maximumBytes) throw new ResponseTooLargeError()
      chunks.push(value)
    }
  } catch (cause) {
    release(reader)
    throw cause
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

export type TransportResponse = Readonly<{ status: number; value: unknown }>
const requestTimeoutMilliseconds = 30_000

function abortReason(signal: AbortSignal) {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

export async function requestTransport(path: string, init: RequestInit = {}, budget: ResponseBudget = 'object'): Promise<TransportResponse> {
  const method = (init.method ?? 'GET').toUpperCase()
  const context = { path, method }
  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  if (mutating && path !== '/admin/session/login') {
    if (!csrfToken) throw interceptApiError(new ApiError(403, 'The browser session has no CSRF token. Sign in again.'), context)
    headers.set('x-csrf-token', csrfToken)
  }

  const callerSignal = init.signal
  const controller = new AbortController()
  let timedOut = false
  const cancel = () => controller.abort(callerSignal ? abortReason(callerSignal) : undefined)
  if (callerSignal?.aborted) cancel()
  else callerSignal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException('The control service request timed out.', 'TimeoutError'))
  }, requestTimeoutMilliseconds)
  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
    }).catch(() => {
      if (callerSignal?.aborted) throw abortReason(callerSignal)
      if (timedOut) throw interceptApiError(new ApiError(408, 'The control service request timed out. Retry the request.', null, 'timeout'), context)
      throw interceptApiError(new ApiError(0, 'The control service could not be reached. Retry the request.', null, 'transport'), context)
    })
    if (!response.ok) {
      const error = await toApiError(response, mutating)
      if (response.status === 403 && path !== '/admin/session' && path !== '/admin/session/login') {
        protectedForbiddenHandler?.()
      }
      throw interceptApiError(error, context)
    }
    if (response.status === 204) return { status: response.status, value: undefined }
    const contentType = response.headers.get('content-type') ?? ''
    if (!/\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(contentType)) {
      await response.body?.cancel().catch(() => undefined)
      throw interceptApiError(new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response'), context)
    }
    try {
      return { status: response.status, value: await readBoundedJson(response, budgetLimit(budget), controller.signal) }
    } catch {
      if (callerSignal?.aborted) throw abortReason(callerSignal)
      if (timedOut) throw interceptApiError(new ApiError(408, 'The control service request timed out. Retry the request.', null, 'timeout'), context)
      throw interceptApiError(new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response'), context)
    }
  } finally {
    clearTimeout(timeout)
    callerSignal?.removeEventListener('abort', cancel)
  }
}
