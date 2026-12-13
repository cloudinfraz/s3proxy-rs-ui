/**
 * Discriminated state for a reviewed mutation. Each status carries only the
 * data that is valid for it, so incompatible combinations (for example a
 * pending request together with an actionable stale review) cannot be built.
 */
export type MutationState<Review> =
  | { readonly status: 'idle' }
  | { readonly status: 'reviewed'; readonly review: Readonly<Review> }
  | { readonly status: 'pending'; readonly review: Readonly<Review> | null; readonly recovering: { readonly error: Error } | null }
  | { readonly status: 'failed'; readonly error: Error; readonly review: Readonly<Review> | null }
  | { readonly status: 'stale'; readonly error: Error }

export type MutationEvent<Review> =
  | { readonly type: 'review'; readonly review: Readonly<Review> }
  | { readonly type: 'discard' }
  | { readonly type: 'begin' }
  | { readonly type: 'recover' }
  /** Completes a request. With `review`, a prepare request ends in `reviewed` instead of `idle`. */
  | { readonly type: 'succeed'; readonly review?: Readonly<Review> }
  /** With `dropReview`, the failure leaves no review so the caller must review again. */
  | { readonly type: 'fail'; readonly error: Error; readonly dropReview?: boolean }
  | { readonly type: 'conflict'; readonly error: Error }
  | { readonly type: 'reset' }

export const idleMutation: MutationState<never> = { status: 'idle' }

/** Pure transition function. Events that do not apply return the same state object. */
export function transitionMutation<Review>(state: MutationState<Review>, event: MutationEvent<Review>): MutationState<Review> {
  switch (event.type) {
    case 'reset':
      return idleMutation
    case 'review':
      return state.status === 'idle' || state.status === 'reviewed' || state.status === 'failed'
        ? { status: 'reviewed', review: event.review }
        : state
    case 'discard':
      return state.status === 'reviewed' || state.status === 'failed' ? idleMutation : state
    case 'begin':
      if (state.status === 'idle') return { status: 'pending', review: null, recovering: null }
      if (state.status === 'reviewed' || state.status === 'failed') return { status: 'pending', review: state.review, recovering: null }
      return state
    case 'recover':
      return state.status === 'stale' ? { status: 'pending', review: null, recovering: { error: state.error } } : state
    case 'succeed':
      if (state.status !== 'pending') return state
      return event.review ? { status: 'reviewed', review: event.review } : idleMutation
    case 'fail':
      return state.status === 'pending'
        ? state.recovering
          ? { status: 'stale', error: event.error }
          : { status: 'failed', error: event.error, review: event.dropReview ? null : state.review }
        : state
    case 'conflict':
      return state.status === 'pending' ? { status: 'stale', error: event.error } : state
  }
}
