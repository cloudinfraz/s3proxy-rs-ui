import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { batchOperationLimit, runBoundedBatch } from '../operations/batch'
import type { IdentityData } from './use-identity-data'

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
  const [result, setResult] = useState<string | null>(null)
  const [failures, setFailures] = useState<readonly string[]>([])
  const items = [...(data.identities.data ?? []), ...(data.readiness.data && !data.readinessFromPage ? [data.readiness.data] : [])]
  const candidates = items.filter((identity, index, all) => identity.access_mode === 'virtual' && (identity.virtual_bucket_count === 0 || identity.credential_id === readinessIdentityId) && all.findIndex(candidate => candidate.credential_id === identity.credential_id) === index)
  const selected = candidates.filter(identity => selection.has(identity.s3_access_key))

  function toggle(accessKey: string) {
    setResult(null)
    setFailures([])
    setSelection(current => {
      const next = new Set(current)
      if (next.has(accessKey)) next.delete(accessKey)
      else if (next.size < batchOperationLimit) next.add(accessKey)
      return next
    })
  }

  function selectListed() {
    setFailures([])
    setSelection(new Set(candidates.slice(0, batchOperationLimit).map(identity => identity.s3_access_key)))
  }

  async function run() {
    if (pending || selected.length === 0) return
    const targets = [...selected]
    await mutation.submit(() => runBoundedBatch(targets, async identity => {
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
          ...outcome.failed.map(item => `${item.key.s3_access_key}: deletion failed`),
          ...outcome.indeterminate.map(item => `${item.key.s3_access_key}: deletion outcome needs verification`),
        ])
        await invalidateControl(client)
      },
      toError: () => new Error('Identity cleanup failed'),
      isConflict: () => false,
    })
  }

  return {
    candidates, selected, selection, open, result, failures,
    toggle, selectListed, run,
    openDialog: () => setOpen(true),
    closeDialog: () => setOpen(false),
    clearSelection: () => setSelection(new Set()),
    /** Semantic navigation boundary: drop the selection and close the bulk confirmation. */
    reset: () => { setSelection(new Set()); setOpen(false) },
  }
}

export type IdentityCleanup = ReturnType<typeof useIdentityCleanup>
