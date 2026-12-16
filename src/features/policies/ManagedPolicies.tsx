import { useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Eye, Plus, Trash2 } from 'lucide-react'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { DataTable, DestructiveDialog, DialogFlow, ErrorBanner, RefreshButton } from '../../components/control'
import { ExactFinder } from '../find/exact-finder'
import { useSearchTerm } from '../find/use-search-term'
import { batchOperationLimit } from '../operations/batch'
import { CleanupProgress, CleanupResult, CleanupTotal } from '../operations/cleanup-run'
import { SelectedList } from '../operations/selected-list'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { addPageHintText, createdPolicyNoticeText, limitReachedText, noCandidatesText, otherPagesHint, pageSummaryText, runLimitText, serverCleanupCount, serverTotalText, summarizePolicies } from './cleanup-summary'
import { policyCleanupCapability } from './policy-cleanup-capability'
import { findPolicyByName, isPolicyName, policyNameInputPattern, policyNameInvalidText, policyNameMaxLength, policyNameRule, policyNotFoundText } from './policy-lookup'
import { PolicyNameSearch } from './PolicyNameSearch'
import { isPolicySearchTerm, policyNameSearchDeclared, policySearchInvalidText, policySearchListedText, policySearchNoMatchText, policySearchOrderText, policySearchPendingText, policySearchRestartedText, policySearchScopeText } from './policy-search'
import { policyKeys, type PolicyDetail, type PolicySummary } from './policy-state'
import ManagedPolicyDetail from './ManagedPolicyDetail'
import PolicyDialog from './PolicyDialog'
import { usePolicyCleanup } from './use-policy-cleanup'
import type { PolicyOperation } from './use-policy-workflow'

type PolicyView = 'all' | 'unattached'

const isConflict = (cause: unknown): cause is ApiError => cause instanceof ApiError && cause.status === 409
/** Same single retry as the app default, but never for an answer the server meant (400 invalid term, 409 vanished cursor): those are handled, not repeated. */
const retrySearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)

export default function ManagedPolicies() {
  const createButton = useRef<HTMLButtonElement>(null)
  const [view, setView] = useState<PolicyView>('all')
  // "Unattached only" (US4) exists only while the pinned contract declares the filter (FR-060, FR-063).
  const filtered = view === 'unattached' && policyCleanupCapability.unattachedFilter
  // Name search (T013): the committed term (300 ms idle or Enter, empty = the normal list) is part of the cursor history key and of
  // the query key. The hook owns debounce, Enter and the empty term; the page's own query is the one request, aborted by React Query
  // when the key changes, so an earlier answer can never replace a later one. Terms live in memory only.
  const search = useSearchTerm<string>({ search: async term => term })
  const [term, setTerm] = useState('')
  // The injected search resolves at once, so a render may see the term already `done`; both carry the committed term.
  if (search.state.status !== 'idle' && search.state.term !== term) setTerm(search.state.term)
  else if (search.state.status === 'idle' && search.input === '' && term !== '') setTerm('')
  const searchable = policyNameSearchDeclared && isPolicySearchTerm(term)
  const termRejected = policyNameSearchDeclared && term !== '' && !searchable
  const searching = searchable ? term : null
  // Each view and each term has its own cursor history: a change starts at that list's first page.
  const cursors = useCursorHistory({ resetKey: `${view}|${policyNameSearchDeclared ? term : ''}` })
  const { cursor } = cursors
  const client = useQueryClient()
  const [restarted, setRestarted] = useState<{ key: string } | null>(null)
  const policies = useQuery({ queryKey: policyNameSearchDeclared && term !== '' ? policyKeys.searchList(term, filtered, cursor) : filtered ? policyKeys.unattachedList(cursor) : policyKeys.managedList(cursor), enabled: !termRejected, ...(searching === null ? {} : { retry: retrySearch }), queryFn: async ({ signal }) => {
    // An invalid term is never searched and never replaced by the unfiltered list (also not by Refresh or Retry).
    if (termRejected) throw new Error('Search term not sent')
    // The filtered view adds exactly one attachment_state and a search exactly one name_prefix; a rejection is that list's error, never an unfiltered fallback.
    const query = { limit: 100, after_id: cursor ?? undefined, ...(filtered ? { attachment_state: 'unattached_deletable' as const } : {}), ...(searching !== null ? { name_prefix: searching } : {}) }
    let page
    try {
      page = await invokeOperation('listAdminPolicies', { parameters: { query }, signal })
    } catch (cause) {
      // The vanished cursor means the first page may be stale too: the restart must read it again, not reuse the cache.
      if (searching !== null && cursor !== null && isConflict(cause)) client.removeQueries({ queryKey: policyKeys.searchList(searching, filtered, null), exact: true })
      throw cause
    }
    if (!Array.isArray(page.items) || page.items.length > page.max_page_size) throw new Error('Invalid managed policy page')
    return page
  } })
  // A search page after the first answers 409 when its cursor row vanished (contract): restart once at page 1 and say so.
  // Page 1 carries no cursor, so this cannot loop.
  const [handled, setHandled] = useState<Error | null>(null)
  if (searching !== null && cursor !== null && isConflict(policies.error) && policies.error !== handled) {
    setHandled(policies.error)
    cursors.reset()
    setRestarted({ key: `${view}|${searching}` })
  }
  // Server total, read only in the filtered view. Any failure leaves the page-scoped summary alone (FR-061).
  const serverCount = useQuery({ queryKey: policyKeys.cleanupSummary, enabled: filtered && policyCleanupCapability.serverCount, queryFn: async ({ signal }) => serverCleanupCount(await invokeOperation('getAdminPolicyCleanupSummary', { signal })) })
  // Decided from the current query state: after a later failed or invalid read the cached total is stale, so it is not shown.
  const total = filtered && serverCount.isSuccess ? serverTotalText(serverCount.data) : null
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // A detail seeded by the exact finder is fresh: opening it must not read it a second time.
  const [seededId, setSeededId] = useState<string | null>(null)
  const detail = useQuery({ queryKey: policyKeys.managedDetail(selectedId ?? ''), enabled: selectedId !== null, staleTime: selectedId !== null && selectedId === seededId ? Infinity : 0, queryFn: ({ signal }) => invokeOperation('getAdminPolicy', { parameters: { path: { policy_id: selectedId! } }, signal }) })
  const [operation, setOperation] = useState<PolicyOperation | null>(null)
  const [createdName, setCreatedName] = useState<string | null>(null)
  // After a run the filtered view restarts at its first page; the refetch then updates the list and the total (FR-062).
  // Only what is displayed feeds the summary and the bulk selection (an invalid term shows no list).
  const shown = termRejected ? undefined : policies.data
  const cleanup = usePolicyCleanup(shown?.items, { onRunFinished: filtered || searching !== null ? cursors.reset : undefined, scopeKey: view, pageKey: `${view}|${searching ?? ''}|${cursor ?? ''}` })
  const nextCursor = shown?.next_after_id
  const limitId = useId()
  const noticeId = useId()
  const hintId = useId()
  const summary = shown ? summarizePolicies(shown.items) : null
  const displayedIds = new Set((shown?.items ?? []).map(row => row.id))
  const described = `${limitId} ${noticeId}`

  const createdNotice = createdName === null ? null : createdPolicyNoticeText(createdName, searching !== null ? 'name' : 'id')
  const restartNotice = restarted?.key === `${view}|${searching ?? ''}` && cursors.page === 1 ? policySearchRestartedText : ''
  const searchStatus = termRejected ? policySearchInvalidText : searching === null ? '' : policies.isError ? '' : policies.isPending ? policySearchPendingText(searching) : policies.data?.items.length === 0 ? policySearchNoMatchText(searching) : policySearchListedText(searching, Boolean(nextCursor))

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
    <div className="section-heading"><div><h2 id="managed-policy-title">Managed policies</h2><p>Names are immutable after creation. Permission changes affect attached identities and active role sessions.</p></div><div className="page-actions"><RefreshButton pending={policies.isFetching || detail.isFetching || (filtered && serverCount.isFetching)} refresh={() => { if (!termRejected) void policies.refetch(); if (selectedId) void detail.refetch(); if (filtered && policyCleanupCapability.serverCount) void serverCount.refetch() }} />{cleanup.candidates.length > 0 && <button type="button" aria-describedby={`${hintId} ${described}`} onClick={cleanup.selectUnattached}>Select unattached on this page</button>}<button className="danger" disabled={cleanup.selected.length === 0 || cleanup.pending} onClick={() => { setCreatedName(null); cleanup.openDialog() }}><Trash2 size={16} />Delete selected ({cleanup.selected.length})</button><button ref={createButton} className="primary" onClick={() => { setCreatedName(null); setOperation('create') }}><Plus size={16} />Create policy</button></div></div>
    <ExactFinder label="Find policy by exact name" pattern={policyNameInputPattern} maxLength={policyNameMaxLength} rule={policyNameRule} invalidText={policyNameInvalidText} notFoundText={policyNotFoundText} validate={isPolicyName} lookup={findPolicyByName} onFound={openFound} />
    {policyNameSearchDeclared && <PolicyNameSearch value={search.input} onChange={search.setInput} onSubmit={search.submit} onClear={search.clear} invalid={termRejected} status={[restartNotice, searchStatus].filter(Boolean).join(' ')} />}
    {policyCleanupCapability.unattachedFilter && <div className="scope-switch" role="group" aria-label="Managed policy view"><button type="button" className={view === 'all' ? 'active' : ''} aria-pressed={view === 'all'} disabled={cleanup.pending} onClick={() => changeView('all')}>All</button><button type="button" className={view === 'unattached' ? 'active' : ''} aria-pressed={view === 'unattached'} disabled={cleanup.pending} onClick={() => changeView('unattached')}>Unattached only</button></div>}
    <div className="policy-create-notice" aria-live="polite" aria-atomic="true">{createdNotice && <p className="policy-notice">{createdNotice}</p>}</div>
    {!termRejected && policies.isError && <ErrorBanner error={policies.error} retry={() => { void policies.refetch() }} />}
    <CleanupResult regionRef={cleanup.regionRef} result={cleanup.result} guidance={cleanup.guidance} failures={cleanup.failures} />
    {searching !== null && <div className="policy-search-scope"><p><strong>{policySearchScopeText(searching)}</strong></p><p>{policySearchOrderText}</p></div>}
    {summary && <div className="cleanup-summary">
      {total && <CleanupTotal total={total} />}
      <p><strong>{pageSummaryText(summary.candidates, summary.total, 'policies')}</strong></p>
      <p>{`attached to identities: ${summary.attachedToIdentities}, attached to roles: ${summary.attachedToRoles}, built in: ${summary.builtIn}`}</p>
      <p id={limitId}>{runLimitText(batchOperationLimit)}</p>
      {cleanup.candidates.length > 0 && <p id={hintId}>{addPageHintText('unattached policies', batchOperationLimit)}</p>}
      {summary.candidates === 0 && <p>{noCandidatesText('policies')}</p>}
      {nextCursor && <p>{otherPagesHint('policies')}</p>}
    </div>}
    {summary && <div id={noticeId} className="cleanup-notice" aria-live="polite" aria-atomic="true">{cleanup.limitReached ? <p>{limitReachedText(batchOperationLimit)}</p> : cleanup.announcement && <p>{cleanup.announcement}</p>}</div>}
    <SelectedList noun="policy" items={cleanup.selected.map(policy => ({ id: policy.id, label: policy.name, onPage: displayedIds.has(policy.id) }))} limit={batchOperationLimit} remove={cleanup.remove} clear={cleanup.clearSelection} disabled={cleanup.pending} />
    {!termRejected && <DataTable rows={policies.data?.items ?? []} loading={policies.isPending} rowKey={row => row.id} columns={[
      ...(cleanup.candidates.length > 0 ? [{ label: 'Select', value: (row: PolicySummary) => cleanup.candidates.some(candidate => candidate.id === row.id) ? <input type="checkbox" aria-label={`Select ${row.name} for cleanup`} aria-describedby={described} checked={cleanup.isSelected(row.id)} onChange={() => cleanup.toggle(row)} /> : null }] : []),
      { label: 'Name', value: row => <strong>{row.name}</strong> },
      { label: 'Revision', value: row => row.revision },
      { label: 'Attachments', value: row => `${row.credential_attachment_count} identities / ${row.role_attachment_count} roles` },
      { label: 'Protection', value: row => row.deletable ? 'Operator managed' : 'Built in' },
      { label: 'Actions', value: row => <button className="icon-button" aria-label={`View ${row.name}`} title="View policy" onClick={() => select(row)}><Eye size={16} /></button> },
    ]} />}
    {!termRejected && <div className="policy-pagination"><button className="icon-button" aria-label="Previous policy page" title="Previous policy page" disabled={!cursors.canPrevious || policies.isFetching} onClick={() => { setCreatedName(null); cursors.previous() }}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" aria-label="Next policy page" title="Next policy page" disabled={!cursors.canAdvance(nextCursor) || policies.isFetching} onClick={() => { if (cursors.advance(nextCursor)) { setCreatedName(null); setRestarted(null) } }}><ChevronRight size={16} /></button></div>}
    {cleanup.open && <DestructiveDialog title="Delete unattached policies" description="Each policy is rechecked against authoritative attachment counts and deleted through the existing reviewed operation. Completed deletions are not rolled back if a later item fails." confirmLabel={`Delete ${cleanup.review?.length ?? 0} policies`} pending={cleanup.pending} keepFocusWhilePending onClose={cleanup.closeDialog} onConfirm={() => { void cleanup.run() }}><p>Each policy is rechecked immediately before it is deleted.</p><ul className="cleanup-impact">{(cleanup.review ?? []).map(policy => <li key={policy.id}><strong>{policy.name}</strong>: 0 identity attachments, 0 role attachments</li>)}</ul><CleanupProgress text={cleanup.progressLabel} /></DestructiveDialog>}
    {(selectedId || operation) && <DialogFlow fallbackFocus={createButton}>
    {selectedId && !operation && <ManagedPolicyDetail notice={createdNotice} detail={detail} close={() => setSelectedId(null)} edit={() => setOperation('edit')} remove={() => setOperation('delete')} />}
    {operation && <PolicyDialog operation={operation} initial={operation === 'create' ? undefined : detail.data} close={() => setOperation(null)} changed={changed => { setOperation(null); setCreatedName(operation === 'create' && changed ? changed.policy.name : null); if (operation === 'create') cursors.reset(); if (changed) setSelectedId(changed.policy.id); else setSelectedId(null) }} />}
    </DialogFlow>}
  </section>
}
