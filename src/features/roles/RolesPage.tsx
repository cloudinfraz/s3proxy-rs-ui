import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Clock, Eye, Link, MoreHorizontal, Plus, Power, ShieldCheck, Trash2, Unlink } from 'lucide-react'
import { DropdownMenu } from '@radix-ui/themes'
import { ApiError } from '../../api/client'
import { controlQueries } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { controlKeys } from '../../api/query-keys'
import { DataTable, DialogFlow, ErrorBanner, Modal, Page, RefreshButton } from '../../components/control'
import { useCommittedTerm } from '../find/use-committed-term'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { completionGuard } from '../operations/state'
import { retainedLabel, type RoleDetail, type RoleOperation } from './role-state'
import RoleDialog from './RoleDialog'
import { RoleNameSearch } from './RoleNameSearch'
import { isRoleSearchTerm, roleNameSearchDeclared, roleSearchInvalidText, roleSearchListedText, roleSearchNoMatchText, roleSearchOrderText, roleSearchPendingText, roleSearchRestartedText, roleSearchScopeText } from './role-search'
import './roles.css'

const isConflict = (cause: unknown): cause is ApiError => cause instanceof ApiError && cause.status === 409
/** Same single retry as the app default, but never for an answer the server meant (400 invalid term, 409 vanished cursor). */
const retrySearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)

export default function RolesPage() {
  const createButton = useRef<HTMLButtonElement>(null)
  // Name search (T019): the committed term (300 ms idle or Enter, empty = the normal list) is part of the cursor history key and of the query key.
  // The page's own query is the one request; React Query aborts the earlier one when the key changes. Terms live in memory only.
  const search = useCommittedTerm()
  const term = search.committed
  const searchable = roleNameSearchDeclared && isRoleSearchTerm(term)
  const termRejected = roleNameSearchDeclared && term !== '' && !searchable
  const searching = searchable ? term : null
  const cursors = useCursorHistory({ resetKey: roleNameSearchDeclared ? term : '' })
  const { cursor } = cursors
  // A restart after a vanished cursor bumps this number, so the first page is a new cache entry and is read again (the cache time is 10 s).
  const [restarts, setRestarts] = useState(0)
  const roles = useQuery({ queryKey: !roleNameSearchDeclared || term === '' ? [...controlKeys.list('roles'), 'page', cursor] : [...controlKeys.list('roles'), 'search', { term, cursor, restarts }], enabled: !termRejected, ...(searching === null ? {} : { retry: retrySearch }), queryFn: async ({ signal }) => {
    // An invalid term is never searched and never replaced by the unfiltered list (also not by Refresh or Retry).
    if (termRejected) throw new Error('Search term not sent')
    const result = await invokeOperation('listAdminRoles', { parameters: { query: { limit: 100, after_id: cursor ?? undefined, ...(searching !== null ? { role_name_prefix: searching } : {}) } }, signal })
    if (!result || !Array.isArray(result.items) || result.items.length > 100 || !result.limits || !(result.next_after_id === null || typeof result.next_after_id === 'string')) throw new Error('Invalid role page response')
    return result
  } })
  // A search page after the first answers 409 when its cursor row vanished (contract): restart once at page 1 and say so. Page 1 has no cursor, so this cannot loop.
  const [handled, setHandled] = useState<Error | null>(null)
  const [restarted, setRestarted] = useState<string | null>(null)
  if (searching !== null && cursor !== null && isConflict(roles.error) && roles.error !== handled) {
    setHandled(roles.error); cursors.reset(); setRestarts(count => count + 1); setRestarted(searching)
  }
  const capabilities = useQuery(controlQueries.capabilities)
  const [selected, setSelected] = useState<RoleDetail | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [operation, setOperation] = useState<RoleOperation | null>(null)
  const guard = useRef(completionGuard())
  useEffect(() => { const owner = guard.current; return () => owner.cancel() }, [])

  async function load(id: string) {
    const request = guard.current.begin(); setPending(true); setError(null); setSelectedId(id); setSelected(null)
    try {
      const detail = await invokeOperation('getAdminRole', { parameters: { path: { role_id: id } } })
      if (guard.current.current(request)) setSelected(detail)
    } catch (cause) { if (guard.current.current(request)) setError(new Error(cause instanceof Error ? cause.message : 'Role details unavailable')) }
    finally { if (guard.current.current(request)) setPending(false) }
  }

  function changed(detail: RoleDetail | null) {
    setSelected(detail); setSelectedId(detail?.role.id ?? null)
    if (operation === 'create') cursors.reset()
  }

  function dismissDetail() {
    guard.current.cancel(); setSelected(null); setSelectedId(null); setPending(false); setError(null)
  }

  const limits = selected?.limits ?? roles.data?.limits
  const nextCursor = roles.data?.next_after_id
  const restartNotice = restarted !== null && restarted === searching && cursors.page === 1 ? roleSearchRestartedText : ''
  const searchStatus = termRejected ? roleSearchInvalidText : searching === null ? '' : roles.isError ? '' : roles.isPending ? roleSearchPendingText(searching) : roles.data?.items.length === 0 ? roleSearchNoMatchText(searching) : roleSearchListedText(searching, Boolean(nextCursor))
  return <Page title="IAM roles" action={<div className="page-actions"><RefreshButton pending={roles.isFetching || pending} refresh={() => { if (!termRejected) void roles.refetch(); if (selectedId) void load(selectedId) }} /><button ref={createButton} className="primary" disabled={!roles.data || roles.isError} onClick={() => setOperation('create')}><Plus size={17} /> Create role</button></div>}>
    {roleNameSearchDeclared && <RoleNameSearch value={search.input} onChange={search.setInput} onSubmit={search.submit} onClear={search.clear} invalid={termRejected} status={[restartNotice, searchStatus].filter(Boolean).join(' ')} />}
    {!termRejected && roles.isError && <ErrorBanner error={roles.error} retry={() => { void roles.refetch() }} />}
    {capabilities.data && !capabilities.data.assume_role_ready && <p className="role-notice" role="status">AssumeRole is not ready in the current runtime configuration.</p>}
    {searching !== null && <div className="role-search-scope"><p><strong>{roleSearchScopeText(searching)}</strong></p><p>{roleSearchOrderText}</p></div>}
    {!termRejected && (!roles.isError || roles.data) && <DataTable rows={roles.data?.items ?? []} rowKey={role => role.id} loading={roles.isPending} columns={[
      { label: 'Role', value: role => <span className="role-name">{role.role_path}{role.role_name}</span> },
      { label: 'Account', value: role => role.account_id },
      { label: 'Status', value: role => <span className={`role-status ${role.enabled ? 'enabled' : ''}`}>{role.enabled ? 'Enabled' : 'Disabled'}</span> },
      { label: 'Maximum duration', value: role => `${role.max_session_duration_seconds} s` },
      { label: 'Actions', value: role => <button className="icon-button" title="View role" aria-label={`View ${role.role_name}`} onClick={() => { void load(role.id) }}><Eye size={16} /></button> },
    ]} />}
    {!termRejected && <div className="role-pagination"><button className="icon-button" title="Previous role page" aria-label="Previous role page" disabled={!cursors.canPrevious || roles.isFetching} onClick={cursors.previous}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" title="Next role page" aria-label="Next role page" disabled={!cursors.canAdvance(nextCursor) || roles.isFetching} onClick={() => { if (cursors.advance(nextCursor)) setRestarted(null) }}><ChevronRight size={16} /></button></div>}
    {(selectedId || operation) && <DialogFlow fallbackFocus={createButton}>
    {selectedId && !operation && <Modal wide title={selected?.role.role_name ?? 'Role details'} description="IAM role details" onClose={dismissDetail} actions={<>
      <RefreshButton pending={pending} refresh={() => { void load(selectedId) }} />
      <button disabled={!selected || pending || Boolean(error)} onClick={() => setOperation('trust')}><ShieldCheck size={16} />Replace trust</button>
      <button disabled={!selected || pending || Boolean(error)} onClick={() => setOperation('settings')}><Clock size={16} />Change duration</button>
      <DropdownMenu.Root><DropdownMenu.Trigger><button disabled={!selected || pending || Boolean(error)}><MoreHorizontal size={16} />Actions</button></DropdownMenu.Trigger><DropdownMenu.Content>
        <DropdownMenu.Item onSelect={() => setOperation('enabled')}><Power size={16} />{selected?.role.enabled ? 'Disable role' : 'Enable role'}</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => setOperation('attach')}><Link size={16} />Attach policy</DropdownMenu.Item>
        <DropdownMenu.Item disabled={!selected?.policies.length} onSelect={() => setOperation('detach')}><Unlink size={16} />Detach policy</DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item disabled={!selected || selected.role.enabled} onSelect={() => setOperation('retire')}><Clock size={16} />Retire sessions</DropdownMenu.Item>
        <DropdownMenu.Item color="red" disabled={!selected?.retained_sessions.deletion_eligible} onSelect={() => setOperation('delete')}><Trash2 size={16} />Delete role</DropdownMenu.Item>
      </DropdownMenu.Content></DropdownMenu.Root>
    </>}><section className="role-detail-content" aria-label="Role details">
      {error && <ErrorBanner error={error} retry={() => { void load(selectedId) }} />}
      {pending && <p role="status">Loading role...</p>}
      {selected && <>
        <dl className="role-detail-grid"><dt>Role ARN</dt><dd>{selected.role.role_arn}</dd><dt>Role ID</dt><dd>{selected.role.role_id}</dd><dt>Resource owner</dt><dd>{selected.role.resource_credential_id}</dd><dt>Maximum duration</dt><dd>{selected.role.max_session_duration_seconds} seconds</dd><dt>Status</dt><dd>{selected.role.enabled ? 'Enabled' : 'Disabled'}</dd><dt>Revisions</dt><dd>Lifecycle {selected.role.lifecycle_revision} / Trust {selected.role.trust_revision} / Attachments {selected.role.attachment_revision}</dd><dt>Retained sessions</dt><dd>{retainedLabel(selected.retained_sessions)}</dd></dl>
        <h3>Trust</h3><div className="role-trust-summary">{selected.trust.statements.map((statement, index) => <div key={index}><strong>{statement.effect}</strong><ul>{statement.principals.map(principal => <li key={principal}>{principal}</li>)}</ul>{statement.conditions.length > 0 ? <ul>{statement.conditions.map(condition => <li key={`${condition.operator}:${condition.key}`}>{condition.operator} / {condition.key} / Value hidden</li>)}</ul> : <p>No conditions</p>}</div>)}</div>
        <h3>Attached policies</h3>
        <DataTable rows={selected.policies} rowKey={policy => policy.id} columns={[{ label: 'Policy', value: policy => policy.name }, { label: 'Revision', value: policy => policy.revision }]} />
        <h3>Session retirement</h3><p>Retained rows: {retainedLabel(selected.retained_sessions)}. {selected.retained_sessions.deletion_eligible ? 'Eligible for deletion.' : selected.role.enabled ? 'Disable the role before retirement or deletion.' : 'Retained rows must reach zero before deletion.'}</p>
      </>}
    </section></Modal>}
    {operation && limits && <RoleDialog operation={operation} initial={operation === 'create' ? undefined : selected ?? undefined} limits={limits} close={() => setOperation(null)} changed={changed} />}
    </DialogFlow>}
  </Page>
}