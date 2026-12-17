import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Link as LinkIcon, Unlink } from 'lucide-react'
import { Link } from 'react-router'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { DataTable, DestructiveDialog, ErrorBanner, Modal, RefreshButton } from '../../components/control'
import { ExactFinder, type ExactFinderControl } from '../find/exact-finder'
import PolicyTypeahead from './PolicyTypeahead'
import { PickerPager, PickerPagingText } from '../find/picker-paging'
import IdentityFinder from '../identities/IdentityFinder'
import IdentityTypeahead from '../identities/IdentityTypeahead'
import { useFinderSync } from '../identities/use-finder-sync'
import { IdentitySelectorPagination, useIdentitySelectorPage } from '../identities/identity-selector'
import { completionGuard } from '../operations/state'
import { findPolicyByName, isPolicyName, policyNameInputPattern, policyNameInvalidText, policyNameMaxLength, policyNameRule, policyNotFoundText } from './policy-lookup'
import { identityPolicyRequest, policyKeys, type IdentityPolicyAttachment, type IdentityPolicyReview, type PolicyChoice, type PolicyDetail } from './policy-state'

type Review = { operation: 'attach' | 'detach'; detail: IdentityPolicyReview; policy: PolicyChoice | IdentityPolicyAttachment }

export default function IdentityPolicies() {
  const client = useQueryClient()
  const [credentialId, setCredentialId] = useState('')
  const identitySelector = useIdentitySelectorPage(null, true, credentialId)
  const identities = identitySelector.query
  const identityFinder = useFinderSync()
  const [policyCursors, setPolicyCursors] = useState<Array<string | null>>([null])
  const policyCursor = policyCursors[policyCursors.length - 1]
  const policies = useQuery({ queryKey: policyKeys.managedList(policyCursor), queryFn: ({ signal }) => invokeOperation('listAdminPolicies', { parameters: { query: { limit: 100, after_id: policyCursor ?? undefined } }, signal }) })
  const [attachmentCursors, setAttachmentCursors] = useState<Array<string | null>>([null])
  const attachmentCursor = attachmentCursors[attachmentCursors.length - 1]
  const relationships = useQuery({ queryKey: policyKeys.identity(credentialId, attachmentCursor), enabled: credentialId.length > 0, queryFn: ({ signal }) => invokeOperation('listAdminIdentityPolicies', { parameters: { path: { credential_id: credentialId }, query: { limit: 100, after_id: attachmentCursor ?? undefined } }, signal }) })
  const [policyId, setPolicyId] = useState('')
  // The explicit choice (picked from a page or found by exact name) is kept, with the summary it was made with, while the
  // operator pages the options; it is shown as an extra option when it is not on the shown page (009 T008, FR-121).
  const [chosen, setChosen] = useState<PolicyChoice | null>(null)
  // The policy last found by exact name stays offered (as before) even when the operator then picks another one.
  const [found, setFound] = useState<PolicyChoice | null>(null)
  // True only while the current choice was made by the exact find; any manual pick sets it to false.
  const [choiceFromFind, setChoiceFromFind] = useState(false)
  // Bumped after a successful attach so the finders drop their "found and selected" status with the choice it described.
  const [findersEpoch, setFindersEpoch] = useState(0)
  // Bumped when the choice is made anywhere but the exact finder, so its old "found and selected" status is dropped.
  const [finderEpoch, setFinderEpoch] = useState(0)
  const [typeaheadEpoch, setTypeaheadEpoch] = useState(0)
  const [focusReview, setFocusReview] = useState(0)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const finder = useRef<ExactFinderControl>(null)
  useEffect(() => { if (focusReview > 0) reviewButton.current?.focus() }, [focusReview])
  const [review, setReview] = useState<Review | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [pending, setPending] = useState(false)
  const guard = useRef(completionGuard())
  useEffect(() => { const owner = guard.current; return () => owner.cancel() }, [])

  function invalidatePreparation() {
    guard.current.cancel(); setPending(false); setReview(null); setError(null)
  }

  const policyIdOf = (policy: PolicyChoice | IdentityPolicyAttachment) => 'id' in policy ? policy.id : policy.policy_id

  async function prepare(operation: 'attach' | 'detach', attachment?: IdentityPolicyAttachment) {
    if (!credentialId || pending) return
    // A choice made by the exact find uses the found summary (fresher revision). A manual pick uses the option page
    // entry; the retained summary is used only for its own extra option, which is not on the option page.
    const fromPage = policies.data?.items.find(item => item.id === policyId)
    const fromFound = chosen?.id === policyId ? chosen : undefined
    const selectedPolicy = operation === 'attach' ? (choiceFromFind ? fromFound ?? fromPage : fromPage ?? fromFound) : attachment
    if (!selectedPolicy) { setError(new Error('Select an available policy')); return }
    // One eligibility rule for the picker and the review: a policy the latest attachment page shows as attached is not attached again.
    if (operation === 'attach' && attached.has(policyId)) { setError(new Error('Policy is already attached to this identity')); return }
    const intent = { operation, credentialId, policy: selectedPolicy } as const
    const request = guard.current.begin()
    setPending(true); setError(null)
    try {
      const detail = await invokeOperation('listAdminIdentityPolicies', { parameters: { path: { credential_id: intent.credentialId }, query: { limit: 100 } } })
      if (!guard.current.current(request)) return
      // The fresh read is the truth: a policy it already lists is not attached again, whatever page is displayed.
      if (intent.operation === 'attach' && detail.items.some(item => item.policy_id === policyIdOf(intent.policy))) { setError(new Error('Policy is already attached to this identity')); setPending(false); return }
      identityPolicyRequest(detail, intent.policy); setReview({ operation: intent.operation, detail, policy: intent.policy })
    } catch (cause) { if (guard.current.current(request)) setError(cause instanceof Error ? cause : new Error('Attachment review failed')) }
    finally { if (guard.current.current(request)) setPending(false) }
  }

  async function persist() {
    if (!review || pending) return
    setPending(true); setError(null)
    try {
      const input = { parameters: { path: { credential_id: review.detail.credential_id } }, body: identityPolicyRequest(review.detail, review.policy) }
      if (review.operation === 'attach') await invokeOperation('attachReviewedAdminIdentityPolicy', input)
      else await invokeOperation('detachReviewedAdminIdentityPolicy', input)
      await invalidateControl(client); setReview(null); setPolicyId(''); setChosen(null); setFound(null); setFindersEpoch(value => value + 1); await relationships.refetch()
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Attachment change failed')); setReview(null)
      if (cause instanceof ApiError && cause.status === 409) { await invalidateControl(client); await relationships.refetch() }
    } finally { setPending(false) }
  }

  function chooseIdentity(id: string) { invalidatePreparation(); setCredentialId(id); setPolicyId(''); setChosen(null); setFound(null); setPolicyCursors([null]); setAttachmentCursors([null]) }
  const attached = new Set(relationships.data?.items.map(item => item.policy_id) ?? [])
  function chooseFound(detail: PolicyDetail) {
    const policy = detail.policy
    if (attached.has(policy.id)) return `Policy "${policy.name}" is already attached to this identity.`
    setTypeaheadEpoch(value => value + 1); invalidatePreparation(); setChosen(policy); setFound(policy); setChoiceFromFind(true); setPolicyId(policy.id); setFocusReview(value => value + 1)
    return `Policy "${policy.name}" found and selected. Review the attachment.`
  }
  // A typeahead match becomes the retained explicit choice, like a found one (FR-121); focus stays in the combobox (APG).
  function chooseTyped(policy: PolicyChoice) { finder.current?.cancel(); setFinderEpoch(value => value + 1); invalidatePreparation(); setChosen(policy); setFound(policy); setChoiceFromFind(true); setPolicyId(policy.id) }
  // A page change cancels an in-flight find so its late result cannot replace the retained choice; the choice itself stays.
  function pagePolicies(change: () => void) { finder.current?.cancel(); invalidatePreparation(); change() }
  const offPage = (policy: PolicyChoice | null) => policy !== null && !attached.has(policy.id) && !policies.data?.items.some(item => item.id === policy.id)
  const extraOptions = [found, chosen].filter((policy, index, all): policy is PolicyChoice => offPage(policy) && all.findIndex(other => other?.id === policy?.id) === index)
  function chooseFromPage(id: string) { finder.current?.cancel(); setFinderEpoch(value => value + 1); invalidatePreparation(); setChoiceFromFind(false); setPolicyId(id); setChosen(policies.data?.items.find(item => item.id === id) ?? (id === found?.id ? found : chosen?.id === id ? chosen : null)) }
  const reviewPolicyName = review ? 'name' in review.policy ? review.policy.name : review.policy.policy_name : ''
  const reviewPolicyRevision = review ? 'revision' in review.policy ? review.policy.revision : review.policy.policy_revision : 0
  return <section className="policy-section" aria-labelledby="identity-policy-title"><div className="section-heading"><div><h2 id="identity-policy-title">Identity attachments</h2><p>Attach managed policies by stable credential and policy ID. Changes affect the identity's current effective permissions.</p></div><RefreshButton pending={relationships.isFetching} refresh={() => { void relationships.refetch() }} /></div>
    <label className="policy-selector">Identity<select value={credentialId} onChange={event => { identityFinder.drop(); chooseIdentity(event.target.value) }}><option value="">Select identity (this page)</option>{identitySelector.items.map(identity => <option key={identity.credential_id} value={identity.credential_id}>{identity.s3_access_key}</option>)}</select></label>
    <IdentityTypeahead accessMode={null} selectedId={credentialId} onChoose={identity => { identityFinder.drop(); identitySelector.retain(identity); chooseIdentity(identity.credential_id!) }} />
    <IdentityFinder key={identityFinder.epoch} controlRef={identityFinder.ref} choose={identity => { identitySelector.retain(identity); chooseIdentity(identity.credential_id!) }} />
    <IdentitySelectorPagination selector={identitySelector} pending={identities.isFetching || identitySelector.selectedQuery.isFetching} previous={() => { invalidatePreparation(); identitySelector.previous() }} next={() => { invalidatePreparation(); identitySelector.next() }} />
    {identities.isError && <ErrorBanner error={new Error('Identity metadata unavailable')} retry={() => { void identities.refetch() }} />}
    {credentialId && identitySelector.selectedQuery.isError && <ErrorBanner error={new Error('Selected identity metadata unavailable')} retry={() => { void identitySelector.selectedQuery.refetch() }} />}
    {policies.isError && <ErrorBanner error={new Error('Managed policy metadata unavailable')} retry={() => { void policies.refetch() }} />}
    {relationships.isError && <ErrorBanner error={relationships.error} retry={() => { void relationships.refetch() }} />}
    {credentialId && <><PolicyTypeahead key={`typeahead-${credentialId}-${findersEpoch}-${typeaheadEpoch}`} kind="identity" selectedId={policyId} excluded={attached} onChoose={chooseTyped} />
      <ExactFinder key={`${credentialId}-${findersEpoch}-${finderEpoch}`} controlRef={finder} label="Find policy by exact name" pattern={policyNameInputPattern} maxLength={policyNameMaxLength} rule={policyNameRule} invalidText={policyNameInvalidText} notFoundText={policyNotFoundText} validate={isPolicyName} lookup={findPolicyByName} onFound={chooseFound} />
      <div className="policy-attach-row"><label>Managed policy<select value={policyId} onChange={event => chooseFromPage(event.target.value)}><option value="">Select policy (this page)</option>{extraOptions.map(policy => <option key={policy.id} value={policy.id}>{`${policy.name} (${policy.id === policyId ? 'chosen' : 'found'})`}</option>)}{policies.data?.items.filter(policy => !attached.has(policy.id)).map(policy => <option key={policy.id} value={policy.id}>{policy.name}</option>)}</select></label><button ref={reviewButton} disabled={!policyId || attached.has(policyId) || pending} onClick={() => { void prepare('attach') }}><LinkIcon size={16} />Review attachment</button></div>
      <PickerPagingText plural="Policies" order="ordered by id (not by name)" page={policyCursors.length} pageSize={100} shown={policies.data?.items.length ?? 0} hasNext={Boolean(policies.data?.next_after_id)} loading={policies.isFetching || !policies.data || policies.isError} />
      <PickerPager noun="policy" page={policyCursors.length} previous={() => pagePolicies(() => setPolicyCursors(value => value.slice(0, -1)))} next={() => { const nextCursor = policies.data?.next_after_id; if (nextCursor) pagePolicies(() => setPolicyCursors(value => [...value, nextCursor])) }} canPrevious={policyCursors.length > 1} canNext={Boolean(policies.data?.next_after_id)} pending={policies.isFetching} />
      <DataTable rows={relationships.data?.items ?? []} loading={relationships.isPending} rowKey={row => row.policy_id} columns={[{ label: 'Policy', value: row => row.policy_name }, { label: 'Revision', value: row => row.policy_revision }, { label: 'Actions', value: row => <button className="icon-button" title="Detach policy" aria-label={`Detach ${row.policy_name}`} onClick={() => { void prepare('detach', row) }}><Unlink size={16} /></button> }]} /><Pagination label="Attachment" page={attachmentCursors.length} previous={() => { invalidatePreparation(); setAttachmentCursors(value => value.slice(0, -1)) }} next={() => { if (relationships.data?.next_after_id) { invalidatePreparation(); setAttachmentCursors(value => [...value, relationships.data!.next_after_id]) } }} canPrevious={attachmentCursors.length > 1} canNext={Boolean(relationships.data?.next_after_id)} pending={relationships.isFetching} /></>}
    <p className="policy-role-link">IAM role policy attachments use the existing reviewed role workflow. <Link to="/iam-roles">Manage role attachments</Link>.</p>
    {error && <ErrorBanner error={error} retry={credentialId ? () => { void relationships.refetch() } : undefined} />}
    {review?.operation === 'attach' && <Modal title="Confirm: attach policy" description="This adds effective S3 permissions. It does not mutate Azure storage." onClose={() => setReview(null)} pending={pending}><dl className="policy-detail-grid"><dt>Credential ID</dt><dd>{review.detail.credential_id}</dd><dt>Credential revision</dt><dd>{review.detail.credential_revision}</dd><dt>Policy</dt><dd>{reviewPolicyName}</dd><dt>Policy revision</dt><dd>{reviewPolicyRevision}</dd></dl><div className="dialog-actions"><button disabled={pending} onClick={() => setReview(null)}>Back</button><button className="primary" disabled={pending} onClick={() => { void persist() }}>{pending ? 'Applying...' : 'Attach policy'}</button></div></Modal>}
    {review?.operation === 'detach' && <DestructiveDialog title="Detach identity policy" description="Removes this policy from the identity's effective S3 permissions. It does not mutate Azure storage." confirmLabel={`Detach ${reviewPolicyName}`} pending={pending} onClose={() => setReview(null)} onConfirm={() => { void persist() }}><dl className="policy-detail-grid"><dt>Credential ID</dt><dd>{review.detail.credential_id}</dd><dt>Credential revision</dt><dd>{review.detail.credential_revision}</dd><dt>Policy</dt><dd>{reviewPolicyName}</dd><dt>Policy revision</dt><dd>{reviewPolicyRevision}</dd></dl></DestructiveDialog>}
  </section>
}

function Pagination({ label, page, previous, next, canPrevious, canNext, pending }: { label: string; page: number; previous: () => void; next: () => void; canPrevious: boolean; canNext: boolean; pending: boolean }) {
  return <div className="policy-pagination"><button className="icon-button" aria-label={`Previous ${label.toLowerCase()} page`} title="Previous page" disabled={!canPrevious || pending} onClick={previous}><ChevronLeft size={16} /></button><span>{label} page {page}</span><button className="icon-button" aria-label={`Next ${label.toLowerCase()} page`} title="Next page" disabled={!canNext || pending} onClick={next}><ChevronRight size={16} /></button></div>
}