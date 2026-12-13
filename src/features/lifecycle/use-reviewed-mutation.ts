import { useLayoutEffect, useRef, useState } from 'react'
import { completionGuard } from '../operations/state'
import { idleMutation, transitionMutation, type MutationEvent, type MutationState } from './mutation-state'

function freezeDeep<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freezeDeep(child)
  }
  return value
}

function snapshot<Review>(review: Review): Readonly<Review> {
  return freezeDeep(structuredClone(review))
}

export type SubmitHandlers<Review, Result> = {
  readonly onSuccess: (result: Result, review: Readonly<Review> | null) => void | Promise<void>
  readonly toError: (cause: unknown) => Error
  readonly isConflict: (cause: unknown) => boolean
  /** Drops the review on an ordinary failure so it must be prepared again. Default keeps it. */
  readonly dropReviewOnFailure?: boolean
  /** Runs once for a current failure, after the state transition. Never runs for superseded requests. */
  readonly onFailed?: (cause: unknown) => void
}

export type PrepareHandlers<Review> = {
  /** Runs for a current success, before the review becomes visible. */
  readonly onPrepared?: (review: Readonly<Review>) => void
  readonly toError: (cause: unknown) => Error
  readonly isConflict?: (cause: unknown) => boolean
  readonly onFailed?: (cause: unknown) => void
}

export type RecoverHandlers<Result> = {
  readonly onRecovered: (result: Result) => void
  readonly toError: (cause: unknown) => Error
}

/**
 * Owns the lifecycle of one reviewed mutation: immutable review snapshot,
 * completion generation, pending/error state and stale-conflict recovery.
 *
 * It performs no transport. Callers pass the operation (a generated
 * `invokeOperation` call), and every continuation is dropped when the request
 * was superseded, reset, the `inputKey` changed, or the component unmounted.
 */
export function useReviewedMutation<Review>({ inputKey }: { inputKey?: string } = {}) {
  const [owner] = useState(completionGuard)
  const latest = useRef<MutationState<Review>>(idleMutation)
  const [state, setState] = useState<MutationState<Review>>(idleMutation)

  function dispatch(event: MutationEvent<Review>) {
    const next = transitionMutation(latest.current, event)
    if (next === latest.current) return false
    latest.current = next
    setState(next)
    return true
  }

  function discardAll() {
    owner.cancel()
    latest.current = idleMutation
    setState(idleMutation)
  }

  // Runs on unmount and whenever inputKey changes: cancels in-flight work
  // before paint so a late completion for the previous input cannot apply.
  useLayoutEffect(() => discardAll, [inputKey]) // eslint-disable-line react-hooks/exhaustive-deps

  async function execute<Result>(
    start: MutationEvent<Review>,
    operation: (isCurrent: () => boolean) => Promise<Result>,
    onSuccess: (result: Result) => void | Promise<void>,
    onFailure: (cause: unknown) => void,
    completion: () => MutationEvent<Review> = () => ({ type: 'succeed' }),
  ) {
    if (!dispatch(start)) return false
    const request = owner.begin()
    try {
      const result = await operation(() => owner.current(request))
      if (!owner.current(request)) return true
      await onSuccess(result)
      if (owner.current(request)) dispatch(completion())
    } catch (cause) {
      if (owner.current(request)) onFailure(cause)
    }
    return true
  }

  const review = state.status === 'reviewed' || state.status === 'failed' || state.status === 'pending' ? state.review : null
  const error = state.status === 'failed' || state.status === 'stale' ? state.error : state.status === 'pending' ? state.recovering?.error ?? null : null

  return {
    state,
    review,
    error,
    pending: state.status === 'pending',
    /** True while the stale conflict is actionable (never while pending). */
    stale: state.status === 'stale',
    /** True while recovery from a stale conflict is in flight. */
    recovering: state.status === 'pending' && state.recovering !== null,
    /** Stores an immutable copy of the reviewed input. Ignored while pending or stale. */
    setReview: (value: Review) => { dispatch({ type: 'review', review: snapshot(value) }) },
    discardReview: () => { dispatch({ type: 'discard' }) },
    /** Cancels any in-flight request and returns to idle. */
    reset: discardAll,
    /** Resolves false (without calling the operation) when pending or stale. */
    submit: <Result,>(operation: (review: Readonly<Review> | null, isCurrent: () => boolean) => Promise<Result>, handlers: SubmitHandlers<Review, Result>) => {
      const reviewed = latest.current.status === 'reviewed' || latest.current.status === 'failed' ? latest.current.review : null
      return execute(
        { type: 'begin' },
        isCurrent => operation(reviewed, isCurrent),
        result => handlers.onSuccess(result, reviewed),
        cause => {
          const error = handlers.toError(cause)
          dispatch(handlers.isConflict(cause) ? { type: 'conflict', error } : { type: 'fail', error, dropReview: handlers.dropReviewOnFailure })
          handlers.onFailed?.(cause)
        },
      )
    },
    /**
     * Runs the request that produces the review (authoritative reads, server validation).
     * Success stores an immutable snapshot of the result as the review; failure leaves no
     * review. Resolves false (without calling the operation) when pending or stale.
     * `isCurrent` turns false once the request is superseded, reset or unmounted, so a multi-step
     * operation can stop issuing further requests. Synchronous throws from `operation` fail the request without a render in between.
     */
    prepare: (operation: (isCurrent: () => boolean) => Promise<Review>, handlers: PrepareHandlers<Review>) => {
      let prepared: Readonly<Review> | null = null
      return execute(
        { type: 'begin' },
        operation,
        result => { prepared = snapshot(result); handlers.onPrepared?.(prepared) },
        cause => {
          const error = handlers.toError(cause)
          dispatch(handlers.isConflict?.(cause) ? { type: 'conflict', error } : { type: 'fail', error, dropReview: true })
          handlers.onFailed?.(cause)
        },
        () => prepared ? { type: 'succeed', review: prepared } : { type: 'succeed' },
      )
    },
    /** Reloads authoritative state after a stale conflict. Resolves false unless stale. */
    recover: <Result,>(operation: (isCurrent: () => boolean) => Promise<Result>, handlers: RecoverHandlers<Result>) => execute(
      { type: 'recover' },
      operation,
      handlers.onRecovered,
      cause => { dispatch({ type: 'fail', error: handlers.toError(cause) }) },
    ),
  }
}
