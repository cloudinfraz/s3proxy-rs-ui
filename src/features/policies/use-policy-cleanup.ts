import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { isStaleCsrf, STALE_CSRF_ITEM_MESSAGE } from '../../api/stale-csrf'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { useResultFocus } from '../operations/cleanup-run'
import { useCrossPageSelection } from '../operations/use-cross-page-selection'
import { addedToSelectionText, isUnattachedPolicy, progressText, removedFromSelectionText, verificationGuidanceText } from './cleanup-summary'
import { deletePolicyRequest, type PolicySummary } from './policy-state'

/** The authoritative recheck found the policy attached or protected, so it was not deleted. */
class NoLongerCandidateError extends Error {}

/**
 * Bounded batch deletion of unattached policies; each item is rechecked against authoritative counts.
 * The selection is keyed by policy id, kept in selection order (at most `batchOperationLimit`) and survives page changes,
 * refreshes and the return to page 1 after create (009 FR-140). It is cleared when `scopeKey` (the view) changes or the page is left.
 * Items that are not on the displayed page are never read before the run: they are rechecked at run time (FR-144).
 * Runs on the page mutation lifecycle: leaving the page starts no further item and drops the late result.
 * `onRunFinished` runs once after a finished run, before the refetch (the filtered view restarts at its first page).
 */
export function usePolicyCleanup(items: readonly PolicySummary[] | undefined, { onRunFinished, scopeKey, pageKey }: { onRunFinished?: () => void; scopeKey: string; pageKey: string }) {
  const client = useQueryClient()
  const mutation = useReviewedMutation<never>()
  const { pending } = mutation
  const { regionRef, focusResult } = useResultFocus()
  const selection = useCrossPageSelection<PolicySummary>({ keyOf: policy => policy.id, scopeKey })
  /** The ordered policies the confirmation showed when it opened; display, run and recheck all use this one frozen set. Null = closed. */
  const [review, setReview] = useState<readonly PolicySummary[] | null>(null)
  const [progress, setProgress] = useState<{ index: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [needsVerification, setNeedsVerification] = useState(false)
  const [failures, setFailures] = useState<readonly string[]>([])
  const [limitReached, setLimitReached] = useState(false)
  /** Polite status of the last selection change: what "Select unattached" added, or which policies left the selection. */
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [seen, setSeen] = useState<{ signature: string; pageKey: string; ids: ReadonlySet<string> } | null>(null)
  const candidates = (items ?? []).filter(isUnattachedPolicy)
  // A new read of the displayed page: a selected policy that is on it but no longer a candidate, or that was on this same
  // page before the refresh and is gone, leaves the selection and is named (FR-144). Selected policies that are not on
  // the displayed page (including everything on the page the operator just left) are kept and never read.
  // Keyed by content (ids and candidate flags), not by array identity, so an equal re-read never re-runs it.
  const candidateIds = new Set(candidates.map(policy => policy.id))
  const signature = items ? `${pageKey}\n${items.map(policy => `${policy.id}:${candidateIds.has(policy.id) ? 1 : 0}`).join(',')}` : ''
  if (items && signature !== seen?.signature) {
    const displayed = new Set(items.map(policy => policy.id))
    const before = seen?.pageKey === pageKey ? seen.ids : null
    const removed = selection.prune(id => displayed.has(id) ? !candidateIds.has(id) : before?.has(id) ?? false)
    setSeen({ signature, pageKey, ids: displayed })
    if (removed.length > 0) setAnnouncement(removedFromSelectionText(removed.map(policy => policy.name)))
  }

  function edited() {
    setResult(null)
    setNeedsVerification(false)
    setFailures([])
    setAnnouncement(null)
  }

  function toggle(policy: PolicySummary) {
    edited()
    setLimitReached(selection.toggle(policy))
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
        selection.retain(new Set(outcome.failed.map(item => item.key.id).concat(outcome.indeterminate.map(item => item.key.id))))
        const already = alreadyGone.size === 0 ? '' : `, ${alreadyGone.size} already deleted`
        setResult(`${outcome.succeeded.length - alreadyGone.size} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification${already}.`)
        setNeedsVerification(outcome.indeterminate.length > 0)
        setFailures([
          ...outcome.failed.map(item => `${item.key.name}: ${item.error instanceof NoLongerCandidateError ? 'no longer an unattached cleanup candidate' : isStaleCsrf(item.error) ? STALE_CSRF_ITEM_MESSAGE : 'deletion failed'}`),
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
    candidates, selected: selection.values, isSelected: selection.has, review, open: review !== null, pending, result, failures, limitReached, announcement, toggle, run, regionRef,
    guidance: needsVerification ? verificationGuidanceText : null,
    progressLabel: pending && progress ? progressText(progress.index, progress.total) : '',
    openDialog: () => { if (selection.count > 0) { setAnnouncement(null); setReview(Object.freeze([...selection.values])) } },
    closeDialog: () => setReview(null),
    /** Adds the not-yet-selected candidates of the displayed page, in page order, up to the remaining capacity. */
    selectUnattached: () => {
      setFailures([])
      setLimitReached(false)
      const { added, remainingOnPage } = selection.addFromPage(candidates)
      setAnnouncement(addedToSelectionText(added, Math.min(batchOperationLimit, selection.count + added), batchOperationLimit, remainingOnPage))
    },
    remove: (policyId: string) => { edited(); setLimitReached(false); selection.remove(policyId) },
    clearSelection: () => { edited(); setLimitReached(false); selection.clear() },
  }
}
