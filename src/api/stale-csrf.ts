// Kept apart from client.ts so feature code can recognize the refusal without depending on the transport module.

/** Fixed client-owned wording for the backend's pre-handler stale-CSRF refusal: nothing was changed and the request was not replayed. */
export const STALE_CSRF_MESSAGE = 'Your session was refreshed in another tab or window, so this action was not sent. Nothing was changed. Try again.'

const marker = Symbol.for('s3proxy-ui.stale-csrf-refusal')

/** Marks an error as the exact CSRF refusal (HTTP 403, canonical XML AccessDenied "Invalid CSRF token"), refused before any handler ran. */
export function markStaleCsrf<T extends Error>(error: T): T {
  Object.defineProperty(error, marker, { value: true })
  return error
}

export function isStaleCsrf(cause: unknown): boolean {
  return cause instanceof Error && (cause as unknown as Record<symbol, unknown>)[marker] === true
}
