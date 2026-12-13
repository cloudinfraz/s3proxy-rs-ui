import type { FormEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { IdentitySelectorPagination, type useIdentitySelectorPage } from '../identities/identity-selector'
import type { useCursorHistory } from '../lifecycle/use-cursor-history'
import type { RoleDraft, RoleLimits, RoleOperation, RolePolicy } from './role-state'
import TrustEditor from './TrustEditor'

type PolicyPage = { data?: { next_after_id: string | null }; isFetching: boolean }

/** Input form of the role dialog. All state is owned by the caller; selected owner and policy stay explicit by id. */
export default function RoleForm({ operation, draft, update, limits, identitySelector, policyOptions, policies, policyCursors, pending, ready, onSubmit, close }: {
  operation: RoleOperation
  draft: RoleDraft
  update: <Field extends keyof RoleDraft>(field: Field, value: RoleDraft[Field]) => void
  limits: RoleLimits
  identitySelector: ReturnType<typeof useIdentitySelectorPage>
  policyOptions: readonly RolePolicy[] | undefined
  policies: PolicyPage
  policyCursors: ReturnType<typeof useCursorHistory>
  pending: boolean
  ready: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  close: () => void
}) {
  const identities = identitySelector.query
  const nextPolicy = policies.data?.next_after_id
  return <form className="operation-form" onSubmit={onSubmit}>
    {operation === 'create' && <><label>Account ID<input required pattern="[0-9]{12}" maxLength={12} value={draft.account} onChange={event => { update('account', event.target.value); update('trust', draft.trust.map(statement => ({ ...statement, principals: [] }))) }} /></label><label>Role path<input required value={draft.path} maxLength={512} onChange={event => update('path', event.target.value)} /></label><label>Role name<input required maxLength={64} value={draft.name} onChange={event => update('name', event.target.value)} /></label><label>Resource owner<select required value={draft.owner} onChange={event => update('owner', event.target.value)}><option value="">Select identity</option>{identitySelector.items.map(identity => <option key={identity.credential_id} value={identity.credential_id} disabled={!identity.enabled}>{identity.s3_access_key}</option>)}</select></label></>}
    {(operation === 'create' || operation === 'settings') && <label>Maximum duration (seconds)<input type="number" required min={limits.min_duration_seconds} max={limits.max_duration_seconds} step={1} value={draft.duration} onChange={event => update('duration', event.target.value)} /></label>}
    {(operation === 'create' || operation === 'trust') && <><TrustEditor account={draft.account} statements={draft.trust} identities={identitySelector.items} change={value => update('trust', value)} /><IdentitySelectorPagination page={identitySelector.page} pending={identities.isFetching || identitySelector.selectedQuery.isFetching} canPrevious={identitySelector.canPrevious} canNext={identitySelector.canNext} previous={identitySelector.previous} next={identitySelector.next} /></>}
    {operation === 'trust' && <label className="checkbox-field"><input type="checkbox" required checked={draft.acknowledge} onChange={event => update('acknowledge', event.target.checked)} /> Replace all existing trust statements and conditions, including hidden values.</label>}
    {operation === 'enabled' && <label className="checkbox-field"><input type="checkbox" checked={draft.enabled} onChange={event => update('enabled', event.target.checked)} /> Enabled</label>}
    {(operation === 'attach' || operation === 'detach') && <><label>Policy<select required value={draft.policy} onChange={event => update('policy', event.target.value)}><option value="">Select policy</option>{policyOptions?.map(policy => <option key={policy.id} value={policy.id}>{policy.name}</option>)}</select></label>{operation === 'attach' && <div className="role-pagination"><button type="button" className="icon-button" aria-label="Previous policy page" title="Previous policy page" disabled={!policyCursors.canPrevious || policies.isFetching} onClick={() => { update('policy', ''); policyCursors.previous() }}><ChevronLeft size={16} /></button><span>Policy page {policyCursors.page}</span><button type="button" className="icon-button" aria-label="Next policy page" title="Next policy page" disabled={!policyCursors.canAdvance(nextPolicy) || policies.isFetching} onClick={() => { if (policyCursors.advance(nextPolicy)) update('policy', '') }}><ChevronRight size={16} /></button></div>}</>}
    {operation === 'retire' && <label>Maximum rows this batch<input type="number" required min={1} max={limits.max_retirement_batch} step={1} value={draft.batch} onChange={event => update('batch', event.target.value)} /></label>}
    <div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className="primary" disabled={pending || !ready}>{pending ? 'Refreshing review...' : 'Review change'}</button></div>
  </form>
}
