import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { useResultFocus } from '../operations/cleanup-run'
import { progressText, verificationGuidanceText } from '../policies/cleanup-summary'
import type { Identity } from './identity-view'
import type { IdentityData } from './use-identity-data'

/** The identity no longer matches what the operator reviewed, so it was not deleted. */
class ChangedSinceReviewError extends Error {}
/** The identity could not be read before its delete, so it was not deleted. */
class RecheckFailedError extends Error {}

const failureText = (item: { key: Identity; error: Error }) => item.error instanceof ChangedSinceReviewError
  ? `${item.key.s3_access_key}: changed since review, not deleted`
  : item.error instanceof RecheckFailedError
    ? `${item.key.s3_access_key}: could not be rechecked, not deleted`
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
   * The ordered identities, with the counts, that the confirmation showed when it opened. Display, run and recheck all
   * use this one frozen set (never the live list), so the operator confirms exactly what is acted on. Null = closed.
   */
  const [review, setReview] = useState<readonly Identity[] | null>(null)
  const { regionRef, focusResult } = useResultFocus()
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null)
  const [needsVerification, setNeedsVerification] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [failures, setFailures] = useState<readonly string[]>([])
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

  async function run() {
    if (pending || !review || review.length === 0) return
    setLimitReached(false)
    setProgress(null)
    const targets = [...review]
    await mutation.submit((_, isCurrent) => runBoundedBatch(targets, async identity => {
      // Ownership is re-checked before every read and every delete : once the operator leaves,
      // only the one request already in flight finishes and nothing further of this run is started.
      if (!isCurrent()) throw new Error('Cleanup was abandoned')
      // Recheck immediately before the delete: the backend delete has no review token and also removes
      // the identity's mappings and policy attachments.
      let current: Identity
      try {
        if (!identity.credential_id) throw new Error('missing credential id')
        current = await invokeOperation('getIdentityProjection', { parameters: { path: { credential_id: identity.credential_id } } })
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) return
        throw new RecheckFailedError('Identity could not be rechecked')
      }
      const stillCandidate = current.access_mode === 'virtual' && (current.virtual_bucket_count === 0 || current.credential_id === readinessIdentityId)
      if (!stillCandidate || current.s3_access_key !== identity.s3_access_key
        || current.virtual_bucket_count !== identity.virtual_bucket_count || current.policy_attachment_count !== identity.policy_attachment_count) throw new ChangedSinceReviewError('Identity changed since review')
      if (!isCurrent()) throw new Error('Cleanup was abandoned')
      try {
        await invokeOperation('deleteCredential', { parameters: { path: { access_key: identity.s3_access_key } } })
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) return
        throw cause
      }
    }, (index, total) => { if (isCurrent()) setProgress({ index, total }) }), {
      onSuccess: async outcome => {
        setReview(null)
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
    candidates, selected, selection, review, open: review !== null, result, failures, limitReached,
    toggle, selectListed, run, regionRef,
    guidance: needsVerification ? verificationGuidanceText : null,
    progressLabel: pending && progress ? progressText(progress.index, progress.total) : '',
    openDialog: () => { if (selected.length > 0) setReview(Object.freeze([...selected])) },
    closeDialog: () => setReview(null),
    clearSelection: () => { setLimitReached(false); setSelection(new Set()) },
    /** Semantic navigation boundary: drop the selection and close the bulk confirmation. */
    reset: () => { setLimitReached(false); setSelection(new Set()); setReview(null) },
  }
}

export type IdentityCleanup = ReturnType<typeof useIdentityCleanup>
