import { useCallback, useEffect, useRef, useState } from 'react'
import { SEARCH_DEBOUNCE_MS } from './use-search-term'

/**
 * The typed text and the committed term of a list search (009 US5). The list itself is the result, so the consumer
 * puts `committed` into its query key and cursor-history reset key and lets the query layer do the one request, abort
 * the earlier one and drop a late answer. A term is committed after `debounceMs` without typing or on `submit()`
 * (Enter); an empty text commits at once (no search, the normal list). The previous committed term stays in force while
 * new text waits for its debounce. It sends nothing, validates nothing and keeps everything in memory only.
 */
export function useCommittedTerm(debounceMs = SEARCH_DEBOUNCE_MS) {
  const [input, setInputState] = useState('')
  const [committed, setCommitted] = useState('')
  const inputRef = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopTimer = useCallback(() => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null } }, [])
  useEffect(() => stopTimer, [stopTimer])

  const setInput = useCallback((value: string) => {
    inputRef.current = value
    setInputState(value)
    stopTimer()
    if (value === '') { setCommitted(''); return }
    timer.current = setTimeout(() => { timer.current = null; setCommitted(value) }, debounceMs)
  }, [debounceMs, stopTimer])
  /** Enter, or any explicit action: commit the typed text now. */
  const submit = useCallback(() => { stopTimer(); setCommitted(inputRef.current) }, [stopTimer])
  const clear = useCallback(() => setInput(''), [setInput])
  return { input, committed, setInput, submit, clear }
}
