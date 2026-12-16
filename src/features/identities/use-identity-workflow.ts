import { runOwned } from '../../write-ownership'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import type { EphemeralCredentialMaterial } from '../../components/EphemeralCredentials'
import { useOneTimeCredential } from '../lifecycle/use-one-time-credential'
import type { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { createIdentityPayload, updateIdentityPayload } from './payloads'
import { createDirectMappingPayload, updateDirectMappingPayload } from './direct-mappings'
import { isNonBlank, isValidCredentialId, mappingCreationPath, requestsVirtualIdentity } from './credential-mapping-workflow'
import { IndeterminateIdentityError, identityDeleteFailure, identityFailure } from './identity-failures'
import type { Identity, IdentityAction } from './identity-view'
import type { BackendChoice } from './use-backend-choice'

type CreatedCredentialMaterial = EphemeralCredentialMaterial & { credentialId: string; accessMode: Schema['CredentialAccessMode'] }

/**
 * Lifecycle of the identities page: dialogs, create/rotate/update/delete requests, the one-time
 * credential and the semantic navigation boundary. The one-time secret is owned here by
 * `useOneTimeCredential` (one state slot) and is only returned as `oneTime` for the page to hand to
 * `EphemeralCredentials`; presentation components never receive it (docs/mutation-lifecycles.md, section 8).
 */
export function useIdentityWorkflow({ mutation, backend, directMappingsOnly, unmappedOnly, readinessIdentityId, resetCleanup }: {
  mutation: ReturnType<typeof useReviewedMutation<never>>
  backend: BackendChoice
  directMappingsOnly: boolean
  /** "Unmapped virtual only" (US6): a view change is a navigation boundary like Direct. */
  unmappedOnly: boolean
  readinessIdentityId: string | null
  /** Called at the semantic navigation boundary, before `dismiss()`. */
  resetCleanup: () => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const virtualMappingWorkflow = useRef(requestsVirtualIdentity(searchParams))
  const [detailsKey, setDetailsKey] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [action, setAction] = useState<IdentityAction | null>(null)
  const { selectedBackendId, setSelectedBackendId, options: backendOptions } = backend
  // One-time secret material lives only in this hook's state slot (see docs/mutation-lifecycles.md, "Secret lifetime").
  const credential = useOneTimeCredential<CreatedCredentialMaterial>()
  const oneTime = credential.material
  const { pending } = mutation
  // Validation problems found before any request is sent; request failures live in the mutation state.
  const [formError, setFormError] = useState<Error | null>(null)
  const error = formError ?? mutation.error
  const indeterminate = mutation.error instanceof IndeterminateIdentityError ? mutation.error.recovery : null

  useEffect(() => {
    if (!virtualMappingWorkflow.current) return
    setCreating(true)
    setSearchParams({}, { replace: true })
  }, [setSearchParams])

  function dismiss() {
    mutation.reset()
    credential.clear()
    virtualMappingWorkflow.current = false
    setDetailsKey(null)
    setCreating(false)
    setAction(null)
    setSelectedBackendId('')
    setFormError(null)
  }

  // Semantic navigation boundary on the same route path: the view filter and the readiness deep link.
  // The mapping flow's own `create`/`return` params and their normalization are deliberately not part of
  // the key. A change invalidates both lifecycles (request generation and credential token) and removes any
  // displayed material before paint. A path change unmounts the page (the shell keys the outlet by pathname).
  const navigationKey = JSON.stringify([directMappingsOnly, unmappedOnly, readinessIdentityId])
  const boundKey = useRef(navigationKey)
  useLayoutEffect(() => {
    if (boundKey.current === navigationKey) return
    boundKey.current = navigationKey
    resetCleanup()
    dismiss()
  }, [navigationKey]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Runs on the failure path of the current request only; a lost create response also refreshes the list. */
  function failureOf(operation: string, recovery?: 'create' | 'rotate') {
    return (cause: unknown) => {
      const failure = identityFailure(cause, operation, recovery)
      if (failure instanceof IndeterminateIdentityError && recovery === 'create') void invalidateControl(queryClient)
      return failure
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const backendId = selectedBackendId
    if (backendId && !backendOptions.some(option => option.id === backendId && !option.disabled)) {
      setFormError(new Error('Select an enabled backend or the legacy account route.'))
      return
    }
    setFormError(null)
    const token = credential.begin()
    await mutation.submit((_, isCurrent) => runOwned(isCurrent, () => invokeOperation('createCredential', {
      body: (directMappingsOnly ? createDirectMappingPayload : createIdentityPayload)({
        azureAccount: String(form.get('azure_account')),
        accessMode: String(form.get('access_mode')) as Schema['CredentialAccessMode'],
        versioningEnabled: form.get('versioning_enabled') === 'on',
        defaultBackendId: backendId,
      }),
    })), {
      onSuccess: async result => {
        if (!isNonBlank(result.s3_access_key) || !isNonBlank(result.s3_secret_key)) throw new Error('The server did not return one-time credentials')
        if (virtualMappingWorkflow.current && (result.access_mode !== 'virtual' || !isValidCredentialId(result.credential_id))) throw new Error('The server did not return a virtual identity for bucket routing')
        const refreshBeforeHandoff = virtualMappingWorkflow.current
        setCreating(false)
        setAction(null)
        credential.receive(token, { credentialId: result.credential_id, accessMode: result.access_mode, accessKey: result.s3_access_key, secretKey: result.s3_secret_key, endpoint: result.s3_endpoint })
        if (refreshBeforeHandoff) await invalidateControl(queryClient)
        else void invalidateControl(queryClient)
      },
      toError: failureOf('Identity creation', 'create'),
      isConflict: () => false,
    })
  }

  async function confirm(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!action || pending) return
    setFormError(null)
    const target = action
    const operationName = target.kind === 'rotate' ? 'Secret rotation' : target.kind === 'replace' ? 'Identity replacement' : target.kind === 'delete' ? 'Identity delete' : 'Identity update'
    if (target.kind === 'rotate') {
      const token = credential.begin()
      await mutation.submit((_, isCurrent) => {
        if (!target.identity.credential_id) throw new Error('Identity has no stable identifier')
        return runOwned(isCurrent, () => invokeOperation('rotateCredentialSecret', { parameters: { path: { credential_id: target.identity.credential_id! } } }))
      }, {
        onSuccess: result => {
          if (result.credential_id !== target.identity.credential_id || result.s3_access_key !== target.identity.s3_access_key || !isNonBlank(result.s3_secret_key)) throw new Error('The server returned invalid rotated credentials')
          setAction(null)
          credential.receive(token, { credentialId: result.credential_id, accessMode: target.identity.access_mode, accessKey: result.s3_access_key, secretKey: result.s3_secret_key })
          void invalidateControl(queryClient)
        },
        toError: failureOf(operationName, 'rotate'),
        isConflict: () => false,
      })
      return
    }
    const form = target.kind === 'edit' ? new FormData(event?.currentTarget) : null
    await mutation.submit(async (_, isCurrent) => {
      if (target.kind === 'edit' && form) {
        const input = {
          identity: target.identity,
          azureAccount: String(form.get('azure_account') ?? target.identity.azure_account),
          enabled: target.identity.enabled === null ? null : form.get('enabled') === 'on',
          versioningEnabled: form.get('versioning_enabled') === 'on',
          defaultBackendId: backendOptions.some(option => option.id === selectedBackendId && !option.disabled) ? selectedBackendId : '',
        }
        await runOwned(isCurrent, () => invokeOperation('updateCredential', {
          parameters: { path: { access_key: target.identity.s3_access_key } },
          body: directMappingsOnly ? updateDirectMappingPayload(input) : updateIdentityPayload(input),
        }))
      } else if (target.kind === 'delete') {
        await runOwned(isCurrent, () => invokeOperation('deleteCredential', { parameters: { path: { access_key: target.identity.s3_access_key } } }))
      }
      // The write reached the server: refresh even if the user has since left this dialog.
      void invalidateControl(queryClient)
    }, {
      onSuccess: () => { if (target.kind !== 'replace') dismiss() },
      toError: target.kind === 'delete' ? identityDeleteFailure : failureOf(operationName),
      isConflict: () => false,
    })
  }

  function acknowledgeCredentials() {
    if (!oneTime) return
    const destination = virtualMappingWorkflow.current && oneTime.accessMode === 'virtual'
      ? mappingCreationPath(oneTime.credentialId)
      : null
    // acknowledge() empties the secret slot with flushSync before the callback runs, so the DOM no longer holds it when navigating.
    credential.acknowledge(() => {
      dismiss()
      if (destination) navigate(destination)
    })
  }

  return {
    /** True while this page was opened by the virtual-mapping flow; cleared by `dismiss()`. Read at render, as before the split. */
    isVirtualMapping: () => virtualMappingWorkflow.current,
    detailsKey, creating, action, oneTime, error, indeterminate, pending,
    dismiss, create, confirm, acknowledgeCredentials,
    openCreate: () => { dismiss(); setCreating(true) },
    openDetails: (identity: Identity) => { dismiss(); setSelectedBackendId(identity.default_backend_id ?? ''); setDetailsKey(identity.credential_id ?? identity.s3_access_key) },
    openAction: (next: IdentityAction) => {
      dismiss()
      if (next.kind === 'edit' || next.kind === 'replace') setSelectedBackendId(next.identity.default_backend_id ?? '')
      setAction(next)
    },
  }
}
