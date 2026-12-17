import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, Eye, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
import { ApiError } from '../../api/client'
import { controlKeys } from '../../api/query-keys'
import { invokeOperation } from '../../api/operations'
import { DataTable, ErrorBanner, Page, RefreshButton } from '../../components/control'
import { useCommittedTerm } from '../find/use-committed-term'
import { useBackendSelectorPage } from '../backends/backend-selector'
import { requestedMappingIdentity, virtualIdentityCreationPath } from '../identities/credential-mapping-workflow'
import { useIdentitySelectorPage } from '../identities/identity-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { MappingSearch } from './MappingSearch'
import { isMappingSearchTerm, mappingSearchDeclared, mappingSearchInvalidText, mappingSearchListedText, mappingSearchNoMatchText, mappingSearchOrderText, mappingSearchPendingText, mappingSearchRestartedText, mappingSearchScopeText } from './mapping-search'
import { mappingDraft } from './routing'
import MappingDialogs from './MappingDialogs'
import { useMappingForm } from './use-mapping-form'
import { useMappingRouting } from './use-mapping-routing'
import { useMappingWorkflow } from './use-mapping-workflow'
import type { Schema } from '../../api/control'
import './buckets.css'

type Summary = Schema['VirtualMappingSummary']

const isConflict = (cause: unknown): cause is ApiError => cause instanceof ApiError && cause.status === 409
/** Same single retry as the app default, but never for an answer the server meant (400 invalid term, 409 vanished cursor). */
const retrySearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)

export default function VirtualMappingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const mappingIntent = searchParams.get('create') === 'mapping' ? searchParams.toString() : null
  const requestedIdentityId = requestedMappingIdentity(searchParams)
  // Search (T020): the committed term (300 ms idle or Enter, empty = the normal list) is part of the cursor history key and of the query key,
  // so a term change starts at page 1 and an earlier request is aborted by React Query. Terms live in memory only.
  const search = useCommittedTerm()
  const searchField = useRef<HTMLInputElement>(null)
  const term = search.committed
  const searchable = mappingSearchDeclared && isMappingSearchTerm(term)
  const termRejected = mappingSearchDeclared && term !== '' && !searchable
  const searching = searchable ? term : null
  const cursors = useCursorHistory({ resetKey: mappingSearchDeclared ? term : '' })
  const { cursor } = cursors
  const client = useQueryClient()
  const searchKey = (value: string, after: string | null) => [...controlKeys.list('buckets'), 'search', { term: value }, 'page', after] as const
  const mappings = useQuery({ queryKey: searching !== null ? searchKey(searching, cursor) : [...controlKeys.list('buckets'), 'page', cursor], enabled: !termRejected, ...(searching === null ? {} : { retry: retrySearch, refetchOnWindowFocus: false, refetchOnReconnect: false }), queryFn: async ({ signal }) => {
    // An invalid term is never searched and never replaced by the ordinary list (also not by Refresh or Retry).
    if (termRejected) throw new Error('Search term not sent')
    let result
    try {
      result = await invokeOperation('listVirtualMappings', { parameters: { query: { limit: 100, after_id: cursor ?? undefined, ...(searching !== null ? { virtual_bucket_name_prefix: searching } : {}) } }, signal })
    } catch (cause) {
      // The vanished cursor means the first page may be stale too: the restart must read it again, not reuse the cache.
      if (searching !== null && cursor !== null && isConflict(cause)) client.removeQueries({ queryKey: searchKey(searching, null), exact: true })
      throw cause
    }
    if (!result || !Array.isArray(result.items) || result.items.length > 100 || !(result.next_after_id === null || typeof result.next_after_id === 'string')) throw new Error('Invalid mapping page response')
    return result
  } })
  // A search page after the first answers 409 when its cursor row vanished (contract): restart once at page 1 and say so.
  // Page 1 carries no cursor, so this cannot loop.
  const [handled, setHandled] = useState<Error | null>(null)
  const [restarted, setRestarted] = useState<string | null>(null)
  if (searching !== null && cursor !== null && isConflict(mappings.error) && mappings.error !== handled) {
    setHandled(mappings.error)
    cursors.reset()
    setRestarted(searching)
  }
  const identitySelector = useIdentitySelectorPage('virtual')
  const backendSelector = useBackendSelectorPage()
  const form = useMappingForm()
  const routing = useMappingRouting({ draft: form.draft, selected: form.selected, mappingIntent, requestedIdentityId, identitySelector, backendSelector })
  const workflow = useMappingWorkflow({ form, routing, requestedIdentityId, mappingIntent, consumeIntent: () => { setSearchParams({}, { replace: true }) }, saved: cursors.reset })
  const { capabilities, ownerQuery, requestedIdentityQuery, backendQuery, defaultBackendQuery, backendMissing, defaultBackendMissing, context } = routing
  // Only what is displayed is used: an invalid term shows no list.
  const shown = termRejected ? undefined : mappings.data
  // A new search can remove the row whose button opened the dialog. Then focus returns to the search field instead of the document body
  // (the opener itself while it still exists, as before). The open mapping and its review context are untouched.
  const dialogOpen = Boolean(form.operation)
  const [opener, setOpener] = useState<Element | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (dialogOpen !== wasOpen) { setWasOpen(dialogOpen); if (dialogOpen) setOpener(document.activeElement) }
  useEffect(() => {
    if (dialogOpen || !opener || opener === document.body) return
    const timer = setTimeout(() => { (opener instanceof HTMLElement && opener.isConnected ? opener : searchField.current)?.focus({ preventScroll: true }); setOpener(null) }, 0)
    return () => { clearTimeout(timer) }
  }, [dialogOpen, opener])
  const next = shown?.next_after_id
  const restartNotice = restarted === searching && searching !== null && cursors.page === 1 ? mappingSearchRestartedText : ''
  const searchStatus = termRejected ? mappingSearchInvalidText : searching === null ? '' : mappings.isError ? '' : mappings.isPending ? mappingSearchPendingText(searching) : mappings.data?.items.length === 0 ? mappingSearchNoMatchText(searching) : mappingSearchListedText(searching, Boolean(next))
  return <Page title="Bucket routing" action={<div className="page-actions"><RefreshButton pending={mappings.isFetching} refresh={() => { if (!termRejected) void mappings.refetch() }} /><Link className="mapping-create-identity" to={virtualIdentityCreationPath}><KeyRound size={17} /> Create virtual identity</Link><button className="primary" disabled={!context} onClick={() => { workflow.openCreate(mappingDraft()) }}><Plus size={17} /> Add bucket routing</button></div>}>
    {mappingSearchDeclared && <MappingSearch inputRef={searchField} value={search.input} onChange={search.setInput} onSubmit={search.submit} onClear={search.clear} invalid={termRejected} status={[restartNotice, searchStatus].filter(Boolean).join(' ')} />}
    {searching !== null && <div className="mapping-search-scope"><p><strong>{mappingSearchScopeText(searching)}</strong></p><p>{mappingSearchOrderText}</p></div>}
    {[mappings, identitySelector.query, backendSelector.query, ownerQuery, requestedIdentityQuery, capabilities].map((query, index) => query.isError && !(query === mappings && termRejected) && <ErrorBanner key={index} error={query.error} retry={() => { void query.refetch() }} />)}
    {backendQuery.isError && !backendMissing && <ErrorBanner error={backendQuery.error} retry={() => { void backendQuery.refetch() }} />}
    {defaultBackendQuery.isError && !defaultBackendMissing && <ErrorBanner error={defaultBackendQuery.error} retry={() => { void defaultBackendQuery.refetch() }} />}
    {!termRejected && (!mappings.isError || mappings.data) && <DataTable rows={shown?.items ?? []} rowKey={row => row.id} loading={mappings.isPending} columns={[
      { label: 'S3 bucket', value: row => row.virtual_bucket_name },
      { label: 'Container', value: row => row.azure_container },
      { label: 'Identity', value: row => row.credential_access_key },
      { label: 'Status', value: row => row.enabled ? 'Enabled' : 'Disabled' },
      { label: 'Actions', value: (row: Summary) => <div className="row-actions"><button className="icon-button" title="View mapping details" aria-label={`View ${row.virtual_bucket_name}`} onClick={() => { void workflow.open('detail', row.id) }}><Eye size={16} /></button><button className="icon-button" title="Edit mapping" aria-label={`Edit ${row.virtual_bucket_name}`} disabled={!context} onClick={() => { void workflow.open('edit', row.id) }}><Pencil size={16} /></button><button className="icon-button danger" title="Remove mapping" aria-label={`Remove ${row.virtual_bucket_name}`} onClick={() => { void workflow.open('delete', row.id) }}><Trash2 size={16} /></button></div> },
    ]} />}
    {!termRejected && <div className="mapping-pagination"><button className="icon-button" title="Previous page" aria-label="Previous page" disabled={!cursors.canPrevious || mappings.isFetching} onClick={cursors.previous}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" title="Next page" aria-label="Next page" disabled={!cursors.canAdvance(next) || mappings.isFetching} onClick={() => { cursors.advance(next) }}><ChevronRight size={16} /></button></div>}
    <MappingDialogs form={form} routing={routing} workflow={workflow} identitySelector={identitySelector} backendSelector={backendSelector} />
  </Page>
}
