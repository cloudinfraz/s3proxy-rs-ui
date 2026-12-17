// Kept apart from client.ts so feature code can recognize the refusal without depending on the transport module.

/** Fixed client-owned wording for the backend's pre-handler stale-CSRF refusal: nothing was changed and the request was not replayed. */
export const STALE_CSRF_MESSAGE = 'This action was not applied because your session was refreshed in another tab or window. Nothing was changed. Try again.'

/** Per-item wording in a bulk result list: this item was not attempted, so it never contradicts the other items or the summary counts. */
export const STALE_CSRF_ITEM_MESSAGE = 'this item was not deleted because your session was refreshed in another tab or window. Try again.'

const marker = Symbol.for('s3proxy-ui.stale-csrf-refusal')

/** Marks an error as the exact CSRF refusal (HTTP 403, standard XML envelope AccessDenied "Access denied: Invalid CSRF token"), refused before any handler ran. */
export function markStaleCsrf<T extends Error>(error: T): T {
  Object.defineProperty(error, marker, { value: true })
  return error
}

export function isStaleCsrf(cause: unknown): boolean {
  return cause instanceof Error && (cause as unknown as Record<symbol, unknown>)[marker] === true
}
