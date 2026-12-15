import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client'

/**
 * State of one exact lookup field (009 B1). The value lives in memory only: no URL, no storage, no logs.
 * `found` carries the status text chosen by the consumer (for example "already attached").
 */
export type ExactLookupState =
  | { status: 'idle' }
  | { status: 'invalid'; value: string }
  | { status: 'pending'; value: string }
  | { status: 'found'; value: string; message: string }
  | { status: 'not-found'; value: string }
  | { status: 'failed'; value: string; error: Error }

export type ExactLookupOptions<Item> = {
  /** True when the value matches the field's declared pattern; nothing is sent otherwise. */
  validate: (value: string) => boolean
  /** One explicit lookup. Must pass `signal` to every request it sends. */
  lookup: (value: string, signal: AbortSignal) => Promise<Item>
  /** Applies a found item (open or select it) and returns the polite status text. */
  onFound: (item: Item, value: string) => string
}

/**
 * One lookup per submit. A new submit or unmount aborts the earlier request and drops its result.
 * HTTP 404 means "not found" (the pinned contract returns it through `default`), 400 means the value
 * was rejected, anything else is a lookup failure that can be retried. Not a cached query: no
 * background refetch and no cache entry for names.
 */
export function useExactLookup<Item>({ validate, lookup, onFound }: ExactLookupOptions<Item>) {
  const [state, setState] = useState<ExactLookupState>({ status: 'idle' })
  const controller = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const latest = useRef({ validate, lookup, onFound })
  useEffect(() => { latest.current = { validate, lookup, onFound } })
  useEffect(() => () => { generation.current += 1; controller.current?.abort() }, [])

  const submit = useCallback(async (value: string) => {
    controller.current?.abort()
    controller.current = null
    const request = ++generation.current
    if (!latest.current.validate(value)) { setState({ status: 'invalid', value }); return }
    const abort = new AbortController()
    controller.current = abort
    setState({ status: 'pending', value })
    try {
      const item = await latest.current.lookup(value, abort.signal)
      if (request !== generation.current || abort.signal.aborted) return
      controller.current = null
      const message = latest.current.onFound(item, value)
      setState({ status: 'found', value, message })
    } catch (cause) {
      if (request !== generation.current || abort.signal.aborted) return
      controller.current = null
      if (cause instanceof ApiError && cause.status === 404) setState({ status: 'not-found', value })
      else if (cause instanceof ApiError && cause.status === 400) setState({ status: 'invalid', value })
      else setState({ status: 'failed', value, error: cause instanceof Error ? cause : new Error('Lookup failed') })
    }
  }, [])

  /** Aborts an in-flight lookup and drops its result (for example when the picker it fills changes page). */
  const cancel = useCallback(() => {
    if (!controller.current) return
    generation.current += 1
    controller.current.abort()
    controller.current = null
    setState({ status: 'idle' })
  }, [])

  return { state, submit, cancel }
}
