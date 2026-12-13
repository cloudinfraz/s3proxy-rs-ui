import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import type { Identity } from './identity-view'
import type { IdentityData } from './use-identity-data'

/** The identity no longer matches what the operator reviewed, so it was not deleted. */
class ChangedSinceReviewError extends Error {}
/** The identity could not be read before its delete, so it was not deleted. */
class RecheckFailedError extends Error {}

type Reviewed = Readonly<{ mappings: number | null; attachments: number | null }>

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
  const [open, setOpen] = useState(false)
  const [limitReached, setLimitReached] = useState(false)
  /** Counts shown when the confirmation opened; a delete is sent only if the identity still matches them. */
  const [reviewed, setReviewed] = useState<ReadonlyMap<string, Reviewed>>(() => new Map())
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
    if (pending || selected.length === 0) return
    setLimitReached(false)
    const targets = [...selected]
    const shown = reviewed
    await mutation.submit(() => runBoundedBatch(targets, async identity => {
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
      const before = shown.get(identity.credential_id)
      const stillCandidate = current.access_mode === 'virtual' && (current.virtual_bucket_count === 0 || current.credential_id === readinessIdentityId)
      if (!before || !stillCandidate || current.s3_access_key !== identity.s3_access_key
        || current.virtual_bucket_count !== before.mappings || current.policy_attachment_count !== before.attachments) throw new ChangedSinceReviewError('Identity changed since review')
      try {
        await invokeOperation('deleteCredential', { parameters: { path: { access_key: identity.s3_access_key } } })
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) return
        throw cause
      }
    }), {
      onSuccess: async outcome => {
        setOpen(false)
        setSelection(new Set(outcome.failed.map(item => item.key.s3_access_key).concat(outcome.indeterminate.map(item => item.key.s3_access_key))))
        setResult(`${outcome.succeeded.length} deleted, ${outcome.failed.length} failed, ${outcome.indeterminate.length} need verification.`)
        setFailures([
          ...outcome.failed.map(failureText),
          ...outcome.indeterminate.map(item => `${item.key.s3_access_key}: deletion outcome needs verification`),
        ])
        await invalidateControl(client)
      },
      toError: () => new Error('Identity cleanup failed'),
      isConflict: () => false,
    })
  }

  return {
    candidates, selected, selection, open, result, failures, limitReached,
    toggle, selectListed, run,
    openDialog: () => {
      setReviewed(new Map(selected.flatMap(identity => identity.credential_id ? [[identity.credential_id, { mappings: identity.virtual_bucket_count, attachments: identity.policy_attachment_count }] as const] : [])))
      setOpen(true)
    },
    closeDialog: () => setOpen(false),
    clearSelection: () => { setLimitReached(false); setSelection(new Set()) },
    /** Semantic navigation boundary: drop the selection and close the bulk confirmation. */
    reset: () => { setLimitReached(false); setSelection(new Set()); setOpen(false) },
  }
}

export type IdentityCleanup = ReturnType<typeof useIdentityCleanup>
