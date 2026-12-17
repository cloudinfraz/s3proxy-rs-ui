import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { isStaleCsrf, STALE_CSRF_ITEM_MESSAGE } from '../../api/stale-csrf'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { useResultFocus } from '../operations/cleanup-run'
import { useCrossPageSelection } from '../operations/use-cross-page-selection'
import { addedToSelectionText, progressText, removedFromSelectionText, verificationGuidanceText } from '../policies/cleanup-summary'
import { blockedReason, type ReviewState } from './identity-review'
import { identityKey, type Identity } from './identity-view'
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

const failureText = (item: { key: Identity; error: Error }) => isStaleCsrf(item.error)
  ? `${item.key.s3_access_key}: ${STALE_CSRF_ITEM_MESSAGE}`
  : item.error instanceof ChangedSinceReviewError
  ? `${item.key.s3_access_key}: changed since review, not deleted`
  : item.error instanceof ReviewUnavailableError
    ? `${item.key.s3_access_key}: review unavailable, not deleted`
    : item.error instanceof NotDeletableError
      ? `${item.key.s3_access_key}: ${item.error.reason === 'iam-role' ? 'used by an IAM role' : 'too many dependents for a reviewed delete'}, not deleted`
      : `${item.key.s3_access_key}: deletion failed`

/**
 * Bulk deletion of obsolete virtual identities. Runs on the page's mutation lifecycle; holds no secrets.
 * The selection is keyed by credential id, kept in selection order (at most `batchOperationLimit`) and survives page changes
 * and refreshes (009 FR-140). It is cleared when `scopeKey` (view, readiness link) changes or the page is left. When the
 * confirmation opens, one deletion review is read per selected identity, off-page ones included; nothing is read before that.
 */
export function useIdentityCleanup({ mutation, data, readinessIdentityId, scopeKey, pageKey }: {
  mutation: ReturnType<typeof useReviewedMutation<never>>
  data: IdentityData
  readinessIdentityId: string | null
  scopeKey: string
  pageKey: string
}) {
  const client = useQueryClient()
  const { pending } = mutation
  const selection = useCrossPageSelection<Identity>({ keyOf: identityKey, scopeKey })
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [seen, setSeen] = useState<{ signature: string; pageKey: string; ids: ReadonlySet<string> } | null>(null)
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
  const rows = data.identities.data
  // A new read of the displayed page: a selected identity that is on it but no longer a candidate, or that was on this same
  // page before the refresh and is gone, leaves the selection and is named (FR-144). Selected identities that are not on
  // the displayed page (including everything on the page the operator just left) are kept and never read.
  // Keyed by content (ids and candidate flags), not by array identity, so an equal re-read never re-runs it.
  const candidateIds = new Set(candidates.map(identityKey))
  const signature = rows ? `${pageKey}\n${items.map(identity => `${identityKey(identity)}:${candidateIds.has(identityKey(identity)) ? 1 : 0}`).join(',')}` : ''
  if (rows && signature !== seen?.signature) {
    const displayed = new Set(items.map(identityKey))
    const before = seen?.pageKey === pageKey ? seen.ids : null
    const removed = selection.prune(id => displayed.has(id) ? !candidateIds.has(id) : before?.has(id) ?? false)
    setSeen({ signature, pageKey, ids: new Set(rows.map(identityKey)) })
    if (removed.length > 0) setAnnouncement(removedFromSelectionText(removed.map(identity => identity.s3_access_key)))
  }

  function edited() {
    setResult(null)
    setNeedsVerification(false)
    setFailures([])
    setAnnouncement(null)
  }

  function toggle(identity: Identity) {
    edited()
    setLimitReached(selection.toggle(identity))
  }

  /** Adds the not-yet-selected candidates of the displayed page, in page order, up to the remaining capacity. */
  function selectListed() {
    const readinessOffPage = Boolean(data.readiness.data && !data.readinessFromPage && candidates.some(identity => identity.credential_id === data.readiness.data?.credential_id))
    setFailures([])
    setLimitReached(false)
    const { added, remainingOnPage } = selection.addFromPage(candidates)
    setAnnouncement(addedToSelectionText(added, selection.count + added, batchOperationLimit, remainingOnPage, readinessOffPage ? 'this page and the readiness candidate' : 'this page'))
  }

  function closeReview() {
    generation.current += 1
    setReview(null)
    setReviews(new Map())
  }

  /** Freezes the selection and reads one deletion review per identity (at most 20), once; late answers of a closed confirmation are dropped. */
  function openDialog() {
    if (selection.count === 0) return
    setAnnouncement(null)
    const targets = Object.freeze([...selection.values])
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
        selection.retain(new Set(outcome.failed.map(item => identityKey(item.key)).concat(outcome.indeterminate.map(item => identityKey(item.key)))))
        setResult(`${outcome.succeeded.length} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification.`)
        setNeedsVerification(outcome.indeterminate.length > 0)
        setFailures([
          ...outcome.failed.map(failureText),
          ...outcome.indeterminate.map(item => `${item.key.s3_access_key}: deletion outcome needs verification`),
        ])
        focusResult()
        // The filtered view restarts at its first page; the refetch then updates the list and the total (FR-062).
        if (data.unmappedOnly) data.cursors.reset()
        await invalidateControl(client)
      },
      toError: () => new Error('Identity cleanup failed'),
      isConflict: () => false,
      onFailed: () => setProgress(null),
    })
  }

  return {
    candidates, selected: selection.values, isSelected: (identity: Identity) => selection.has(identityKey(identity)), review, reviews, reviewsSettled: settled, deletableCount, open: review !== null, result, failures, limitReached, announcement,
    toggle, selectListed, run, regionRef,
    guidance: needsVerification ? verificationGuidanceText : null,
    progressLabel: pending && progress ? progressText(progress.index, progress.total) : '',
    openDialog,
    closeDialog: closeReview,
    remove: (identity: Identity) => { edited(); setLimitReached(false); selection.remove(identityKey(identity)) },
    clearSelection: () => { edited(); setLimitReached(false); selection.clear() },
    /** Semantic navigation boundary (view or readiness link): drop the selection and close the bulk confirmation. */
    reset: () => { edited(); setLimitReached(false); selection.clear(); closeReview() },
  }
}

export type IdentityCleanup = ReturnType<typeof useIdentityCleanup>
