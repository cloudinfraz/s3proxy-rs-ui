import { currentOwnership } from '../write-ownership'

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

// Incremented whenever the session token is cleared (sign-out, termination), so a pending CSRF recovery
// can tell the session it started in has ended and must not replay.
let sessionEpoch = 0

export function setCsrfToken(token: string | null) {
  if (token === null) sessionEpoch += 1
  csrfToken = token
}

/** Ends the current session for every pending write at once (sign-out has started); nothing queued may be sent afterwards. */
export function invalidateSession() {
  sessionEpoch += 1
}

/** Installs a token read from the session endpoint only while the session it was read in is still current. */
export function installSessionToken(token: string, readEpoch: number) {
  if (readEpoch !== sessionEpoch) return false
  csrfToken = token
  return true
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

/**
 * The backend refuses a stale browser CSRF token before any handler runs with its canonical S3-style error:
 * media type application/xml (or text/xml), root <Error> with exactly one <Code>AccessDenied</Code> and one
 * <Message>Invalid CSRF token</Message> as direct children (plus the usual RequestId/Resource/HostId
 * metadata). Anything else, however similar, is an ordinary 403.
 */
const envelopeMetadata = new Set(['RequestId', 'Resource', 'HostId'])
function isCsrfRejectionBody(response: Response, body: string): boolean {
  if (response.status !== 403 || typeof DOMParser === 'undefined') return false
  const mediaType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (mediaType !== 'application/xml' && mediaType !== 'text/xml') return false
  try {
    const document = new DOMParser().parseFromString(body, 'application/xml')
    const root = document.documentElement
    if (document.querySelector('parsererror') || root.localName !== 'Error' || root.namespaceURI) return false
    const children = Array.from(root.children)
    if (children.some(child => child.namespaceURI || (!['Code', 'Message'].includes(child.localName) && !envelopeMetadata.has(child.localName)))) return false
    const codes = children.filter(child => child.localName === 'Code')
    const messages = children.filter(child => child.localName === 'Message')
    return codes.length === 1 && messages.length === 1 && codes[0].textContent === 'AccessDenied' && messages[0].textContent === 'Invalid CSRF token'
  } catch {
    return false
  }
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

// Errors recognized as the stale-CSRF refusal. Kept outside ApiError so the public type is unchanged.
const csrfRejections = new WeakSet<ApiError>()

async function toApiError(response: Response) {
  const body = await readBoundedText(response).catch(() => '')
  const code = safeErrorCode(response, body)
  const message = statusMessages[response.status] ?? `The request failed (HTTP ${response.status}).`
  const error = new ApiError(response.status, message, code)
  if (isCsrfRejectionBody(response, body)) csrfRejections.add(error)
  return error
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

/** The raw session read; registered by the operations module so the client needs no import of it. */
export type SessionReader = () => Promise<{ authenticated: boolean; csrf_token?: string }>
let sessionReader: SessionReader | null = null

export function setSessionReader(reader: SessionReader | null) {
  sessionReader = reader
}

/** Rejects promptly when the caller cancels or the budget runs out; the shared work itself continues for other waiters. */
export function cancellable<T>(work: Promise<T>, signal: AbortSignal | undefined, timeoutMilliseconds: number | null = null): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) { reject(abortReason(signal)); return }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () => { finish(); reject(abortReason(signal!)) }
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
    signal?.addEventListener('abort', onAbort, { once: true })
    if (timeoutMilliseconds !== null) {
      timer = setTimeout(() => { finish(); reject(new ApiError(408, 'The control service request timed out. Retry the request.')) }, timeoutMilliseconds)
    }
    work.then(value => { finish(); resolve(value) }, (cause: unknown) => { finish(); reject(cause) })
  })
}

// One coordination for every session read (the shell's, the recovery's): a read rotates the CSRF token, so
// reads are single-flight and never overlap a mutation on the wire; mutations wait behind a pending read.
let inFlightMutations = 0
type SessionReadResult = { value: Awaited<ReturnType<SessionReader>>; epoch: number }
type SessionRead = { started: boolean; run: () => void; done: Promise<SessionReadResult> }
let sessionRead: SessionRead | null = null

function startSessionReadWhenIdle() {
  if (sessionRead && !sessionRead.started && inFlightMutations === 0) {
    sessionRead.started = true
    sessionRead.run()
  }
}

export function coordinatedSessionRead() {
  if (!sessionRead) {
    let resolve: (result: SessionReadResult) => void = () => {}
    let reject: (cause: unknown) => void = () => {}
    const done = new Promise<SessionReadResult>((onValue, onError) => { resolve = onValue; reject = onError })
    const current: SessionRead = {
      started: false,
      done,
      run: () => {
        const epoch = sessionEpoch
        // Started synchronously when no mutation is on the wire, so the request leaves in the caller's turn.
        const finish = () => { if (sessionRead === current) sessionRead = null }
        try {
          if (!sessionReader) throw new Error('No session reader is registered')
          sessionReader().then(value => { finish(); resolve({ value, epoch }) }, (cause: unknown) => { finish(); reject(cause) })
        } catch (cause) { finish(); reject(cause) }
      },
    }
    sessionRead = current
  }
  startSessionReadWhenIdle()
  return sessionRead.done
}

const abandoned = () => new DOMException('The request was abandoned.', 'AbortError')

export async function requestTransport(path: string, init: RequestInit = {}, budget: ResponseBudget = 'object'): Promise<TransportResponse> {
  const isCurrent = currentOwnership()
  const method = (init.method ?? 'GET').toUpperCase()
  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
  if (!mutating || path === '/admin/session/login') return attemptTransport(path, init, budget, 'plain')
  const callerSignal = init.signal ?? undefined
  // Registered against the session it was issued in; checked after every wait and right before every send.
  const epoch = sessionEpoch
  async function acquire() {
    // A read that is still waiting for the wire to clear holds new writes back; one already running does not (a write it
    // outruns is simply recovered by the replay path).
    while (sessionRead && !sessionRead.started) await cancellable(sessionRead.done.then(() => undefined, () => undefined), callerSignal, requestTimeoutMilliseconds)
    if (epoch !== sessionEpoch || isCurrent?.() === false) throw abandoned()
    inFlightMutations += 1
  }
  const release = () => { inFlightMutations -= 1; startSessionReadWhenIdle() }
  await acquire()
  let rejection: ApiError
  try {
    return await attemptTransport(path, init, budget, 'first')
  } catch (cause) {
    if (!(cause instanceof ApiError) || !csrfRejections.has(cause)) throw cause
    rejection = cause
  } finally {
    release()
  }
  // One shared session read, one replay of the same request. A cancelled or timed-out wait leaves promptly.
  const context = { path, method }
  let failure: unknown = null
  try {
    const { value, epoch: readEpoch } = await cancellable(coordinatedSessionRead(), callerSignal, requestTimeoutMilliseconds)
    if (!value.authenticated || typeof value.csrf_token !== 'string' || value.csrf_token === '') failure = new ApiError(403, 'Sign in again.')
    else installSessionToken(value.csrf_token, readEpoch)
  } catch (cause) {
    if (callerSignal?.aborted || (cause instanceof ApiError && cause.status === 408 && cause.kind === 'response')) throw cause
    failure = cause
  }
  if (failure !== null) {
    // The session itself was refused: let the shell verify it. Any other read failure must not trigger another rotation.
    throw settleError(rejection, context, failure instanceof ApiError && failure.status === 403)
  }
  await acquire()
  try {
    return await attemptTransport(path, init, budget, 'replay')
  } finally {
    release()
  }
}

function settleError(error: ApiError, context: ApiErrorContext, notifyShell = true) {
  if (notifyShell && error.status === 403 && context.path !== '/admin/session' && context.path !== '/admin/session/login') protectedForbiddenHandler?.()
  return interceptApiError(error, context)
}

async function attemptTransport(path: string, init: RequestInit, budget: ResponseBudget, mode: 'plain' | 'first' | 'replay'): Promise<TransportResponse> {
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
      const error = await toApiError(response)
      if (mode === 'first' && csrfRejections.has(error)) throw error
      // A second CSRF refusal right after a fresh session read is a plain failure: the shell must not rotate the token again.
      throw settleError(error, context, !(mode === 'replay' && csrfRejections.has(error)))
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
