import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { ExactFinder, type ExactFinderControl } from '../find/exact-finder'
import { PickerPager, PickerPagingText, serverOrder } from '../find/picker-paging'
import PolicyTypeahead from '../policies/PolicyTypeahead'
import { policyFinderProps } from '../policies/policy-lookup'
import type { PolicyDetail } from '../policies/policy-state'
import IdentityFinder from '../identities/IdentityFinder'
import IdentityTypeahead from '../identities/IdentityTypeahead'
import { useFinderSync } from '../identities/use-finder-sync'
import { IdentitySelectorPagination, type useIdentitySelectorPage } from '../identities/identity-selector'
import type { useCursorHistory } from '../lifecycle/use-cursor-history'
import type { RoleDraft, RoleLimits, RoleOperation, RolePolicy } from './role-state'
import TrustEditor from './TrustEditor'

type PolicyPage = { data?: { items: readonly unknown[]; next_after_id: string | null }; isFetching: boolean; isError: boolean }

/** Input form of the role dialog. All state is owned by the caller; selected owner and policy stay explicit by id. */
export default function RoleForm({ operation, draft, update, addTrustPrincipal, chosen, setChosen, found, setFound, finder, attached, limits, identitySelector, policyOptions, policies, policyCursors, pending, ready, onSubmit, close }: {
  operation: RoleOperation
  draft: RoleDraft
  update: <Field extends keyof RoleDraft>(field: Field, value: RoleDraft[Field]) => void
  addTrustPrincipal: (statementId: string, principal: string) => void
  /** Policy chosen for attach (from a page or the exact find), kept while paging the options; `finder` cancels an in-flight find. */
  chosen: RolePolicy | null
  setChosen: (policy: RolePolicy | null) => void
  /** Policy last found by exact name; it stays offered after another pick. */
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
  const ownerFinder = useFinderSync()
  const refuseDisabledOwner = (identity: { enabled: boolean; s3_access_key: string }) => identity.enabled ? null : `Identity "${identity.s3_access_key}" is disabled and cannot be chosen as the owner.`
  const nextPolicy = policies.data?.next_after_id
  // Bumped when the choice is made anywhere but the exact finder, so its old "found and selected" status is dropped.
  const [finderEpoch, setFinderEpoch] = useState(0)
  const [typeaheadEpoch, setTypeaheadEpoch] = useState(0)
  const [focusReview, setFocusReview] = useState(0)
  const reviewButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (focusReview > 0) reviewButton.current?.focus() }, [focusReview])
  function chooseFound({ policy }: PolicyDetail) {
    if (attached.some(item => item.id === policy.id)) return `Policy "${policy.name}" is already attached to this role.`
    const summary = { id: policy.id, name: policy.name, revision: policy.revision }
    setTypeaheadEpoch(value => value + 1); setChosen(summary); setFound(summary); update('policy', policy.id); setFocusReview(value => value + 1)
    return `Policy "${policy.name}" found and selected. Review the change.`
  }
  // A typeahead match becomes the retained explicit choice, like a found one (009 T008, T014); focus stays in the combobox (APG).
  function chooseTyped(policy: RolePolicy) { finder.current?.cancel(); setFinderEpoch(value => value + 1); setChosen(policy); setFound(policy); update('policy', policy.id) }
  // A page change cancels an in-flight find so its late result cannot replace the retained choice; the choice itself stays (009 T008).
  function pagePolicies(change: () => void) { finder.current?.cancel(); change() }
  const extraOptions = [found, chosen].filter((policy, index, all): policy is RolePolicy => policy !== null && !attached.some(item => item.id === policy.id) && !policyOptions?.some(item => item.id === policy.id) && all.findIndex(other => other?.id === policy.id) === index)
  function choosePolicy(id: string) { finder.current?.cancel(); setFinderEpoch(value => value + 1); update('policy', id); setChosen(policyOptions?.find(item => item.id === id) ?? (id === found?.id ? found : chosen?.id === id ? chosen : null)) }
  // The finder has its own form, so it sits beside the role form, never inside it (nested forms are invalid).
  return <>
  {operation === 'attach' && <><PolicyTypeahead key={typeaheadEpoch} kind="role" selectedId={draft.policy} excluded={new Set(attached.map(item => item.id))} onChoose={chooseTyped} /><ExactFinder key={finderEpoch} controlRef={finder} {...policyFinderProps} onFound={chooseFound} /></>}
  <form className="operation-form" onSubmit={onSubmit}>
    {operation === 'create' && <><label>Account ID<input required pattern="[0-9]{12}" maxLength={12} value={draft.account} onChange={event => { update('account', event.target.value); update('trust', draft.trust.map(statement => ({ ...statement, principals: [] }))) }} /></label><label>Role path<input required value={draft.path} maxLength={512} onChange={event => update('path', event.target.value)} /></label><label>Role name<input required maxLength={64} value={draft.name} onChange={event => update('name', event.target.value)} /></label><label>Resource owner<select required value={draft.owner} onChange={event => { ownerFinder.drop(); update('owner', event.target.value) }}><option value="">Select identity (this page)</option>{identitySelector.items.map(identity => <option key={identity.credential_id} value={identity.credential_id} disabled={!identity.enabled}>{identity.s3_access_key}</option>)}</select></label><IdentityTypeahead accessMode={null} labelSuffix=" (role owner)" selectedId={draft.owner} refuse={refuseDisabledOwner} onChoose={identity => { ownerFinder.drop(); identitySelector.retain(identity); update('owner', identity.credential_id!) }} /><IdentityFinder key={ownerFinder.epoch} controlRef={ownerFinder.ref} inForm choose={identity => { identitySelector.retain(identity); update('owner', identity.credential_id!) }} refuse={refuseDisabledOwner} /></>}
    {(operation === 'create' || operation === 'settings') && <label>Maximum duration (seconds)<input type="number" required min={limits.min_duration_seconds} max={limits.max_duration_seconds} step={1} value={draft.duration} onChange={event => update('duration', event.target.value)} /></label>}
    {(operation === 'create' || operation === 'trust') && <><TrustEditor account={draft.account} statements={draft.trust} identities={identitySelector.items} change={value => update('trust', value)} addPrincipal={addTrustPrincipal} /><IdentitySelectorPagination selector={identitySelector} pending={identities.isFetching || identitySelector.selectedQuery.isFetching} /></>}
    {operation === 'trust' && <label className="checkbox-field"><input type="checkbox" required checked={draft.acknowledge} onChange={event => update('acknowledge', event.target.checked)} /> Replace all existing trust statements and conditions, including hidden values.</label>}
    {operation === 'enabled' && <label className="checkbox-field"><input type="checkbox" checked={draft.enabled} onChange={event => update('enabled', event.target.checked)} /> Enabled</label>}
    {(operation === 'attach' || operation === 'detach') && <><label>Policy<select required value={draft.policy} onChange={event => choosePolicy(event.target.value)}><option value="">{operation === 'attach' ? 'Select policy (this page)' : 'Select policy'}</option>{operation === 'attach' && extraOptions.map(policy => <option key={policy.id} value={policy.id}>{`${policy.name} (${policy.id === draft.policy ? 'chosen' : 'found'})`}</option>)}{policyOptions?.map(policy => <option key={policy.id} value={policy.id}>{policy.name}</option>)}</select></label>{operation === 'attach' && <><PickerPagingText plural="Policies" order={serverOrder} page={policyCursors.page} pageSize={100} shown={policies.data?.items.length ?? 0} hasNext={Boolean(nextPolicy)} loading={policies.isFetching || !policies.data || policies.isError} /><PickerPager noun="policy" page={policyCursors.page} previous={() => pagePolicies(policyCursors.previous)} next={() => { if (policyCursors.canAdvance(nextPolicy)) pagePolicies(() => { policyCursors.advance(nextPolicy) }) }} canPrevious={policyCursors.canPrevious} canNext={policyCursors.canAdvance(nextPolicy)} pending={policies.isFetching} /></>}</>}
    {operation === 'retire' && <label>Maximum rows this batch<input type="number" required min={1} max={limits.max_retirement_batch} step={1} value={draft.batch} onChange={event => update('batch', event.target.value)} /></label>}
    <div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button ref={reviewButton} className="primary" disabled={pending || !ready || (operation === 'attach' && attached.some(item => item.id === draft.policy))}>{pending ? 'Refreshing review...' : 'Review change'}</button></div>
  </form>
  </>
}
