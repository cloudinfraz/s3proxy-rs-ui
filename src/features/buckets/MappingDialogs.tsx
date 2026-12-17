import { useQueryClient } from '@tanstack/react-query'
import type { Schema } from '../../api/control'
import { controlKeys } from '../../api/query-keys'
import { DestructiveDialog, ErrorBanner, Modal } from '../../components/control'
import BackendFinder from '../backends/BackendFinder'
import BackendSearch from '../backends/BackendSearch'
import { BackendSelectorPagination, type useBackendSelectorPage } from '../backends/backend-selector'
import IdentityFinder from '../identities/IdentityFinder'
import IdentityTypeahead from '../identities/IdentityTypeahead'
import { useFinderSync } from '../identities/use-finder-sync'
import { IdentitySelectorPagination, type useIdentitySelectorPage } from '../identities/identity-selector'
import { effectiveTarget, mappingDraft, type MappingDraft, type RoutingContext } from './routing'
import type { MappingForm } from './use-mapping-form'
import type { MappingRouting } from './use-mapping-routing'
import type { MappingWorkflow } from './use-mapping-workflow'

function target(value: MappingDraft, currentContext: RoutingContext | null) {
  if (!currentContext) return 'Routing metadata unavailable'
  const result = effectiveTarget(currentContext.identities.find(item => item.credential_id === value.owner), value.backend || null, currentContext)
  return `${result.source}: ${result.account || 'Unavailable'} / ${value.container || 'Not set'}${result.blocked ? ` (${result.blocked})` : ''}`
}

/** Bucket routing owners are enabled virtual identities (the picker lists `access_mode=virtual` and disables disabled ones). */
function mappingOwnerRefusal(identity: Schema['IdentityProjection']) {
  if (identity.access_mode !== 'virtual') return `Identity "${identity.s3_access_key}" is a direct identity. Bucket routing owners must be virtual identities.`
  if (!identity.enabled) return `Identity "${identity.s3_access_key}" is disabled and cannot be chosen as the owner.`
  return null
}

export default function MappingDialogs({ form, routing, workflow, identitySelector, backendSelector }: {
  form: MappingForm
  routing: MappingRouting
  workflow: MappingWorkflow
  identitySelector: ReturnType<typeof useIdentitySelectorPage>
  backendSelector: ReturnType<typeof useBackendSelectorPage>
}) {
  const client = useQueryClient()
  const ownerFinder = useFinderSync()
  const { operation, selected, draft, update } = form
  const { pending, stale, error, review, dismiss } = workflow
  const { capabilities, owner, backendQuery, context } = routing
  const ownerOption = owner ?? (form.knownOwner?.credential_id === draft.owner ? form.knownOwner : undefined)
  const ownerOptions = identitySelector.query.data?.items ?? []
  const backendOptions = backendSelector.query.data?.items ?? []
  const title = stale ? 'Mapping review expired' : review ? 'Confirm mapping change' : operation === 'create' ? 'Add bucket routing' : operation === 'edit' ? 'Edit mapping' : operation === 'delete' ? 'Remove mapping' : 'Mapping details'
  return <>
    {operation && operation !== 'delete' && <Modal title={title} description={operation === 'edit' ? 'Container, backend, prefix, and status may change. Alias and identity ownership remain fixed; changing ownership requires a new mapping.' : 'Routing metadata only. Changes do not move data or verify Azure access.'} onClose={dismiss} pending={pending}>
      {error && <ErrorBanner error={error} />}
      {stale ? <div className="dialog-actions"><button disabled={pending} onClick={dismiss}>Cancel</button><button className="primary" disabled={pending} onClick={workflow.reloadAfterConflict}>Reload and review</button></div>
        : (operation === 'create' || (operation === 'edit' && selected)) && !review ? <form className="operation-form" onSubmit={event => { void workflow.prepare(event) }}>
          <label>S3 bucket<input required value={draft.alias} readOnly={Boolean(selected)} onChange={event => update('alias', event.target.value)} /></label>
          <label>Azure container<input required value={draft.container} onChange={event => update('container', event.target.value)} /></label>
          <label>Identity<select required disabled={Boolean(selected)} value={draft.owner} onChange={event => { ownerFinder.drop(); update('owner', event.target.value); form.setKnownOwner(ownerOptions.find(item => item.credential_id === event.target.value) ?? null) }}><option value="">Select virtual identity (this page)</option>{ownerOption && !ownerOptions.some(item => item.credential_id === ownerOption.credential_id) && <option value={ownerOption.credential_id} disabled={!ownerOption.enabled}>{ownerOption.s3_access_key}{!ownerOption.enabled ? ' (disabled)' : ''}</option>}{ownerOptions.map(item => <option key={item.credential_id} value={item.credential_id} disabled={!item.enabled}>{item.s3_access_key}{!item.enabled ? ' (disabled)' : ''}</option>)}</select></label>
          {!selected && <IdentityTypeahead accessMode="virtual" selectedId={draft.owner} refuse={mappingOwnerRefusal} onChoose={identity => { ownerFinder.drop(); client.setQueryData(controlKeys.detail('identities', identity.credential_id!), identity); update('owner', identity.credential_id!); form.setKnownOwner(identity) }} />}
          {!selected && <IdentityFinder key={ownerFinder.epoch} controlRef={ownerFinder.ref} inForm choose={identity => { client.setQueryData(controlKeys.detail('identities', identity.credential_id!), identity); update('owner', identity.credential_id!); form.setKnownOwner(identity) }} refuse={mappingOwnerRefusal} />}
          {!selected && <IdentitySelectorPagination selector={identitySelector} pending={identitySelector.query.isFetching} />}
          <label>Backend override<select value={draft.backend} disabled={!capabilities.data?.backend_routing_enabled} onChange={event => update('backend', event.target.value)}><option value="">Inherit identity default</option>{backendQuery.data && !backendOptions.some(item => item.id === backendQuery.data?.id) && <option value={backendQuery.data.id} disabled={!backendQuery.data.enabled}>{backendQuery.data.name} / {backendQuery.data.azure_account}{!backendQuery.data.enabled ? ' (disabled)' : ''}</option>}{backendOptions.map(item => <option key={item.id} value={item.id} disabled={!item.enabled || !capabilities.data?.usable_registry_auth_modes.includes(item.auth_mode)}>{item.name} / {item.azure_account}{!item.enabled ? ' (disabled)' : ''}</option>)}</select></label>
          {capabilities.data?.backend_routing_enabled && <BackendSearch selector={backendSelector} choose={id => update('backend', id)} usable={item => item.enabled && capabilities.data.usable_registry_auth_modes.includes(item.auth_mode)} />}
          {capabilities.data?.backend_routing_enabled && <BackendFinder choose={id => update('backend', id)} usableAuthModes={capabilities.data.usable_registry_auth_modes} />}
          <BackendSelectorPagination selector={backendSelector} pending={backendSelector.query.isFetching} disabled={!capabilities.data?.backend_routing_enabled} />
          <label>Endpoint prefix<input value={draft.prefix} onChange={event => update('prefix', event.target.value)} /></label>
          {selected && <label className="checkbox-field"><input type="checkbox" checked={draft.enabled} onChange={event => update('enabled', event.target.checked)} /> Enabled</label>}
          <p className="mapping-target">{target(draft, context)}</p>
          <div className="dialog-actions"><button type="button" disabled={pending} onClick={dismiss}>Cancel</button><button className="primary" disabled={pending || !context}>{pending ? 'Loading review...' : 'Review changes'}</button></div>
        </form> : review ? <><dl className="mapping-detail"><dt>Alias</dt><dd>{review.draft.alias}</dd><dt>Previous target</dt><dd>{selected ? target(mappingDraft(selected), review.context) : 'New mapping'}</dd><dt>New target</dt><dd>{target(review.draft, review.context)}</dd><dt>Endpoint prefix</dt><dd>{selected?.endpoint_prefix ?? 'None'} to {review.draft.prefix || 'None'}</dd><dt>Status</dt><dd>{selected ? selected.enabled ? 'Enabled' : 'Disabled' : 'New'} to {review.draft.enabled ? 'Enabled' : 'Disabled'}</dd><dt>Owner references</dt><dd>{owner?.virtual_bucket_count ?? 'Unknown'} mappings / {owner?.policy_attachment_count ?? 'Unknown'} policy attachments</dd></dl><p>Only this mapping changes. Other mappings and existing Azure data are retained.</p><div className="dialog-actions"><button disabled={pending} onClick={workflow.discardReview}>Back</button><button className="primary" disabled={pending} onClick={() => { void workflow.persist() }}>{pending ? 'Saving...' : 'Confirm change'}</button></div></>
              : selected ? <><dl className="mapping-detail"><dt>Mapping ID</dt><dd>{selected.id}</dd><dt>S3 bucket</dt><dd>{selected.virtual_bucket_name}</dd><dt>Owner ID</dt><dd>{selected.credential_id}</dd><dt>Effective target</dt><dd>{target(mappingDraft(selected), context)}</dd><dt>Identity default backend</dt><dd>{selected.credential_default_backend_id ?? 'Legacy account'}</dd><dt>Endpoint prefix</dt><dd>{selected.endpoint_prefix ?? 'None'}</dd><dt>Status</dt><dd>{selected.enabled ? 'Enabled' : 'Disabled'}</dd></dl><div className="dialog-actions"><button onClick={dismiss}>Close</button></div></> : <p role="status">{pending ? 'Loading mapping...' : 'Mapping unavailable'}</p>}
    </Modal>}
    {operation === 'delete' && !selected && <Modal title={title} description="Loads authoritative mapping impact before removal." onClose={dismiss} pending={pending}>{error && <ErrorBanner error={error} />}<p role="status">{pending ? 'Loading mapping...' : 'Mapping unavailable'}</p></Modal>}
    {operation === 'delete' && selected && <DestructiveDialog title="Remove bucket routing" description="Removes only this owned mapping and its scoped policy. Azure containers, blobs and native versions are retained." confirmLabel={`Remove ${selected.virtual_bucket_name}`} pending={pending} onClose={dismiss} onConfirm={() => { void workflow.persist() }}><dl className="mapping-detail"><dt>S3 bucket</dt><dd>{selected.virtual_bucket_name}</dd><dt>Effective target</dt><dd>{target(mappingDraft(selected), context)}</dd><dt>Owner ID</dt><dd>{selected.credential_id}</dd></dl>{error && <ErrorBanner error={error} />}</DestructiveDialog>}
  </>
}
