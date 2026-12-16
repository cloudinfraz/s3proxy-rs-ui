// Ownership gate of the caller that issues a write, set around the synchronous start of one API call so
// operation arguments stay unchanged. The transport reads it once, synchronously, when the write starts.
let ambient: (() => boolean) | undefined

/** Runs `start` (which must call the API synchronously) so the write it issues is sent only while `isCurrent()` holds, queueing and replay included. */
export function runOwned<T>(isCurrent: () => boolean, start: () => T): T {
  const previous = ambient
  ambient = isCurrent
  try { return start() } finally { ambient = previous }
}

export function currentOwnership() {
  return ambient
}
