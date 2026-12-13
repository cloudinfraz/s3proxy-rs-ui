import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import { isUnattachedPolicy } from './cleanup-summary'
import { deletePolicyRequest, type PolicySummary } from './policy-state'

/** Bounded batch deletion of unattached policies; each item is rechecked against authoritative counts. */
export function usePolicyCleanup(items: readonly PolicySummary[]) {
  const client = useQueryClient()
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [failures, setFailures] = useState<readonly string[]>([])
  const [limitReached, setLimitReached] = useState(false)
  const candidates = items.filter(isUnattachedPolicy)
  const selected = candidates.filter(policy => selection.has(policy.id))
  // Ids that are no longer cleanup candidates on the displayed page are dropped, not remembered,
  // so a returning id can never reclaim a slot and the selection never exceeds the limit.
  if (selected.length !== selection.size) setSelection(new Set(selected.map(policy => policy.id)))

  function toggle(policyId: string) {
    setResult(null)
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
    if (pending || selected.length === 0) return
    setLimitReached(false)
    setPending(true)
    try {
      const outcome = await runBoundedBatch([...selected], async policy => {
        const authoritative = await invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: policy.id } } })
        if (!authoritative.policy.deletable || authoritative.policy.credential_attachment_count !== 0 || authoritative.policy.role_attachment_count !== 0) throw new Error('Policy is no longer an unattached cleanup candidate')
        await invokeOperation('deleteReviewedAdminPolicy', { parameters: { path: { policy_id: policy.id } }, body: deletePolicyRequest(authoritative) })
      })
      setOpen(false)
      setSelection(new Set(outcome.failed.map(item => item.key.id).concat(outcome.indeterminate.map(item => item.key.id))))
      setResult(`${outcome.succeeded.length} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification.`)
      setFailures([
        ...outcome.failed.map(item => `${item.key.name}: deletion failed`),
        ...outcome.indeterminate.map(item => `${item.key.name}: deletion outcome needs verification`),
      ])
      await invalidateControl(client)
    } finally {
      setPending(false)
    }
  }

  return {
    candidates, selected, selection, open, pending, result, failures, limitReached, toggle, run,
    setOpen,
    selectUnattached: () => { setFailures([]); setLimitReached(false); setSelection(new Set(candidates.slice(0, batchOperationLimit).map(policy => policy.id))) },
    clearSelection: () => { setLimitReached(false); setSelection(new Set()) },
  }
}
