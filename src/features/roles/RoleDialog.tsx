import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { invokeOperation } from '../../api/operations'
import { controlKeys } from '../../api/query-keys'
import { DestructiveDialog, ErrorBanner, Modal } from '../../components/control'
import type { ExactFinderControl } from '../find/exact-finder'
import { useIdentitySelectorPage } from '../identities/identity-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { appendTrustPrincipal, retainedLabel, roleDraft, type RoleDetail, type RoleDraft, type RoleLimits, type RoleOperation, type RolePolicy } from './role-state'
import RoleForm from './RoleForm'
import RoleReviewDetails from './RoleReviewDetails'
import { useRoleWorkflow } from './use-role-workflow'

const titles: Record<RoleOperation, string> = { create: 'Create IAM role', trust: 'Replace trust', settings: 'Change duration', enabled: 'Change role status', attach: 'Attach policy', detach: 'Detach policy', retire: 'Retire sessions', delete: 'Delete role' }
const impacts: Record<RoleOperation, string> = {
  create: 'Creates role metadata. No Azure resources are created.',
  trust: 'Replaces the complete trust document for future issuance. Existing sessions are not retired by this action.',
  settings: 'A duration change invalidates sessions issued under the previous lifecycle revision.',
  enabled: 'A status change invalidates sessions issued under the previous lifecycle revision. Retained rows are not removed.',
  attach: 'Changes permissions for existing and future role sessions.',
  detach: 'Removes this policy from permissions for existing and future role sessions.',
  retire: 'Permanently removes one bounded batch of retained session rows, including expired rows. The role must remain disabled.',
  delete: 'Removes the disabled role and its attachments. Retained sessions must be zero. Azure data is unchanged.',
}

export default function RoleDialog({ operation, initial, limits, close, changed }: {
  operation: RoleOperation; initial?: RoleDetail; limits: RoleLimits
  close: () => void; changed: (detail: RoleDetail | null) => void
}) {
  const policyCursors = useCursorHistory()
  const { cursor } = policyCursors
  const policies = useQuery({ queryKey: [...controlKeys.list('policies'), 'role-options', cursor], enabled: operation === 'attach', queryFn: ({ signal }) => invokeOperation('listRolePolicyOptions', { parameters: { query: { limit: 100, after_id: cursor ?? undefined } }, signal }) })
  const [draft, setDraft] = useState(() => roleDraft(limits, initial))
  // The policy chosen for attach (from a page or by exact name) stays the explicit choice while the operator pages the options (009 T005, T008).
  const [chosen, setChosen] = useState<RolePolicy | null>(null)
  // The policy last found by exact name stays offered (as before) even when the operator then picks another one.
  const [found, setFound] = useState<RolePolicy | null>(null)
  const finder = useRef<ExactFinderControl>(null)
  const identitySelector = useIdentitySelectorPage(null, operation === 'create' || operation === 'trust', draft.owner)
  const identities = identitySelector.query
  const [initialDraft] = useState(() => JSON.stringify(draft))
  const update = <Field extends keyof RoleDraft>(field: Field, value: RoleDraft[Field]) => setDraft(current => ({ ...current, [field]: value }))
  // Async principal lookups append through a functional update: they never write a captured, older draft over a newer one.
  const addTrustPrincipal = (statementId: string, principal: string) => setDraft(current => { const trust = appendTrustPrincipal(current.trust, statementId, principal); return trust === current.trust ? current : { ...current, trust } })
  const needsIdentities = operation === 'create' || operation === 'trust'
  const selectedOwnerReady = !draft.owner || identitySelector.items.some(owner => owner.credential_id === draft.owner)
  const dependenciesReady = Boolean((!needsIdentities || (identities.data && !identities.isError && !identitySelector.selectedQuery.isFetching && selectedOwnerReady)) && (operation !== 'attach' || (policies.data && !policies.isError)))

  const workflow = useRoleWorkflow({
    operation, initial, limits, draft, dependenciesReady, changed, close,
    loadOwner: async () => {
      const owners = await identities.refetch()
      const owner = owners.data?.items.find(item => item.credential_id === draft.owner) ?? identitySelector.selectedQuery.data ?? identitySelector.selectedDetail
      if (owners.isError || owner?.credential_id !== draft.owner || !owner.enabled) throw new Error('Selected resource owner is unavailable')
    },
    loadPolicy: async (): Promise<RolePolicy | undefined> => {
      const options = await policies.refetch()
      if (options.isError) throw new Error('Policy selection is unavailable')
      // The refreshed option page wins (fresh revision); a chosen policy off the page keeps the revision it was chosen with.
      return options.data?.items.find(item => item.id === draft.policy) ?? (found?.id === draft.policy ? found : chosen?.id === draft.policy ? chosen : undefined)
    },
  })
  const { pending, error, review, retired } = workflow
  const policyOptions = operation === 'detach' ? initial?.policies : policies.data?.items.filter(policy => !initial?.policies.some(attached => attached.id === policy.id))
  const destructiveReview = Boolean(review) && (operation === 'retire' || operation === 'delete' || operation === 'detach' || (operation === 'enabled' && !draft.enabled))
  const confirmLabel = operation === 'retire' ? 'Retire this batch' : operation === 'delete' ? `Delete ${initial?.role.role_name ?? 'role'}` : operation === 'detach' ? `Detach ${review?.policy?.name ?? 'policy'}` : `Disable ${initial?.role.role_name ?? 'role'}`
  const content = <>
    {error && <ErrorBanner error={error} />}
    {needsIdentities && identities.isError && <ErrorBanner error={new Error('Identity metadata unavailable')} retry={() => { void identities.refetch() }} />}
    {needsIdentities && draft.owner && identitySelector.selectedQuery.isError && <ErrorBanner error={new Error('Selected resource owner metadata unavailable')} retry={() => { void identitySelector.selectedQuery.refetch() }} />}
    {operation === 'attach' && policies.isError && <ErrorBanner error={new Error('Policy metadata unavailable')} retry={() => { void policies.refetch() }} />}
    {retired ? <><p role="status">Retired {retired.count} session rows. Remaining: {retainedLabel(retired.detail.retained_sessions)}.</p><div className="dialog-actions"><button onClick={close}>Close</button>{retired.detail.retained_sessions.count > 0 && <button className="primary" onClick={workflow.reviewNextBatch}>Review next batch</button>}</div></>
      : review ? <><RoleReviewDetails operation={operation} draft={draft} review={review} />{!destructiveReview && <div className="dialog-actions"><button disabled={pending} onClick={workflow.discardReview}>Back</button><button className="primary" disabled={pending} onClick={() => { void workflow.persist() }}>{pending ? 'Applying...' : 'Confirm change'}</button></div>}</>
        : <RoleForm operation={operation} draft={draft} update={update} addTrustPrincipal={addTrustPrincipal} chosen={chosen} setChosen={setChosen} found={found} setFound={setFound} finder={finder} attached={initial?.policies ?? []} limits={limits} identitySelector={identitySelector} policyOptions={policyOptions} policies={policies} policyCursors={policyCursors} pending={pending} ready={dependenciesReady} onSubmit={event => { void workflow.prepare(event) }} close={close} />}
  </>
  if (destructiveReview) return <DestructiveDialog title={titles[operation]} description={impacts[operation]} confirmLabel={confirmLabel} pending={pending} onClose={workflow.discardReview} onConfirm={() => { void workflow.persist() }}>{content}</DestructiveDialog>
  return <Modal wide={operation === 'create' || operation === 'trust'} dirty={JSON.stringify(draft) !== initialDraft} title={review ? `Confirm: ${titles[operation]}` : titles[operation]} description={impacts[operation]} onClose={close} pending={pending}>{content}</Modal>
}
