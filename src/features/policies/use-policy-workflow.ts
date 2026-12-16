import { runOwned } from '../../write-ownership'
import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { createPolicyRequest, deletePolicyRequest, updatePolicyRequest, validationRequest, type PolicyDetail } from './policy-state'

export type PolicyOperation = 'create' | 'edit' | 'delete'
type Validation = Schema['AdminPolicyDraftValidationResponse']
export type PolicyReview = {
  authoritative: PolicyDetail | null
  request: Schema['AdminPolicyCreateRequest'] | Schema['ReviewPolicyUpdateRequest'] | Schema['ReviewPolicyDeleteRequest']
  validation: Validation | null
}

/** Server validation reported findings; carried so the form can list them. */
class ValidationFindings extends Error {
  readonly validation: Validation
  constructor(validation: Validation) {
    super('Resolve the server validation findings before review')
    this.validation = validation
  }
}

/** Thrown to stop a superseded multi-step request; the shared hook drops its failure. */
const superseded = new Error('Superseded')
const isApiConflict = (cause: unknown) => cause instanceof ApiError && cause.status === 409

/**
 * Lifecycle of one policy dialog on top of the shared reviewed-mutation hook. Every draft change
 * supersedes in-flight validation and drops the review and error (a validation describes one
 * specific document). A conflict on save is a non-blocking stale notice: the draft is kept and
 * a new review may be prepared immediately (unlike the blocking stale state of the shared model).
 */
export function usePolicyWorkflow({ operation, initial, draftName, description, document, changed }: {
  operation: PolicyOperation
  initial?: PolicyDetail
  draftName: string
  description: string
  document: string
  changed: (detail: PolicyDetail | null) => void
}) {
  const client = useQueryClient()
  const mutation = useReviewedMutation<PolicyReview>()
  const [findings, setFindings] = useState<Validation | null>(null)
  const [stale, setStale] = useState(false)
  const { pending, error, review } = mutation

  /** Wraps one draft edit: cancels everything in flight and clears review, findings and error. */
  function changeDraft(change: () => void) {
    mutation.reset()
    setFindings(null)
    change()
  }

  async function readReview(isCurrent: () => boolean): Promise<PolicyReview> {
    const createRequest = operation === 'create' ? createPolicyRequest(draftName, description, document) : null
    let validation: Validation | null = null
    if (operation !== 'delete') {
      validation = await invokeOperation('validateAdminPolicyDraft', { body: validationRequest(document, 'managed_policy') })
      if (!isCurrent()) throw superseded
      if (!validation.valid) throw new ValidationFindings(validation)
    }
    if (operation === 'create') {
      if (!createRequest) throw new Error('Policy review is unavailable')
      return { authoritative: null, request: createRequest, validation }
    }
    if (!initial) throw new Error('Policy review is unavailable')
    const authoritative = await invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: initial.policy.id } } })
    if (!isCurrent()) throw superseded
    return { authoritative, request: operation === 'edit' ? updatePolicyRequest(authoritative, description, document) : deletePolicyRequest(authoritative), validation }
  }

  async function prepare(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (pending) return
    setStale(false)
    await mutation.prepare(readReview, {
      onPrepared: () => { setFindings(null) },
      toError: cause => cause instanceof ValidationFindings ? cause : cause instanceof Error ? cause : new Error('Policy review failed'),
      onFailed: cause => { if (cause instanceof ValidationFindings) setFindings(cause.validation) },
    })
  }

  async function save(reviewed: Readonly<PolicyReview>, isCurrent: () => boolean): Promise<PolicyDetail | null> {
    if (operation === 'create') return invokeOperation('createAdminPolicy', { body: reviewed.request as Schema['AdminPolicyCreateRequest'] })
    if (!reviewed.authoritative) throw new Error('Policy review is unavailable')
    const input = { parameters: { path: { policy_id: reviewed.authoritative.policy.id } }, body: reviewed.request as Schema['ReviewPolicyUpdateRequest'] | Schema['ReviewPolicyDeleteRequest'] }
    const response = operation === 'edit'
      ? await runOwned(isCurrent, () => invokeOperation('updateReviewedAdminPolicy', { ...input, body: input.body as Schema['ReviewPolicyUpdateRequest'] }))
      : await runOwned(isCurrent, () => invokeOperation('deleteReviewedAdminPolicy', { ...input, body: input.body as Schema['ReviewPolicyDeleteRequest'] }))
    return response.detail
  }

  async function persist() {
    if (!review || pending) return
    await mutation.submit(async (reviewed, isCurrent) => {
      if (!reviewed) throw new Error('Policy review is unavailable')
      try { return await save(reviewed, isCurrent) } catch (cause) {
        if (isApiConflict(cause)) await invalidateControl(client)
        throw cause
      }
    }, {
      onSuccess: async result => { await invalidateControl(client); changed(result) },
      toError: cause => cause instanceof Error ? cause : new Error('Policy change failed'),
      isConflict: () => false,
      dropReviewOnFailure: true,
      onFailed: cause => { if (isApiConflict(cause)) setStale(true) },
    })
  }

  return { pending, error, review, findings, stale, changeDraft, prepare, persist, discardReview: mutation.discardReview }
}
