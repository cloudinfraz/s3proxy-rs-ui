import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { useResultFocus } from '../operations/cleanup-run'
import { isUnattachedPolicy, progressText, verificationGuidanceText } from './cleanup-summary'
import { deletePolicyRequest, type PolicySummary } from './policy-state'

/** The authoritative recheck found the policy attached or protected, so it was not deleted. */
class NoLongerCandidateError extends Error {}

/**
 * Bounded batch deletion of unattached policies; each item is rechecked against authoritative counts.
 * Runs on the page mutation lifecycle: leaving the page starts no further item and drops the late result.
 * `onRunFinished` runs once after a finished run, before the refetch (the filtered view restarts at its first page).
 */
export function usePolicyCleanup(items: readonly PolicySummary[], { onRunFinished }: { onRunFinished?: () => void } = {}) {
  const client = useQueryClient()
  const mutation = useReviewedMutation<never>()
  const { pending } = mutation
  const { regionRef, focusResult } = useResultFocus()
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  /** The ordered policies the confirmation showed when it opened; display, run and recheck all use this one frozen set. Null = closed. */
  const [review, setReview] = useState<readonly PolicySummary[] | null>(null)
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [needsVerification, setNeedsVerification] = useState(false)
  const [failures, setFailures] = useState<readonly string[]>([])
  const [limitReached, setLimitReached] = useState(false)
  const candidates = items.filter(isUnattachedPolicy)
  const selected = candidates.filter(policy => selection.has(policy.id))
  // Ids that are no longer cleanup candidates on the displayed page are dropped, not remembered,
  // so a returning id can never reclaim a slot and the selection never exceeds the limit.
  if (selected.length !== selection.size) setSelection(new Set(selected.map(policy => policy.id)))

  function toggle(policyId: string) {
    setResult(null)
    setNeedsVerification(false)
    setFailures([])
    setLimitReached(!selection.has(policyId) && selected.length >= batchOperationLimit)
    setSelection(current => {
      const next = new Set(current)
      if (next.has(policyId)) next.delete(policyId)
      else if (candidates.filter(policy => current.has(policy.id)).length < batchOperationLimit) next.add(policyId)
      return next
    })
  }

  async function run() {
    if (pending || !review || review.length === 0) return
    setLimitReached(false)
    setProgress(null)
    const targets = [...review]
    const alreadyGone = new Set<string>()
    await mutation.submit((_, isCurrent) => runBoundedBatch(targets, async policy => {
      if (!isCurrent()) throw new Error('Cleanup was abandoned')
      let authoritative
      try {
        authoritative = await invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: policy.id } } })
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) { alreadyGone.add(policy.id); return }
        throw cause
      }
      // The read may have answered after the operator left: never start a delete for an abandoned run.
      if (!isCurrent()) throw new Error('Cleanup was abandoned')
      if (!authoritative.policy.deletable || authoritative.policy.credential_attachment_count !== 0 || authoritative.policy.role_attachment_count !== 0) throw new NoLongerCandidateError('Policy is no longer an unattached cleanup candidate')
      await invokeOperation('deleteReviewedAdminPolicy', { parameters: { path: { policy_id: policy.id } }, body: deletePolicyRequest(authoritative) })
    }, (index, total) => { if (isCurrent()) setProgress({ index, total }) }), {
      onSuccess: async outcome => {
        setReview(null)
        setProgress(null)
        setSelection(new Set(outcome.failed.map(item => item.key.id).concat(outcome.indeterminate.map(item => item.key.id))))
        const already = alreadyGone.size === 0 ? '' : `, ${alreadyGone.size} already deleted`
        setResult(`${outcome.succeeded.length - alreadyGone.size} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification${already}.`)
        setNeedsVerification(outcome.indeterminate.length > 0)
        setFailures([
          ...outcome.failed.map(item => `${item.key.name}: ${item.error instanceof NoLongerCandidateError ? 'no longer an unattached cleanup candidate' : 'deletion failed'}`),
          ...outcome.indeterminate.map(item => `${item.key.name}: deletion outcome needs verification`),
        ])
        focusResult()
        onRunFinished?.()
        await invalidateControl(client)
      },
      toError: () => new Error('Policy cleanup failed'),
      isConflict: () => false,
      onFailed: () => setProgress(null),
    })
  }

  return {
    candidates, selected, selection, review, open: review !== null, pending, result, failures, limitReached, toggle, run, regionRef,
    guidance: needsVerification ? verificationGuidanceText : null,
    progressLabel: pending && progress ? progressText(progress.index, progress.total) : '',
    openDialog: () => { if (selected.length > 0) setReview(Object.freeze([...selected])) },
    closeDialog: () => setReview(null),
    selectUnattached: () => { setFailures([]); setLimitReached(false); setSelection(new Set(candidates.slice(0, batchOperationLimit).map(policy => policy.id))) },
    clearSelection: () => { setLimitReached(false); setSelection(new Set()) },
  }
}
