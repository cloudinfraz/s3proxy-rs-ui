import { useCallback, useEffect, useRef, useState } from 'react'

export const SEARCH_DEBOUNCE_MS = 300

/**
 * State of one search field (009 T013/T014 primitive). Terms and results live in memory only: no URL,
 * no storage, no logs. `done` carries whatever the injected `search` resolved with.
 */
export type SearchState<Result> =
  | { status: 'idle' }
  | { status: 'pending'; term: string }
  | { status: 'done'; term: string; result: Result }
  | { status: 'failed'; term: string; error: Error }

export type SearchTermOptions<Result> = {
  /** The consumer's one request for a committed term. Must pass `signal` to everything it sends. */
  search: (term: string, signal: AbortSignal) => Promise<Result>
  debounceMs?: number
}

/**
 * Debounce / Enter / empty-term state machine. A term is committed after `debounceMs` without typing or
 * on `submit()` (Enter); an empty term sends nothing and returns to idle. At most one `search` is in
 * flight: a newer term aborts the earlier one, and a late result or failure of a superseded term is dropped.
 * Only the committed term's outcome is published: typing different input drops the old result at once.
 * Committing the term already done or pending is a no-op; a failed term is retried. It performs no
 * request of its own and imports nothing from the API layer.
 */
export function useSearchTerm<Result>({ search, debounceMs = SEARCH_DEBOUNCE_MS }: SearchTermOptions<Result>) {
  const [input, setInputState] = useState('')
  const [state, setState] = useState<SearchState<Result>>({ status: 'idle' })
  const stateRef = useRef(state)
  const inputRef = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const controller = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const latest = useRef(search)
  useEffect(() => { latest.current = search })

  const apply = useCallback((next: SearchState<Result>) => { stateRef.current = next; setState(next) }, [])
  const stop = useCallback(() => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    controller.current?.abort()
    controller.current = null
    generation.current += 1
  }, [])
  useEffect(() => stop, [stop])

  const commit = useCallback((term: string) => {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null }
    if (term === '') {
      if (stateRef.current.status !== 'idle' || controller.current) { stop(); apply({ status: 'idle' }) }
      return
    }
    const current = stateRef.current
    if (current.status !== 'idle' && current.status !== 'failed' && current.term === term) return
    controller.current?.abort()
    const request = ++generation.current
    const abort = new AbortController()
    controller.current = abort
    apply({ status: 'pending', term })
    let pending: Promise<Result>
    try { pending = latest.current(term, abort.signal) } catch (cause) { pending = Promise.reject(cause) }
    pending.then(result => {
      if (request !== generation.current) return
      controller.current = null
      apply({ status: 'done', term, result })
    }, (cause: unknown) => {
      if (request !== generation.current) return
      controller.current = null
      apply({ status: 'failed', term, error: cause instanceof Error ? cause : new Error('Search failed') })
    })
  }, [apply, stop])

  const setInput = useCallback((value: string) => {
    inputRef.current = value
    setInputState(value)
    if (timer.current !== null) clearTimeout(timer.current)
    // Only the committed term's outcome is ever published: different input drops the old result or error
    // at once, so no stale option stays selectable and no stale error stays shown while the new term waits.
    const shown = stateRef.current
    if (shown.status !== 'idle' && shown.term !== value) { stop(); apply({ status: 'idle' }) }
    if (value === '') { timer.current = null; commit(''); return }
    timer.current = setTimeout(() => { timer.current = null; commit(value) }, debounceMs)
  }, [apply, commit, debounceMs, stop])

  /** Enter: commit the current input now. */
  const submit = useCallback(() => commit(inputRef.current), [commit])
  const clear = useCallback(() => setInput(''), [setInput])

  return { input, setInput, submit, clear, state }
}
