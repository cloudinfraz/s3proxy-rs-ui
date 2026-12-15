import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Eye, Plus, Trash2 } from 'lucide-react'
import { invokeOperation } from '../../api/operations'
import { DataTable, DestructiveDialog, DialogFlow, ErrorBanner, RefreshButton } from '../../components/control'
import { batchOperationLimit } from '../operations/batch'
import { CleanupProgress, CleanupResult } from '../operations/cleanup-run'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { createdPolicyNoticeText, limitReachedText, noCandidatesText, otherPagesHint, pageSummaryText, partialSelectionText, runLimitText, summarizePolicies } from './cleanup-summary'
import { policyKeys, type PolicySummary } from './policy-state'
import ManagedPolicyDetail from './ManagedPolicyDetail'
import PolicyDialog from './PolicyDialog'
import { usePolicyCleanup } from './use-policy-cleanup'
import type { PolicyOperation } from './use-policy-workflow'

export default function ManagedPolicies() {
  const createButton = useRef<HTMLButtonElement>(null)
  const cursors = useCursorHistory()
  const { cursor } = cursors
  const policies = useQuery({ queryKey: policyKeys.managedList(cursor), queryFn: async ({ signal }) => {
    const page = await invokeOperation('listAdminPolicies', { parameters: { query: { limit: 100, after_id: cursor ?? undefined } }, signal })
    if (!Array.isArray(page.items) || page.items.length > page.max_page_size) throw new Error('Invalid managed policy page')
    return page
  } })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const detail = useQuery({ queryKey: policyKeys.managedDetail(selectedId ?? ''), enabled: selectedId !== null, queryFn: ({ signal }) => invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: selectedId! } }, signal }) })
  const [operation, setOperation] = useState<PolicyOperation | null>(null)
  const [createdName, setCreatedName] = useState<string | null>(null)
  const cleanup = usePolicyCleanup(policies.data?.items ?? [])
  const nextCursor = policies.data?.next_after_id
  const limitId = useId()
  const noticeId = useId()
  const summary = policies.data ? summarizePolicies(policies.data.items) : null
  const partial = partialSelectionText(cleanup.selected.length, cleanup.candidates.length, batchOperationLimit, 'policies')
  const described = `${limitId} ${noticeId}`

  const createdNotice = createdName === null ? null : createdPolicyNoticeText(createdName)

  function select(policy: PolicySummary) { setSelectedId(policy.id); setOperation(null); setCreatedName(null) }

  return <section className="policy-section" aria-labelledby="managed-policy-title">
    <div className="section-heading"><div><h2 id="managed-policy-title">Managed policies</h2><p>Names are immutable after creation. Permission changes affect attached identities and active role sessions.</p></div><div className="page-actions"><RefreshButton pending={policies.isFetching || detail.isFetching} refresh={() => { void policies.refetch(); if (selectedId) void detail.refetch() }} />{cleanup.candidates.length > 0 && <button type="button" aria-describedby={described} onClick={cleanup.selectUnattached}>Select unattached</button>}<button className="danger" disabled={cleanup.selected.length === 0 || cleanup.pending} onClick={() => { setCreatedName(null); cleanup.openDialog() }}><Trash2 size={16} />Delete selected ({cleanup.selected.length})</button><button ref={createButton} className="primary" onClick={() => { setCreatedName(null); setOperation('create') }}><Plus size={16} />Create policy</button></div></div>
    <div className="policy-create-notice" aria-live="polite" aria-atomic="true">{createdNotice && <p className="policy-notice">{createdNotice}</p>}</div>
    {policies.isError && <ErrorBanner error={policies.error} retry={() => { void policies.refetch() }} />}
    <CleanupResult regionRef={cleanup.regionRef} result={cleanup.result} guidance={cleanup.guidance} failures={cleanup.failures} />
    {summary && <div className="cleanup-summary">
      <p><strong>{pageSummaryText(summary.candidates, summary.total, 'policies')}</strong></p>
      <p>{`attached to identities: ${summary.attachedToIdentities}, attached to roles: ${summary.attachedToRoles}, built in: ${summary.builtIn}`}</p>
      <p id={limitId}>{runLimitText(batchOperationLimit)}</p>
      {summary.candidates === 0 && <p>{noCandidatesText('policies')}</p>}
      {nextCursor && <p>{otherPagesHint('policies')}</p>}
    </div>}
    {summary && <div id={noticeId} className="cleanup-notice" aria-live="polite" aria-atomic="true">{cleanup.limitReached ? <p>{limitReachedText(batchOperationLimit)}</p> : partial && <p>{partial}</p>}</div>}
    <DataTable rows={policies.data?.items ?? []} loading={policies.isPending} rowKey={row => row.id} columns={[
      ...(cleanup.candidates.length > 0 ? [{ label: 'Select', value: (row: PolicySummary) => cleanup.candidates.some(candidate => candidate.id === row.id) ? <input type="checkbox" aria-label={`Select ${row.name} for cleanup`} aria-describedby={described} checked={cleanup.selection.has(row.id)} onChange={() => cleanup.toggle(row.id)} /> : null }] : []),
      { label: 'Name', value: row => <strong>{row.name}</strong> },
      { label: 'Revision', value: row => row.revision },
      { label: 'Attachments', value: row => `${row.credential_attachment_count} identities / ${row.role_attachment_count} roles` },
      { label: 'Protection', value: row => row.deletable ? 'Operator managed' : 'Built in' },
      { label: 'Actions', value: row => <button className="icon-button" aria-label={`View ${row.name}`} title="View policy" onClick={() => select(row)}><Eye size={16} /></button> },
    ]} />
    <div className="policy-pagination"><button className="icon-button" aria-label="Previous policy page" title="Previous policy page" disabled={!cursors.canPrevious || policies.isFetching} onClick={() => { cleanup.clearSelection(); setCreatedName(null); cursors.previous() }}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" aria-label="Next policy page" title="Next policy page" disabled={!cursors.canAdvance(nextCursor) || policies.isFetching} onClick={() => { if (cursors.advance(nextCursor)) { cleanup.clearSelection(); setCreatedName(null) } }}><ChevronRight size={16} /></button></div>
    {cleanup.open && <DestructiveDialog title="Delete unattached policies" description="Each policy is rechecked against authoritative attachment counts and deleted through the existing reviewed operation. Completed deletions are not rolled back if a later item fails." confirmLabel={`Delete ${cleanup.review?.length ?? 0} policies`} pending={cleanup.pending} keepFocusWhilePending onClose={cleanup.closeDialog} onConfirm={() => { void cleanup.run() }}><ul className="cleanup-impact">{(cleanup.review ?? []).map(policy => <li key={policy.id}><strong>{policy.name}</strong>: 0 identity attachments, 0 role attachments</li>)}</ul><CleanupProgress text={cleanup.progressLabel} /></DestructiveDialog>}
    {(selectedId || operation) && <DialogFlow fallbackFocus={createButton}>
    {selectedId && !operation && <ManagedPolicyDetail notice={createdNotice} detail={detail} close={() => setSelectedId(null)} edit={() => setOperation('edit')} remove={() => setOperation('delete')} />}
    {operation && <PolicyDialog operation={operation} initial={operation === 'create' ? undefined : detail.data} close={() => setOperation(null)} changed={changed => { setOperation(null); setCreatedName(operation === 'create' && changed ? changed.policy.name : null); if (operation === 'create') cursors.reset(); if (changed) setSelectedId(changed.policy.id); else setSelectedId(null) }} />}
    </DialogFlow>}
  </section>
}
