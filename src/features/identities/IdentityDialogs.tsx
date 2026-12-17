import type { FormEvent } from 'react'
import { DestructiveDialog, ErrorBanner, Modal, RefreshButton } from '../../components/control'
import BackendFinder from '../backends/BackendFinder'
import BackendSearch from '../backends/BackendSearch'
import { BackendSelectorPagination, useBackendSelectorPage } from '../backends/backend-selector'
import { directMappingRemovalDescription } from './direct-mappings'
import { dependencyCounts, type Identity, type IdentityAction } from './identity-view'
import type { BackendChoice } from './use-backend-choice'
import type { identityBackendOptions, replacementIdentityDraft } from './payloads'

type BackendSelector = ReturnType<typeof useBackendSelectorPage>

/** Backend `<select>` plus its pager; the only difference between create/replace and edit is the empty option label. */
function BackendField({ emptyLabel, choice, selector }: { emptyLabel: string; choice: BackendChoice; selector: BackendSelector }) {
  const options: ReturnType<typeof identityBackendOptions> = choice.options
  return <>
    <label>Default backend<select name="default_backend_id" value={choice.selectedBackendId} onChange={event => choice.setSelectedBackendId(event.target.value)}><option value="">{emptyLabel}</option>{options.map(backend => <option key={backend.id} value={backend.id} disabled={backend.disabled}>{backend.label}</option>)}</select></label>
    <BackendSearch selector={selector} choose={choice.setSelectedBackendId} />
    <BackendFinder choose={choice.setSelectedBackendId} />
    <BackendSelectorPagination selector={selector} pending={selector.query.isFetching} />
  </>
}

export function IdentityCreateDialog({ draft, directMappingsOnly, virtualMapping, pending, indeterminate, error, choice, selector, submit, close }: {
  draft: ReturnType<typeof replacementIdentityDraft> | undefined
  directMappingsOnly: boolean
  virtualMapping: boolean
  pending: boolean
  indeterminate: 'create' | 'rotate' | null
  error: Error | null
  choice: BackendChoice
  selector: BackendSelector
  submit: (event: FormEvent<HTMLFormElement>) => void
  close: () => void
}) {
  return <Modal title={draft ? 'Create replacement' : directMappingsOnly ? 'Add direct mapping' : 'Create S3 identity'} description={draft ? 'Creates new credentials from reviewed settings. Mappings and policies are not copied; the original identity is unchanged.' : virtualMapping ? 'Creates server-generated S3 credentials for a new virtual bucket mapping.' : 'Creates metadata only and uses Managed Identity for Azure access.'} onClose={close} pending={pending}><form className="operation-form" onSubmit={submit}><label>Azure account<input name="azure_account" required pattern="[a-z0-9]{3,24}" autoComplete="off" defaultValue={draft?.azureAccount ?? ''} /></label>{directMappingsOnly ? <input type="hidden" name="access_mode" value="direct" /> : virtualMapping ? <label>Mode<input name="access_mode" value="virtual" readOnly /></label> : <div><label htmlFor="identity-create-mode">Mode</label><select id="identity-create-mode" name="access_mode" defaultValue={draft?.accessMode ?? 'direct'}><option value="direct">Direct</option><option value="virtual">Virtual</option></select></div>}<BackendField emptyLabel="Legacy account route" choice={choice} selector={selector} /><label className="checkbox-field"><input name="versioning_enabled" type="checkbox" defaultChecked={draft?.versioningEnabled ?? false} /> Versioning enabled</label>{error && <ErrorBanner error={error} />}<div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="primary" disabled={pending || indeterminate === 'create'}>{pending ? 'Creating...' : draft ? 'Create replacement' : directMappingsOnly ? 'Add mapping' : 'Create identity'}</button></div></form></Modal>
}

export function IdentityEditDialog({ identity, directMappingsOnly, pending, error, choice, selector, submit, close }: {
  identity: Identity
  directMappingsOnly: boolean
  pending: boolean
  error: Error | null
  choice: BackendChoice
  selector: BackendSelector
  submit: (event: FormEvent<HTMLFormElement>) => void
  close: () => void
}) {
  return <Modal title={directMappingsOnly ? 'Configure direct mapping' : 'Edit identity'} description="Access key, mode and secret are not changed by this form." onClose={close} pending={pending}><form className="operation-form" onSubmit={submit}>{directMappingsOnly && <label>Azure account<input name="azure_account" required pattern="[a-z0-9]{3,24}" readOnly={!identity.use_managed_identity} defaultValue={identity.azure_account} /></label>}<BackendField emptyLabel="Keep current selection" choice={choice} selector={selector} /><label className="checkbox-field"><input name="enabled" type="checkbox" disabled={identity.enabled === null} defaultChecked={identity.enabled === true} /> {identity.enabled === null ? 'Enabled state unavailable' : 'Enabled'}</label><label className="checkbox-field"><input name="versioning_enabled" type="checkbox" defaultChecked={identity.versioning_enabled} /> Versioning enabled</label>{error && <ErrorBanner error={error} />}<div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="primary" disabled={pending}>{pending ? 'Saving...' : 'Save'}</button></div></form></Modal>
}

export function IdentityConfirmDialog({ action, directMappingsOnly, indeterminate, pending, error, close, confirm }: {
  action: IdentityAction & { kind: 'rotate' | 'delete' }
  directMappingsOnly: boolean
  indeterminate: 'create' | 'rotate' | null
  pending: boolean
  error: Error | null
  close: () => void
  confirm: () => void
}) {
  return <DestructiveDialog title={action.kind === 'rotate' ? 'Rotate secret' : directMappingsOnly ? 'Remove direct mapping' : 'Delete identity'} description={action.kind === 'delete' ? directMappingsOnly ? directMappingRemovalDescription(action.identity) : `Revokes this identity and removes ${dependencyCounts(action.identity)}. Azure containers and blobs are retained.` : 'Immediately invalidates the current secret and parent-revision temporary credentials.'} confirmLabel={`${action.kind === 'rotate' ? indeterminate === 'rotate' ? 'Rotate again' : 'Rotate' : directMappingsOnly ? 'Remove' : 'Delete'} ${action.identity.s3_access_key}`} pending={pending} onClose={close} onConfirm={confirm}><p className="confirmation-name">{action.identity.s3_access_key}</p>{error && <ErrorBanner error={error} />}</DestructiveDialog>
}

export function IdentityDetailsDialog({ identity, fetching, refresh, close }: { identity: Identity | undefined; fetching: boolean; refresh: () => void; close: () => void }) {
  return <Modal title="Identity details" description="Read-only identity metadata and control-plane dependencies." onClose={close}>{identity ? <dl className="identity-details">
    <dt>Identity ID</dt><dd>{identity.credential_id ?? 'Unavailable'}</dd>
    <dt>Access key</dt><dd>{identity.s3_access_key}</dd>
    <dt>Mode</dt><dd>{identity.access_mode}</dd>
    <dt>Status</dt><dd>{identity.enabled === null ? 'Unavailable' : identity.enabled ? 'Enabled' : 'Disabled'}</dd>
    <dt>Azure account</dt><dd>{identity.azure_account}</dd>
    <dt>Default backend</dt><dd>{identity.default_backend_id ?? 'Legacy account route'}</dd>
    <dt>Versioning</dt><dd>{identity.versioning_enabled ? 'Enabled' : 'Disabled'}</dd>
    <dt>Virtual mappings</dt><dd>{identity.virtual_bucket_count ?? 'Unavailable'}</dd>
    <dt>Policy attachments</dt><dd>{identity.policy_attachment_count ?? 'Unavailable'}</dd>
  </dl> : <p role="status">Identity metadata unavailable.</p>}<RefreshButton pending={fetching} refresh={refresh} /></Modal>
}
