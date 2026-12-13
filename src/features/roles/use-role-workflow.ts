import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { createRoleRequest, mutationRequest, validateRoleDraft, type RoleDetail, type RoleDraft, type RoleLimits, type RoleOperation, type RolePolicy } from './role-state'
import { invokeRoleMutation } from './role-operations'

/** Authoritative input of one review. The draft (including write-only trust values) is never copied into it. */
export type RoleReview = { detail?: RoleDetail; policy?: RolePolicy }
type Outcome = { detail: RoleDetail | null; retired: number | null }

/** A 409 on save: the cache was invalidated and the role re-read; `latest` is null when that read failed. */
class RoleConflict extends Error {
  readonly latest: RoleDetail | null
  readonly refreshFailed: boolean
  constructor(original: Error, latest: RoleDetail | null, refreshFailed: boolean) {
    super(original.message)
    this.latest = latest
    this.refreshFailed = refreshFailed
  }
}

const isApiConflict = (cause: unknown) => cause instanceof ApiError && cause.status === 409

/**
 * Lifecycle of one role dialog on top of the shared reviewed-mutation hook. Preparing a review
 * re-reads authoritative state; any failure drops the review (re-review is required, see
 * docs/mutation-lifecycles.md section 5). Unmount supersedes all in-flight work.
 */
export function useRoleWorkflow({ operation, initial, limits, draft, dependenciesReady, loadOwner, loadPolicy, changed, close }: {
  operation: RoleOperation
  initial?: RoleDetail
  limits: RoleLimits
  draft: RoleDraft
  dependenciesReady: boolean
  /** Refetches the owner list (create only); throws when the selected owner is unavailable. */
  loadOwner: () => Promise<void>
  /** Refetches policy options (attach only) and returns the selected one. */
  loadPolicy: () => Promise<RolePolicy | undefined>
  changed: (detail: RoleDetail | null) => void
  close: () => void
}) {
  const client = useQueryClient()
  const mutation = useReviewedMutation<RoleReview>()
  const [retired, setRetired] = useState<{ count: number; detail: RoleDetail } | null>(null)
  const { pending, error, review } = mutation

  async function readReview(): Promise<RoleReview> {
    if (operation === 'create') {
      await loadOwner()
      createRoleRequest(draft, limits)
      return {}
    }
    if (!initial) throw new Error('Role review is unavailable')
    const detail = await invokeOperation('getAdminRole', { parameters: { path: { role_id: initial.role.id } } })
    let policy: RolePolicy | undefined
    if (operation === 'attach') policy = await loadPolicy()
    else if (operation === 'detach') policy = detail.policies.find(item => item.id === draft.policy)
    mutationRequest(operation, draft, detail, policy)
    return { detail, policy }
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !dependenciesReady) return
    await mutation.prepare(() => {
      const validation = validateRoleDraft(operation, draft, limits)
      if (validation) throw new Error(validation)
      return readReview()
    }, { toError: cause => new Error(cause instanceof Error ? cause.message : 'Role review failed') })
  }

  async function save(reviewed: Readonly<RoleReview> | null): Promise<Outcome> {
    if (operation === 'create') {
      const detail = await invokeOperation('createAdminRole', { body: createRoleRequest(draft, limits) })
      void invalidateControl(client)
      return { detail, retired: null }
    }
    if (!reviewed?.detail) throw new Error('Role review is unavailable')
    const result = await invokeRoleMutation(operation, draft, reviewed.detail, reviewed.policy)
    void invalidateControl(client)
    return { detail: result.detail, retired: result.retired_sessions }
  }

  /** Conflict recovery stays inside the request so the dialog is pending until it settles. */
  async function recoverConflict(cause: unknown, isCurrent: () => boolean): Promise<unknown> {
    if (!isApiConflict(cause)) return cause
    await invalidateControl(client)
    if (!isCurrent()) return cause
    if (!initial) return new RoleConflict(cause as Error, null, false)
    try {
      return new RoleConflict(cause as Error, await invokeOperation('getAdminRole', { parameters: { path: { role_id: initial.role.id } } }), false)
    } catch {
      return new RoleConflict(cause as Error, null, true)
    }
  }

  async function persist() {
    if (pending || !review) return
    await mutation.submit(async (reviewed, isCurrent) => {
      try { return await save(reviewed) } catch (cause) { throw await recoverConflict(cause, isCurrent) }
    }, {
      onSuccess: outcome => {
        changed(outcome.detail)
        if (operation === 'create') { close(); return }
        if (operation === 'retire') {
          if (!outcome.detail || outcome.retired === null) throw new Error('Retirement outcome unavailable; refresh the role before retrying')
          setRetired({ count: outcome.retired, detail: outcome.detail })
        } else close()
      },
      toError: cause => cause instanceof RoleConflict && cause.refreshFailed
        ? new Error('The role changed, but current details could not be refreshed.')
        : new Error(cause instanceof Error ? cause.message : 'Role change failed'),
      isConflict: () => false,
      dropReviewOnFailure: true,
      onFailed: cause => { if (cause instanceof RoleConflict && cause.latest) changed(cause.latest) },
    })
  }

  return { pending, error, review, retired, prepare, persist, discardReview: mutation.discardReview, reviewNextBatch: () => { setRetired(null) } }
}
