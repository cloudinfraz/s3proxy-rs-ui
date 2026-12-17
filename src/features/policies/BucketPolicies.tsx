import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Eye, Pencil, Trash2 } from 'lucide-react'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { invalidateControl } from '../../api/query-keys'
import { DataTable, DestructiveDialog, DialogFlow, ErrorBanner, Modal, RefreshButton } from '../../components/control'
import { ExactFinder } from '../find/exact-finder'
import { useCommittedTerm } from '../find/use-committed-term'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { completionGuard } from '../operations/state'
import { bucketPolicyFinderProps } from './bucket-policy-lookup'
import { BucketPolicySearch } from './BucketPolicySearch'
import { bucketPolicySearchDeclared, bucketSearchInvalidText, bucketSearchListedText, bucketSearchNoMatchText, bucketSearchOrderText, bucketSearchPendingText, bucketSearchScopeText, isBucketSearchTerm, retryBucketSearch } from './bucket-policy-search'
import { bucketPolicyRequest, formatPolicyDocument, policyKeys, scopeLabel, validationRequest, type BucketPolicyDetail, type PolicyScope } from './policy-state'

type ScopeKind = PolicyScope['kind']
type BucketPolicyReview = { authoritative: BucketPolicyDetail; request: Schema['ReviewBucketPolicyMutationRequest'] }

export default function BucketPolicies() {
  const client = useQueryClient()
  const fallbackFocus = useRef<HTMLHeadingElement>(null)
  const [kind, setKind] = useState<ScopeKind>('direct')
  // Bucket name search (T021): the committed term (300 ms idle or Enter, empty = the normal list) is part of the query key and of the
  // cursor-history reset key, as are the scope and its after_key. Terms live in memory only.
  const search = useCommittedTerm()
  const term = search.committed
  const searchable = bucketPolicySearchDeclared && isBucketSearchTerm(term)
  const termRejected = bucketPolicySearchDeclared && term !== '' && !searchable
  const searching = searchable ? term : null
  const cursors = useCursorHistory({ resetKey: `${kind}|${bucketPolicySearchDeclared ? term : ''}` })
  const cursor = cursors.cursor
  const list = useQuery({ queryKey: searching !== null ? policyKeys.bucketSearch(kind, searching, cursor) : policyKeys.bucketList(kind, cursor), ...(termRejected ? { enabled: false } : {}), ...(searching === null ? {} : { retry: retryBucketSearch, refetchOnWindowFocus: false, refetchOnReconnect: false }), queryFn: ({ signal }) => {
    // An invalid term is never searched and never replaced by the ordinary list (also not by Refresh or Retry).
    if (termRejected) throw new Error('Search term not sent')
    return invokeOperation('listAdminBucketPolicies', { parameters: { query: { limit: 100, scope_kind: kind, after_key: cursor ?? undefined, ...(searching !== null ? { bucket_prefix: searching } : {}) } }, signal })
  } })
  const [scope, setScope] = useState<PolicyScope | null>(null)
  // A detail read by the exact finder is fresh: opening it must not read it a second time (only while that scope is open).
  const [seeded, setSeeded] = useState<PolicyScope | null>(null)
  const detail = useQuery({ queryKey: scope ? policyKeys.bucketDetail(scope) : policyKeys.bucketList(kind, 'detail-disabled'), enabled: scope !== null, staleTime: scope && seeded && scope === seeded ? Infinity : 0, queryFn: ({ signal }) => getBucketPolicy(scope!, signal) })
  const [operation, setOperation] = useState<'edit' | 'delete' | null>(null)
  // Only what is displayed is used: an invalid term shows no list.
  const rows = termRejected ? [] : list.data?.items ?? []
  const nextKey = termRejected ? null : list.data?.next_after_key
  const searchStatus = termRejected ? bucketSearchInvalidText : searching === null ? '' : list.isError ? '' : list.isPending ? bucketSearchPendingText(searching) : rows.length === 0 ? bucketSearchNoMatchText(searching) : bucketSearchListedText(searching, Boolean(nextKey))
  return <section className="policy-section" aria-labelledby="bucket-policy-title"><div className="section-heading"><div><h2 ref={fallbackFocus} tabIndex={-1} id="bucket-policy-title">Bucket policies</h2><p>Direct global and credential-scoped virtual policies are separate authorization scopes.</p></div><RefreshButton pending={list.isFetching || detail.isFetching} refresh={() => { if (!termRejected) void list.refetch(); if (scope) void detail.refetch() }} /></div>
    <div className="scope-switch" role="group" aria-label="Bucket policy scope"><button className={kind === 'direct' ? 'active' : ''} aria-pressed={kind === 'direct'} onClick={() => { setKind('direct'); cursors.reset(); setScope(null) }}>Direct global</button><button className={kind === 'virtual' ? 'active' : ''} aria-pressed={kind === 'virtual'} onClick={() => { setKind('virtual'); cursors.reset(); setScope(null) }}>Virtual scoped</button></div>
    <p className="policy-notice">{kind === 'direct' ? 'Direct policies authorize the global S3 bucket name.' : 'Virtual policies are isolated by stable virtual bucket and owning credential IDs.'} No action here changes Azure containers, blobs, or routing.</p>
    {kind === 'direct' && <ExactFinder {...bucketPolicyFinderProps} onFound={(found, bucket) => { client.setQueryData(policyKeys.bucketDetail(found.policy.scope), found); setSeeded(found.policy.scope); setScope(found.policy.scope); return `Direct bucket policy for "${bucket}" opened.` }} />}
    {bucketPolicySearchDeclared && <BucketPolicySearch value={search.input} onChange={search.setInput} onSubmit={search.submit} onClear={search.clear} invalid={termRejected} status={searchStatus} />}
    {searching !== null && <div className="policy-search-scope"><p><strong>{bucketSearchScopeText(searching)}</strong></p><p>{bucketSearchOrderText(kind)}</p></div>}
    {!termRejected && list.isError && <ErrorBanner error={list.error} retry={() => { void list.refetch() }} />}
    {!termRejected && <DataTable rows={rows} loading={list.isPending} rowKey={row => row.scope.kind === 'direct' ? `direct:${row.scope.bucket}` : `virtual:${row.scope.bucket_id}`} columns={[{ label: 'Scope', value: row => scopeLabel(row.scope) }, { label: 'Revision', value: row => row.revision }, { label: 'Updated', value: row => new Date(row.updated_at).toLocaleString() }, { label: 'Actions', value: row => <button className="icon-button" title="View bucket policy" aria-label={`View ${scopeLabel(row.scope)}`} onClick={() => setScope(row.scope)}><Eye size={16} /></button> }]} />}
    {!termRejected && <div className="policy-pagination"><button className="icon-button" aria-label="Previous bucket policy page" title="Previous page" disabled={!cursors.canPrevious || list.isFetching} onClick={cursors.previous}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" aria-label="Next bucket policy page" title="Next page" disabled={!nextKey || list.isFetching} onClick={() => { cursors.advance(nextKey) }}><ChevronRight size={16} /></button></div>}
    {(scope || operation) && <DialogFlow fallbackFocus={fallbackFocus}>
    {scope && !operation && <Modal wide title={scopeLabel(scope)} description="Bucket policy details" onClose={() => setScope(null)} actions={<><RefreshButton pending={detail.isFetching} refresh={() => { void detail.refetch() }} /><button disabled={!detail.data || detail.isError || detail.isFetching} onClick={() => setOperation('edit')}><Pencil size={16} />Edit policy</button><button className="danger" disabled={!detail.data || detail.isError || detail.isFetching} onClick={() => setOperation('delete')}><Trash2 size={16} />Delete policy</button></>}><section aria-label="Bucket policy detail">
      {detail.isError && <ErrorBanner error={detail.error} retry={() => { void detail.refetch() }} />}{detail.isPending && <p role="status">Loading bucket policy...</p>}
      {detail.data && <><dl className="policy-detail-grid"><dt>Scope kind</dt><dd>{detail.data.policy.scope.kind}</dd><dt>Revision</dt><dd>{detail.data.policy.revision}</dd>{detail.data.policy.scope.kind === 'virtual' && <><dt>Owning credential</dt><dd>{detail.data.policy.scope.credential_id}</dd><dt>Virtual bucket ID</dt><dd>{detail.data.policy.scope.bucket_id}</dd></>}</dl><pre className="policy-document">{formatPolicyDocument(detail.data.document)}</pre></>}
    </section></Modal>}
    {operation && detail.data && <BucketPolicyDialog operation={operation} initial={detail.data} close={() => setOperation(null)} changed={next => { setOperation(null); if (!next) setScope(null); void invalidateControlQuery(list.refetch, detail.refetch, next) }} />}
    </DialogFlow>}
  </section>
}

async function invalidateControlQuery(refetchList: () => unknown, refetchDetail: () => unknown, detail: BucketPolicyDetail | null) { await refetchList(); if (detail) await refetchDetail() }

function BucketPolicyDialog({ operation, initial, close, changed }: { operation: 'edit' | 'delete'; initial: BucketPolicyDetail; close: () => void; changed: (detail: BucketPolicyDetail | null) => void }) {
  const client = useQueryClient()
  const [document, setDocument] = useState(formatPolicyDocument(initial.document))
  const [initialDocument] = useState(document)
  const [review, setReview] = useState<BucketPolicyReview | null>(null)
  const [validation, setValidation] = useState<Schema['AdminPolicyDraftValidationResponse'] | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [stale, setStale] = useState(false)
  const [pending, setPending] = useState(false)
  const guard = useRef(completionGuard())
  useEffect(() => { const owner = guard.current; return () => owner.cancel() }, [])
  function changeDocument(value: string) { guard.current.cancel(); setPending(false); setReview(null); setValidation(null); setError(null); setDocument(value) }
  async function prepare(event?: FormEvent) { event?.preventDefault(); const request = guard.current.begin(); setPending(true); setError(null); setStale(false); try { const source = document; if (operation === 'edit') { const result = await invokeOperation('validateAdminPolicyDraft', { body: validationRequest(source, 'bucket_policy') }); if (!guard.current.current(request)) return; setValidation(result); if (!result.valid) throw new Error('Resolve server validation findings before review') } const authoritative = await getBucketPolicy(initial.policy.scope); if (!guard.current.current(request)) return; setReview({ authoritative, request: bucketPolicyRequest(authoritative, operation === 'edit' ? source : undefined) }) } catch (cause) { if (guard.current.current(request)) setError(cause instanceof Error ? cause : new Error('Bucket policy review failed')) } finally { if (guard.current.current(request)) setPending(false) } }
  async function persist() { if (!review || pending) return; const request = guard.current.begin(); setPending(true); setError(null); try { const result = await mutateBucketPolicy(review.authoritative.policy.scope, operation, review.request); if (!guard.current.current(request)) return; await invalidateControl(client); changed(result.detail) } catch (cause) { if (!guard.current.current(request)) return; setError(cause instanceof Error ? cause : new Error('Bucket policy change failed')); setReview(null); if (cause instanceof ApiError && cause.status === 409) { setStale(true); await invalidateControl(client) } } finally { if (guard.current.current(request)) setPending(false) } }
  if (operation === 'delete' && review) return <DestructiveDialog title="Delete bucket policy" description={`${scopeLabel(review.authoritative.policy.scope)}. Permanently removes authorization metadata for this exact scope; Azure storage and routing are unchanged.`} confirmLabel={`Delete policy for ${scopeLabel(review.authoritative.policy.scope)}`} pending={pending} onClose={() => setReview(null)} onConfirm={() => { void persist() }}><dl className="policy-detail-grid"><dt>Scope</dt><dd>{scopeLabel(review.authoritative.policy.scope)}</dd><dt>Reviewed revision</dt><dd>{review.authoritative.policy.revision}</dd></dl>{error && <ErrorBanner error={error} />}</DestructiveDialog>
  return <Modal wide dirty={document !== initialDocument} title={review ? 'Confirm: edit bucket policy' : `${operation === 'edit' ? 'Edit' : 'Delete'} bucket policy`} description={`${scopeLabel(initial.policy.scope)}. Authorization metadata only; Azure storage and routing are unchanged.`} onClose={close} pending={pending}>{error && <ErrorBanner error={error} retry={stale ? () => { void prepare() } : undefined} />}{stale && <p className="policy-notice">Authoritative policy state changed. Your draft is preserved for re-review.</p>}{review ? <><dl className="policy-detail-grid"><dt>Scope</dt><dd>{scopeLabel(review.authoritative.policy.scope)}</dd><dt>Reviewed revision</dt><dd>{review.authoritative.policy.revision}</dd>{operation === 'edit' && <><dt>Statements</dt><dd>{validation?.statements ?? 'Unavailable'}</dd><dt>Compiled bytes</dt><dd>{validation?.compiled_bytes ?? 'Unavailable'}</dd></>}</dl><div className="dialog-actions"><button disabled={pending} onClick={() => setReview(null)}>Back</button><button className="primary" disabled={pending} onClick={() => { void persist() }}>{pending ? 'Applying...' : 'Confirm change'}</button></div></> : <form className="operation-form" onSubmit={event => { void prepare(event) }}>{operation === 'edit' ? <><label>Policy document<textarea className="policy-editor" spellCheck={false} value={document} onChange={event => changeDocument(event.target.value)} /></label>{validation && !validation.valid && <ul className="policy-violations">{validation.violations.map((item, index) => <li key={`${item.code}-${index}`}>{item.field}: {item.message}</li>)}</ul>}</> : <p>This removes only the policy for this exact {initial.policy.scope.kind} scope.</p>}<div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className={operation === 'delete' ? 'danger' : 'primary'} disabled={pending}>{pending ? 'Refreshing review...' : 'Review change'}</button></div></form>}</Modal>
}

function getBucketPolicy(scope: PolicyScope, signal?: AbortSignal) {
  return scope.kind === 'direct'
    ? invokeOperation('getAdminDirectBucketPolicy', { parameters: { path: { bucket: scope.bucket } }, signal })
    : invokeOperation('getAdminVirtualBucketPolicy', { parameters: { path: { bucket_id: scope.bucket_id } }, signal })
}

function mutateBucketPolicy(scope: PolicyScope, operation: 'edit' | 'delete', body: Schema['ReviewBucketPolicyMutationRequest']) {
  if (scope.kind === 'direct') return operation === 'edit'
    ? invokeOperation('updateReviewedAdminDirectBucketPolicy', { parameters: { path: { bucket: scope.bucket } }, body })
    : invokeOperation('deleteReviewedAdminDirectBucketPolicy', { parameters: { path: { bucket: scope.bucket } }, body })
  return operation === 'edit'
    ? invokeOperation('updateReviewedAdminVirtualBucketPolicy', { parameters: { path: { bucket_id: scope.bucket_id } }, body })
    : invokeOperation('deleteReviewedAdminVirtualBucketPolicy', { parameters: { path: { bucket_id: scope.bucket_id } }, body })
}