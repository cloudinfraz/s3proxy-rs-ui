import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { useResultFocus } from '../operations/cleanup-run'
import { progressText, verificationGuidanceText } from '../policies/cleanup-summary'
import { blockedReason, type ReviewState } from './identity-review'
import type { Identity } from './identity-view'
import type { IdentityData } from './use-identity-data'

/** The backend refused the token: the identity changed (or its dependent state is changing) since its review. */
class ChangedSinceReviewError extends Error {}
/** The review could not be read, so the identity was not deleted. */
class ReviewUnavailableError extends Error {}
/** The review says the identity cannot be deleted through the reviewed delete. */
class NotDeletableError extends Error {
  readonly reason: 'iam-role' | 'too-many'
  constructor(reason: 'iam-role' | 'too-many') { super('Identity is not deletable'); this.reason = reason }
}

const failureText = (item: { key: Identity; error: Error }) => item.error instanceof ChangedSinceReviewError
  ? `${item.key.s3_access_key}: changed since review, not deleted`
  : item.error instanceof ReviewUnavailableError
    ? `${item.key.s3_access_key}: review unavailable, not deleted`
    : item.error instanceof NotDeletableError
      ? `${item.key.s3_access_key}: ${item.error.reason === 'iam-role' ? 'used by an IAM role' : 'too many dependents for a reviewed delete'}, not deleted`
      : `${item.key.s3_access_key}: deletion failed`

/** Bulk deletion of obsolete virtual identities. Runs on the page's mutation lifecycle; holds no secrets. */
export function useIdentityCleanup({ mutation, data, readinessIdentityId }: {
  mutation: ReturnType<typeof useReviewedMutation<never>>
  data: IdentityData
  readinessIdentityId: string | null
}) {
  const client = useQueryClient()
  const { pending } = mutation
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [limitReached, setLimitReached] = useState(false)
  /**
   * The ordered identities the confirmation showed when it opened. Display and run use this one frozen set (never the
   * live list), so the operator confirms exactly what is acted on. Null = closed.
   */
  const [review, setReview] = useState<readonly Identity[] | null>(null)
  /** One deletion review per frozen identity, read once when the confirmation opens. Never read again by the run. */
  const [reviews, setReviews] = useState<ReadonlyMap<string, ReviewState>>(() => new Map())
  /** Bumped whenever the confirmation closes, reopens or the page unmounts: a late review answer is then dropped. */
  const generation = useRef(0)
  useEffect(() => () => { generation.current += 1 }, [])
  const { regionRef, focusResult } = useResultFocus()
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null)
  const [needsVerification, setNeedsVerification] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [failures, setFailures] = useState<readonly string[]>([])
  const reviewStates = (review ?? []).map(identity => reviews.get(identity.credential_id ?? ''))
  const settled = review !== null && review.length > 0 && reviewStates.every(state => state !== undefined && state.kind !== 'loading')
  const deletableCount = reviewStates.filter(state => state?.kind === 'ready' && state.review.deletable).length
  const items = [...(data.identities.data ?? []), ...(data.readiness.data && !data.readinessFromPage ? [data.readiness.data] : [])]
  const candidates = items.filter((identity, index, all) => identity.access_mode === 'virtual' && (identity.virtual_bucket_count === 0 || identity.credential_id === readinessIdentityId) && all.findIndex(candidate => candidate.credential_id === identity.credential_id) === index)
  const selected = candidates.filter(identity => selection.has(identity.s3_access_key))
  // Keys that are no longer cleanup candidates on the displayed page are dropped, not remembered,
  // so a returning identity can never reclaim a slot and the selection never exceeds the limit.
  if (selected.length !== selection.size) setSelection(new Set(selected.map(identity => identity.s3_access_key)))

  function toggle(accessKey: string) {
    setResult(null)
    setNeedsVerification(false)
    setFailures([])
    setLimitReached(!selection.has(accessKey) && selected.length >= batchOperationLimit)
    setSelection(current => {
      const next = new Set(current)
      if (next.has(accessKey)) next.delete(accessKey)
      else if (candidates.filter(identity => current.has(identity.s3_access_key)).length < batchOperationLimit) next.add(accessKey)
      return next
    })
  }

  function selectListed() {
    setFailures([])
    setLimitReached(false)
    setSelection(new Set(candidates.slice(0, batchOperationLimit).map(identity => identity.s3_access_key)))
  }

  function closeReview() {
    generation.current += 1
    setReview(null)
    setReviews(new Map())
  }

  /** Freezes the selection and reads one deletion review per identity (at most 20), once; late answers of a closed confirmation are dropped. */
  function openDialog() {
    if (selected.length === 0) return
    const targets = Object.freeze([...selected])
    const current = ++generation.current
    const settle = (identity: Identity, state: ReviewState) => {
      if (generation.current === current) setReviews(previous => new Map(previous).set(identity.credential_id ?? '', state))
    }
    setReview(targets)
    setReviews(new Map(targets.map(identity => [identity.credential_id ?? '', { kind: 'loading' } as const])))
    for (const identity of targets) {
      if (!identity.credential_id) { settle(identity, { kind: 'unavailable' }); continue }
      void (async () => {
        try {
          const value = await invokeOperation('getAdminIdentityDeletionReview', { parameters: { path: { credential_id: identity.credential_id! } } })
          settle(identity, value.credential_id === identity.credential_id ? { kind: 'ready', review: value } : { kind: 'unavailable' })
        } catch (cause) {
          settle(identity, cause instanceof ApiError && cause.status === 404 ? { kind: 'gone' } : { kind: 'unavailable' })
        }
      })()
    }
  }

  async function run() {
    if (pending || !review || review.length === 0) return
    setLimitReached(false)
    setProgress(null)
    if (!settled) return
    const targets = [...review]
    const snapshot = reviews
    await mutation.submit((_, isCurrent) => runBoundedBatch(targets, async identity => {
      // Ownership is re-checked before every item and before every delete: once the operator leaves,
      // only the one request already in flight finishes and nothing further of this run is started.
      if (!isCurrent()) throw new Error('Cleanup was abandoned')
      // The reviewed delete carries the review token (the freshness check); there is no second read.
      const state = snapshot.get(identity.credential_id ?? '')
      if (!state || state.kind === 'loading') throw new ReviewUnavailableError('Review is not available')
      if (state.kind === 'gone') return
      const reason = blockedReason(state)
      if (reason === 'unavailable') throw new ReviewUnavailableError('Review is not available')
      if (state.kind !== 'ready' || reason) throw new NotDeletableError(reason === 'iam-role' ? 'iam-role' : 'too-many')
      try {
        await invokeOperation('deleteReviewedAdminIdentity', { parameters: { path: { credential_id: state.review.credential_id } }, body: { expected_impact_token: state.review.impact_token } })
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) return
        if (cause instanceof ApiError && cause.status === 409) throw new ChangedSinceReviewError('Identity changed since review')
        throw cause
      }
    }, (index, total) => { if (isCurrent()) setProgress({ index, total }) }), {
      onSuccess: async outcome => {
        closeReview()
        setProgress(null)
        setSelection(new Set(outcome.failed.map(item => item.key.s3_access_key).concat(outcome.indeterminate.map(item => item.key.s3_access_key))))
        setResult(`${outcome.succeeded.length} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification.`)
        setNeedsVerification(outcome.indeterminate.length > 0)
        setFailures([
          ...outcome.failed.map(failureText),
          ...outcome.indeterminate.map(item => `${item.key.s3_access_key}: deletion outcome needs verification`),
        ])
        focusResult()
        await invalidateControl(client)
      },
      toError: () => new Error('Identity cleanup failed'),
      isConflict: () => false,
      onFailed: () => setProgress(null),
    })
  }

  return {
    candidates, selected, selection, review, reviews, reviewsSettled: settled, deletableCount, open: review !== null, result, failures, limitReached,
    toggle, selectListed, run, regionRef,
    guidance: needsVerification ? verificationGuidanceText : null,
    progressLabel: pending && progress ? progressText(progress.index, progress.total) : '',
    openDialog,
    closeDialog: closeReview,
    clearSelection: () => { setLimitReached(false); setSelection(new Set()) },
    /** Semantic navigation boundary: drop the selection and close the bulk confirmation. */
    reset: () => { setLimitReached(false); setSelection(new Set()); closeReview() },
  }
}

export type IdentityCleanup = ReturnType<typeof useIdentityCleanup>
