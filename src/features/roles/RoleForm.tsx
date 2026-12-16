import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { ExactFinder, type ExactFinderControl } from '../find/exact-finder'
import { policyFinderProps } from '../policies/policy-lookup'
import type { PolicyDetail } from '../policies/policy-state'
import IdentityFinder from '../identities/IdentityFinder'
import { IdentitySelectorPagination, type useIdentitySelectorPage } from '../identities/identity-selector'
import type { useCursorHistory } from '../lifecycle/use-cursor-history'
import type { RoleDraft, RoleLimits, RoleOperation, RolePolicy } from './role-state'
import TrustEditor from './TrustEditor'

type PolicyPage = { data?: { next_after_id: string | null }; isFetching: boolean }

/** Input form of the role dialog. All state is owned by the caller; selected owner and policy stay explicit by id. */
export default function RoleForm({ operation, draft, update, addTrustPrincipal, found, setFound, finder, attached, limits, identitySelector, policyOptions, policies, policyCursors, pending, ready, onSubmit, close }: {
  operation: RoleOperation
  draft: RoleDraft
  update: <Field extends keyof RoleDraft>(field: Field, value: RoleDraft[Field]) => void
  addTrustPrincipal: (statementId: string, principal: string) => void
  /** Policy chosen by the exact find (attach only) and the setter; `finder` cancels an in-flight find. */
  found: RolePolicy | null
  setFound: (policy: RolePolicy | null) => void
  finder: RefObject<ExactFinderControl | null>
  attached: readonly RolePolicy[]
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
  const [focusReview, setFocusReview] = useState(0)
  const reviewButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (focusReview > 0) reviewButton.current?.focus() }, [focusReview])
  function chooseFound({ policy }: PolicyDetail) {
    if (attached.some(item => item.id === policy.id)) return `Policy "${policy.name}" is already attached to this role.`
    setFound({ id: policy.id, name: policy.name, revision: policy.revision }); update('policy', policy.id); setFocusReview(value => value + 1)
    return `Policy "${policy.name}" found and selected. Review the change.`
  }
  // A page change cancels an in-flight find so its late result cannot replace a choice made on the new page.
  function pagePolicies(change: () => void) { finder.current?.cancel(); setFound(null); update('policy', ''); change() }
  const foundOffPage = found !== null && !policyOptions?.some(item => item.id === found.id)
  // The finder has its own form, so it sits beside the role form, never inside it (nested forms are invalid).
  return <>
  {operation === 'attach' && <ExactFinder controlRef={finder} {...policyFinderProps} onFound={chooseFound} />}
  <form className="operation-form" onSubmit={onSubmit}>
    {operation === 'create' && <><label>Account ID<input required pattern="[0-9]{12}" maxLength={12} value={draft.account} onChange={event => { update('account', event.target.value); update('trust', draft.trust.map(statement => ({ ...statement, principals: [] }))) }} /></label><label>Role path<input required value={draft.path} maxLength={512} onChange={event => update('path', event.target.value)} /></label><label>Role name<input required maxLength={64} value={draft.name} onChange={event => update('name', event.target.value)} /></label><label>Resource owner<select required value={draft.owner} onChange={event => update('owner', event.target.value)}><option value="">Select identity</option>{identitySelector.items.map(identity => <option key={identity.credential_id} value={identity.credential_id} disabled={!identity.enabled}>{identity.s3_access_key}</option>)}</select></label><IdentityFinder inForm choose={identity => { identitySelector.retain(identity); update('owner', identity.credential_id!) }} refuse={identity => identity.enabled ? null : `Identity "${identity.s3_access_key}" is disabled and cannot be chosen as the owner.`} /></>}
    {(operation === 'create' || operation === 'settings') && <label>Maximum duration (seconds)<input type="number" required min={limits.min_duration_seconds} max={limits.max_duration_seconds} step={1} value={draft.duration} onChange={event => update('duration', event.target.value)} /></label>}
    {(operation === 'create' || operation === 'trust') && <><TrustEditor account={draft.account} statements={draft.trust} identities={identitySelector.items} change={value => update('trust', value)} addPrincipal={addTrustPrincipal} /><IdentitySelectorPagination page={identitySelector.page} pending={identities.isFetching || identitySelector.selectedQuery.isFetching} canPrevious={identitySelector.canPrevious} canNext={identitySelector.canNext} previous={identitySelector.previous} next={identitySelector.next} /></>}
    {operation === 'trust' && <label className="checkbox-field"><input type="checkbox" required checked={draft.acknowledge} onChange={event => update('acknowledge', event.target.checked)} /> Replace all existing trust statements and conditions, including hidden values.</label>}
    {operation === 'enabled' && <label className="checkbox-field"><input type="checkbox" checked={draft.enabled} onChange={event => update('enabled', event.target.checked)} /> Enabled</label>}
    {(operation === 'attach' || operation === 'detach') && <><label>Policy<select required value={draft.policy} onChange={event => update('policy', event.target.value)}><option value="">Select policy</option>{found && foundOffPage && operation === 'attach' && <option value={found.id}>{`${found.name} (found)`}</option>}{policyOptions?.map(policy => <option key={policy.id} value={policy.id}>{policy.name}</option>)}</select></label>{operation === 'attach' && <div className="role-pagination"><button type="button" className="icon-button" aria-label="Previous policy page" title="Previous policy page" disabled={!policyCursors.canPrevious || policies.isFetching} onClick={() => pagePolicies(policyCursors.previous)}><ChevronLeft size={16} /></button><span>Policy page {policyCursors.page}</span><button type="button" className="icon-button" aria-label="Next policy page" title="Next policy page" disabled={!policyCursors.canAdvance(nextPolicy) || policies.isFetching} onClick={() => { if (policyCursors.canAdvance(nextPolicy)) pagePolicies(() => { policyCursors.advance(nextPolicy) }) }}><ChevronRight size={16} /></button></div>}</>}
    {operation === 'retire' && <label>Maximum rows this batch<input type="number" required min={1} max={limits.max_retirement_batch} step={1} value={draft.batch} onChange={event => update('batch', event.target.value)} /></label>}
    <div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button ref={reviewButton} className="primary" disabled={pending || !ready}>{pending ? 'Refreshing review...' : 'Review change'}</button></div>
  </form>
  </>
}
