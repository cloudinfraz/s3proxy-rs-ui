import { useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Eye, Plus, Trash2 } from 'lucide-react'
import { invokeOperation } from '../../api/operations'
import { DataTable, DestructiveDialog, DialogFlow, ErrorBanner, RefreshButton } from '../../components/control'
import { ExactFinder } from '../find/exact-finder'
import { batchOperationLimit } from '../operations/batch'
import { CleanupProgress, CleanupResult } from '../operations/cleanup-run'
import { SelectedList } from '../operations/selected-list'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { addPageHintText, createdPolicyNoticeText, limitReachedText, noCandidatesText, otherPagesHint, pageSummaryText, runLimitText, serverCleanupCount, serverTotalText, summarizePolicies } from './cleanup-summary'
import { policyCleanupCapability } from './policy-cleanup-capability'
import { findPolicyByName, isPolicyName, policyNameInputPattern, policyNameInvalidText, policyNameMaxLength, policyNameRule, policyNotFoundText } from './policy-lookup'
import { policyKeys, type PolicyDetail, type PolicySummary } from './policy-state'
import ManagedPolicyDetail from './ManagedPolicyDetail'
import PolicyDialog from './PolicyDialog'
import { usePolicyCleanup } from './use-policy-cleanup'
import type { PolicyOperation } from './use-policy-workflow'

type PolicyView = 'all' | 'unattached'

export default function ManagedPolicies() {
  const createButton = useRef<HTMLButtonElement>(null)
  const [view, setView] = useState<PolicyView>('all')
  // "Unattached only" (US4) exists only while the pinned contract declares the filter (FR-060, FR-063).
  const filtered = view === 'unattached' && policyCleanupCapability.unattachedFilter
  // Each view has its own cursor history: a view change starts at that view's first page.
  const cursors = useCursorHistory({ resetKey: view })
  const { cursor } = cursors
  const policies = useQuery({ queryKey: filtered ? policyKeys.unattachedList(cursor) : policyKeys.managedList(cursor), queryFn: async ({ signal }) => {
    // The filtered view adds exactly one attachment_state; a rejection is that view's error, never an unfiltered fallback.
    const query = filtered ? { limit: 100, after_id: cursor ?? undefined, attachment_state: 'unattached_deletable' as const } : { limit: 100, after_id: cursor ?? undefined }
    const page = await invokeOperation('listAdminPolicies', { parameters: { query }, signal })
    if (!Array.isArray(page.items) || page.items.length > page.max_page_size) throw new Error('Invalid managed policy page')
    return page
  } })
  // Server total, read only in the filtered view. Any failure leaves the page-scoped summary alone (FR-061).
  const serverCount = useQuery({ queryKey: policyKeys.cleanupSummary, enabled: filtered && policyCleanupCapability.serverCount, queryFn: async ({ signal }) => serverCleanupCount(await invokeOperation('getAdminPolicyCleanupSummary', { signal })) })
  // Decided from the current query state: after a later failed or invalid read the cached total is stale, so it is not shown.
  const total = filtered && serverCount.isSuccess ? serverTotalText(serverCount.data) : null
  const client = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // A detail seeded by the exact finder is fresh: opening it must not read it a second time.
  const [seededId, setSeededId] = useState<string | null>(null)
  const detail = useQuery({ queryKey: policyKeys.managedDetail(selectedId ?? ''), enabled: selectedId !== null, staleTime: selectedId !== null && selectedId === seededId ? Infinity : 0, queryFn: ({ signal }) => invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: selectedId! } }, signal }) })
  const [operation, setOperation] = useState<PolicyOperation | null>(null)
  const [createdName, setCreatedName] = useState<string | null>(null)
  // After a run the filtered view restarts at its first page; the refetch then updates the list and the total (FR-062).
  const cleanup = usePolicyCleanup(policies.data?.items, { onRunFinished: filtered ? cursors.reset : undefined, scopeKey: view, pageKey: `${view}|${cursor ?? ''}` })
  const nextCursor = policies.data?.next_after_id
  const limitId = useId()
  const noticeId = useId()
  const hintId = useId()
  const summary = policies.data ? summarizePolicies(policies.data.items) : null
  const displayedIds = new Set((policies.data?.items ?? []).map(row => row.id))
  const described = `${limitId} ${noticeId}`

  const createdNotice = createdName === null ? null : createdPolicyNoticeText(createdName)

  function select(policy: PolicySummary) { setSeededId(null); setSelectedId(policy.id); setOperation(null); setCreatedName(null) }
  function openFound(found: PolicyDetail) {
    client.setQueryData(policyKeys.managedDetail(found.policy.id), found)
    select(found.policy); setSeededId(found.policy.id)
    return `Policy "${found.policy.name}" found. Its detail is open.`
  }
  function changeView(next: PolicyView) {
    if (next === view) return
    cleanup.clearSelection()
    setCreatedName(null)
    setView(next)
  }

  return <section className="policy-section" aria-labelledby="managed-policy-title">
    <div className="section-heading"><div><h2 id="managed-policy-title">Managed policies</h2><p>Names are immutable after creation. Permission changes affect attached identities and active role sessions.</p></div><div className="page-actions"><RefreshButton pending={policies.isFetching || detail.isFetching || (filtered && serverCount.isFetching)} refresh={() => { void policies.refetch(); if (selectedId) void detail.refetch(); if (filtered && policyCleanupCapability.serverCount) void serverCount.refetch() }} />{cleanup.candidates.length > 0 && <button type="button" aria-describedby={`${hintId} ${described}`} onClick={cleanup.selectUnattached}>Select unattached on this page</button>}<button className="danger" disabled={cleanup.selected.length === 0 || cleanup.pending} onClick={() => { setCreatedName(null); cleanup.openDialog() }}><Trash2 size={16} />Delete selected ({cleanup.selected.length})</button><button ref={createButton} className="primary" onClick={() => { setCreatedName(null); setOperation('create') }}><Plus size={16} />Create policy</button></div></div>
    <ExactFinder label="Find policy by exact name" pattern={policyNameInputPattern} maxLength={policyNameMaxLength} rule={policyNameRule} invalidText={policyNameInvalidText} notFoundText={policyNotFoundText} validate={isPolicyName} lookup={findPolicyByName} onFound={openFound} />
    {policyCleanupCapability.unattachedFilter && <div className="scope-switch" role="group" aria-label="Managed policy view"><button type="button" className={view === 'all' ? 'active' : ''} aria-pressed={view === 'all'} disabled={cleanup.pending} onClick={() => changeView('all')}>All</button><button type="button" className={view === 'unattached' ? 'active' : ''} aria-pressed={view === 'unattached'} disabled={cleanup.pending} onClick={() => changeView('unattached')}>Unattached only</button></div>}
    <div className="policy-create-notice" aria-live="polite" aria-atomic="true">{createdNotice && <p className="policy-notice">{createdNotice}</p>}</div>
    {policies.isError && <ErrorBanner error={policies.error} retry={() => { void policies.refetch() }} />}
    <CleanupResult regionRef={cleanup.regionRef} result={cleanup.result} guidance={cleanup.guidance} failures={cleanup.failures} />
    {summary && <div className="cleanup-summary">
      {total && <p className="cleanup-total"><strong>{total.visible === total.accessible ? total.visible : <><span aria-hidden="true">{total.visible}</span><span className="visually-hidden">{total.accessible}</span></>}{total.rest}</strong></p>}
      <p><strong>{pageSummaryText(summary.candidates, summary.total, 'policies')}</strong></p>
      <p>{`attached to identities: ${summary.attachedToIdentities}, attached to roles: ${summary.attachedToRoles}, built in: ${summary.builtIn}`}</p>
      <p id={limitId}>{runLimitText(batchOperationLimit)}</p>
      {cleanup.candidates.length > 0 && <p id={hintId}>{addPageHintText('unattached policies', batchOperationLimit)}</p>}
      {summary.candidates === 0 && <p>{noCandidatesText('policies')}</p>}
      {nextCursor && <p>{otherPagesHint('policies')}</p>}
    </div>}
    {summary && <div id={noticeId} className="cleanup-notice" aria-live="polite" aria-atomic="true">{cleanup.limitReached ? <p>{limitReachedText(batchOperationLimit)}</p> : cleanup.announcement && <p>{cleanup.announcement}</p>}</div>}
    <SelectedList noun="policy" items={cleanup.selected.map(policy => ({ id: policy.id, label: policy.name, onPage: displayedIds.has(policy.id) }))} limit={batchOperationLimit} remove={cleanup.remove} clear={cleanup.clearSelection} disabled={cleanup.pending} />
    <DataTable rows={policies.data?.items ?? []} loading={policies.isPending} rowKey={row => row.id} columns={[
      ...(cleanup.candidates.length > 0 ? [{ label: 'Select', value: (row: PolicySummary) => cleanup.candidates.some(candidate => candidate.id === row.id) ? <input type="checkbox" aria-label={`Select ${row.name} for cleanup`} aria-describedby={described} checked={cleanup.isSelected(row.id)} onChange={() => cleanup.toggle(row)} /> : null }] : []),
      { label: 'Name', value: row => <strong>{row.name}</strong> },
      { label: 'Revision', value: row => row.revision },
      { label: 'Attachments', value: row => `${row.credential_attachment_count} identities / ${row.role_attachment_count} roles` },
      { label: 'Protection', value: row => row.deletable ? 'Operator managed' : 'Built in' },
      { label: 'Actions', value: row => <button className="icon-button" aria-label={`View ${row.name}`} title="View policy" onClick={() => select(row)}><Eye size={16} /></button> },
    ]} />
    <div className="policy-pagination"><button className="icon-button" aria-label="Previous policy page" title="Previous policy page" disabled={!cursors.canPrevious || policies.isFetching} onClick={() => { setCreatedName(null); cursors.previous() }}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" aria-label="Next policy page" title="Next policy page" disabled={!cursors.canAdvance(nextCursor) || policies.isFetching} onClick={() => { if (cursors.advance(nextCursor)) setCreatedName(null) }}><ChevronRight size={16} /></button></div>
    {cleanup.open && <DestructiveDialog title="Delete unattached policies" description="Each policy is rechecked against authoritative attachment counts and deleted through the existing reviewed operation. Completed deletions are not rolled back if a later item fails." confirmLabel={`Delete ${cleanup.review?.length ?? 0} policies`} pending={cleanup.pending} keepFocusWhilePending onClose={cleanup.closeDialog} onConfirm={() => { void cleanup.run() }}><p>Each policy is rechecked immediately before it is deleted.</p><ul className="cleanup-impact">{(cleanup.review ?? []).map(policy => <li key={policy.id}><strong>{policy.name}</strong>: 0 identity attachments, 0 role attachments</li>)}</ul><CleanupProgress text={cleanup.progressLabel} /></DestructiveDialog>}
    {(selectedId || operation) && <DialogFlow fallbackFocus={createButton}>
    {selectedId && !operation && <ManagedPolicyDetail notice={createdNotice} detail={detail} close={() => setSelectedId(null)} edit={() => setOperation('edit')} remove={() => setOperation('delete')} />}
    {operation && <PolicyDialog operation={operation} initial={operation === 'create' ? undefined : detail.data} close={() => setOperation(null)} changed={changed => { setOperation(null); setCreatedName(operation === 'create' && changed ? changed.policy.name : null); if (operation === 'create') cursors.reset(); if (changed) setSelectedId(changed.policy.id); else setSelectedId(null) }} />}
    </DialogFlow>}
  </section>
}
