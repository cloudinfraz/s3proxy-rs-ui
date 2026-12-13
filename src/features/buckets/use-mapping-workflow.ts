import { useEffect, useRef, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { createMappingPayload, draftError, mappingDraft, updateMappingPayload, type MappingDraft, type RoutingContext } from './routing'
import type { MappingForm, MappingOperation } from './use-mapping-form'
import type { MappingRouting } from './use-mapping-routing'

export type MappingReview = { draft: MappingDraft; revision?: number; context: RoutingContext }

const toError = (cause: unknown) => new Error(cause instanceof Error ? cause.message : 'Mapping request failed')
const isConflict = (cause: unknown) => cause instanceof ApiError && cause.status === 409

/** Review request: reads the authoritative backend revision when the backend changes. */
async function reviewDraft(draft: MappingDraft, context: RoutingContext, selectedBackendId: string | null | undefined): Promise<MappingReview> {
  let revision: number | undefined
  let reviewedContext = context
  if (draft.backend && draft.backend !== selectedBackendId) {
    const backend = await invokeOperation('reviewMappingBackend', { parameters: { path: { id: draft.backend } } })
    if (backend.id !== draft.backend || !backend.enabled || !context.capabilities.usable_registry_auth_modes.includes(backend.auth_mode as Schema['BackendAuthMode'])) throw new Error('Selected backend is unavailable')
    revision = backend.revision
    reviewedContext = { ...context, backends: context.backends.map(item => item.id === backend.id ? { ...item, azure_account: backend.azure_account } : item) }
  }
  return { draft: { ...draft }, revision, context: reviewedContext }
}

/**
 * Lifecycle of the mapping dialogs on top of the shared reviewed-mutation hook: loading a
 * mapping, reviewing a draft, saving the immutable review and removing a mapping. Every
 * open, dismissal, deep-link intent and unmount supersedes in-flight work.
 */
export function useMappingWorkflow({ form, routing, requestedIdentityId, mappingIntent, consumeIntent, saved }: {
  form: MappingForm
  routing: MappingRouting
  requestedIdentityId: string | null
  mappingIntent: string | null
  consumeIntent: () => void
  saved: () => void
}) {
  const client = useQueryClient()
  const mutation = useReviewedMutation<MappingReview>()
  const { pending, stale, error, review } = mutation
  const { operation, selected } = form
  const { context, identities, requestedIdentityQuery } = routing
  const consumedMappingIntent = useRef<string | null>(null)

  function dismiss() {
    mutation.reset()
    form.close()
  }

  async function open(kind: Exclude<MappingOperation, 'create'>, id: string) {
    dismiss()
    form.setOperation(kind)
    await mutation.submit(() => invokeOperation('getVirtualMapping', { parameters: { path: { id } } }), { onSuccess: form.load, toError, isConflict })
  }

  /** Surfaces an error in the open form through the same lifecycle (no request is made). */
  function openCreate(initial: MappingDraft, notice?: Error) {
    mutation.reset()
    form.startCreate(initial)
    if (notice) void mutation.prepare(() => { throw notice }, { toError })
  }

  useEffect(() => {
    if (!mappingIntent || !context || requestedIdentityQuery.isFetching || consumedMappingIntent.current === mappingIntent) return
    consumedMappingIntent.current = mappingIntent
    const requestedIdentity = requestedIdentityId
      ? identities.find(identity => identity.credential_id === requestedIdentityId && identity.access_mode === 'virtual' && identity.enabled)
      : undefined
    consumeIntent()
    openCreate({ ...mappingDraft(), owner: requestedIdentity?.credential_id ?? '' }, requestedIdentity ? undefined : new Error('The requested identity is unavailable. Select an enabled virtual identity.'))
  }, [context, identities, mappingIntent, requestedIdentityId, requestedIdentityQuery.isFetching]) // eslint-disable-line react-hooks/exhaustive-deps

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || stale || !context) return
    await mutation.prepare(() => {
      const validation = draftError(form.draft, context, selected ?? undefined)
      if (validation) throw new Error(validation)
      return reviewDraft(form.draft, context, selected?.backend_id)
    }, { toError, isConflict })
  }

  async function persist() {
    if (pending || stale || (operation !== 'delete' && !review)) return
    await mutation.submit(async reviewed => {
      if (operation === 'delete' && selected) {
        await invokeOperation('deleteVirtualMapping', { parameters: { path: { id: selected.id } }, body: { expected_impact_token: selected.impact_token } })
      } else if (reviewed) {
        if (selected) await invokeOperation('updateVirtualMapping', { parameters: { path: { id: selected.id } }, body: updateMappingPayload(reviewed.draft, selected, reviewed.revision) })
        else await invokeOperation('createVirtualMapping', { body: createMappingPayload(reviewed.draft, reviewed.revision) })
      }
      await invalidateControl(client)
    }, { onSuccess: () => { dismiss(); saved() }, toError, isConflict })
  }

  function reloadAfterConflict() {
    if (selected) void open('edit', selected.id)
    else { dismiss(); void invalidateControl(client) }
  }

  return { pending, stale, error, review, dismiss, open, openCreate, prepare, persist, reloadAfterConflict, discardReview: mutation.discardReview }
}

export type MappingWorkflow = ReturnType<typeof useMappingWorkflow>
