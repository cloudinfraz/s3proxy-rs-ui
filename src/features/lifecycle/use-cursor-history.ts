import { useState } from 'react'

const defaultMaxPages = 1000

/**
 * History of server-provided `after_id` cursors for one list. Only a cursor
 * returned with the currently displayed page can be advanced to; the helper
 * never fetches, guesses, or walks pages in the background, and it stores
 * cursors only (selected items stay owned by the caller, keyed by id).
 * A changed `resetKey` (for example a filter) returns to the first page.
 */
export function useCursorHistory({ resetKey = '', maxPages = defaultMaxPages }: { resetKey?: string; maxPages?: number } = {}) {
  const [held, setHeld] = useState<{ key: string; cursors: ReadonlyArray<string | null> }>({ key: resetKey, cursors: [null] })
  const cursors = held.key === resetKey ? held.cursors : [null]
  // Adjust state during render when the key changes, so a returning key (A -> B -> A) never revives old cursors.
  if (held.key !== resetKey) setHeld({ key: resetKey, cursors: [null] })

  function canAdvance(next: string | null | undefined): next is string {
    return Boolean(next) && !cursors.includes(next ?? '') && cursors.length < maxPages
  }

  function advance(next: string | null | undefined) {
    if (!canAdvance(next)) return false
    setHeld({ key: resetKey, cursors: [...cursors, next] })
    return true
  }

  return {
    cursor: cursors[cursors.length - 1] ?? null,
    page: cursors.length,
    canPrevious: cursors.length > 1,
    canAdvance,
    advance,
    previous: () => { setHeld({ key: resetKey, cursors: cursors.length > 1 ? cursors.slice(0, -1) : cursors }) },
    reset: () => { setHeld({ key: resetKey, cursors: [null] }) },
  }
}
