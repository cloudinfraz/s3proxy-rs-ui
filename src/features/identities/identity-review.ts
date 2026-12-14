import type { Schema } from '../../api/control'

export type IdentityDeletionReview = Schema['AdminIdentityDeletionReview']

/** One selected identity's deletion review as the confirmation holds it. `gone` = the review answered 404. */
export type ReviewState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly review: IdentityDeletionReview }
  | { readonly kind: 'gone' }
  | { readonly kind: 'unavailable' }

/** Why a settled review is not deleted, or null when the reviewed delete may be sent. */
export function blockedReason(state: ReviewState): 'iam-role' | 'too-many' | 'unavailable' | null {
  if (state.kind === 'unavailable') return 'unavailable'
  if (state.kind !== 'ready' || state.review.deletable) return null
  return state.review.blocking_role_count > 0 ? 'iam-role' : 'too-many'
}

/** A count equal to the limit in a truncated review means "at least that many"; the limit comes from the response. */
export const isCapped = (review: IdentityDeletionReview, count: number) => review.truncated && count === review.count_limit

export const identityReviewDescription = (reviews: readonly IdentityDeletionReview[]) => {
  const times = reviews.map(review => review.evaluated_at).sort()
  const when = times.length === 0 ? '' : times[0] === times[times.length - 1] ? ` at ${times[0]}` : ` between ${times[0]} and ${times[times.length - 1]}`
  const limits = [...new Set(reviews.filter(review => review.truncated).map(review => review.count_limit))]
  const plus = limits.length === 0 ? '' : ` "+" means at least that many, because the server counts only up to ${limits.join(' or ')}.`
  return `Deletes each selected identity through the reviewed audited operation. Completed deletions are not rolled back if a later item fails. Counts come from the review${when}. Active STS sessions are those unexpired at review time; they are not part of the freshness check, and sessions issued after review are also removed.${plus}`
}
