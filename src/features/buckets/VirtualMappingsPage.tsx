import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, Eye, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
import { controlKeys } from '../../api/query-keys'
import { invokeOperation } from '../../api/operations'
import { DataTable, ErrorBanner, Page, RefreshButton } from '../../components/control'
import { useBackendSelectorPage } from '../backends/backend-selector'
import { requestedMappingIdentity, virtualIdentityCreationPath } from '../identities/credential-mapping-workflow'
import { useIdentitySelectorPage } from '../identities/identity-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { mappingDraft } from './routing'
import MappingDialogs from './MappingDialogs'
import { useMappingForm } from './use-mapping-form'
import { useMappingRouting } from './use-mapping-routing'
import { useMappingWorkflow } from './use-mapping-workflow'
import type { Schema } from '../../api/control'
import './buckets.css'

type Summary = Schema['VirtualMappingSummary']

export default function VirtualMappingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const mappingIntent = searchParams.get('create') === 'mapping' ? searchParams.toString() : null
  const requestedIdentityId = requestedMappingIdentity(searchParams)
  const cursors = useCursorHistory()
  const { cursor } = cursors
  const mappings = useQuery({ queryKey: [...controlKeys.list('buckets'), 'page', cursor], queryFn: async ({ signal }) => {
    const result = await invokeOperation('listVirtualMappings', { parameters: { query: { limit: 100, after_id: cursor ?? undefined } }, signal })
    if (!result || !Array.isArray(result.items) || result.items.length > 100 || !(result.next_after_id === null || typeof result.next_after_id === 'string')) throw new Error('Invalid mapping page response')
    return result
  } })
  const identitySelector = useIdentitySelectorPage('virtual')
  const backendSelector = useBackendSelectorPage()
  const form = useMappingForm()
  const routing = useMappingRouting({ draft: form.draft, selected: form.selected, mappingIntent, requestedIdentityId, identitySelector, backendSelector })
  const workflow = useMappingWorkflow({ form, routing, requestedIdentityId, mappingIntent, consumeIntent: () => { setSearchParams({}, { replace: true }) }, saved: cursors.reset })
  const { capabilities, ownerQuery, requestedIdentityQuery, backendQuery, defaultBackendQuery, backendMissing, defaultBackendMissing, context } = routing
  const next = mappings.data?.next_after_id
  return <Page title="Bucket routing" action={<div className="page-actions"><RefreshButton pending={mappings.isFetching} refresh={() => { void mappings.refetch() }} /><Link className="mapping-create-identity" to={virtualIdentityCreationPath}><KeyRound size={17} /> Create virtual identity</Link><button className="primary" disabled={!context} onClick={() => { workflow.openCreate(mappingDraft()) }}><Plus size={17} /> Add bucket routing</button></div>}>
    {[mappings, identitySelector.query, backendSelector.query, ownerQuery, requestedIdentityQuery, capabilities].map((query, index) => query.isError && <ErrorBanner key={index} error={query.error} retry={() => { void query.refetch() }} />)}
    {backendQuery.isError && !backendMissing && <ErrorBanner error={backendQuery.error} retry={() => { void backendQuery.refetch() }} />}
    {defaultBackendQuery.isError && !defaultBackendMissing && <ErrorBanner error={defaultBackendQuery.error} retry={() => { void defaultBackendQuery.refetch() }} />}
    {(!mappings.isError || mappings.data) && <DataTable rows={mappings.data?.items ?? []} rowKey={row => row.id} loading={mappings.isPending} columns={[
      { label: 'S3 bucket', value: row => row.virtual_bucket_name },
      { label: 'Container', value: row => row.azure_container },
      { label: 'Identity', value: row => row.credential_access_key },
      { label: 'Status', value: row => row.enabled ? 'Enabled' : 'Disabled' },
      { label: 'Actions', value: (row: Summary) => <div className="row-actions"><button className="icon-button" title="View mapping details" aria-label={`View ${row.virtual_bucket_name}`} onClick={() => { void workflow.open('detail', row.id) }}><Eye size={16} /></button><button className="icon-button" title="Edit mapping" aria-label={`Edit ${row.virtual_bucket_name}`} disabled={!context} onClick={() => { void workflow.open('edit', row.id) }}><Pencil size={16} /></button><button className="icon-button danger" title="Remove mapping" aria-label={`Remove ${row.virtual_bucket_name}`} onClick={() => { void workflow.open('delete', row.id) }}><Trash2 size={16} /></button></div> },
    ]} />}
    <div className="mapping-pagination"><button className="icon-button" title="Previous page" aria-label="Previous page" disabled={!cursors.canPrevious || mappings.isFetching} onClick={cursors.previous}><ChevronLeft size={16} /></button><span>Page {cursors.page}</span><button className="icon-button" title="Next page" aria-label="Next page" disabled={!cursors.canAdvance(next) || mappings.isFetching} onClick={() => { cursors.advance(next) }}><ChevronRight size={16} /></button></div>
    <MappingDialogs form={form} routing={routing} workflow={workflow} identitySelector={identitySelector} backendSelector={backendSelector} />
  </Page>
}
