import { useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ApiError } from '../../api/client'
import { controlQueries } from '../../api/control'
import { controlKeys } from '../../api/query-keys'
import { ErrorBanner, Page, RefreshButton } from '../../components/control'
import { EphemeralCredentials } from '../../components/EphemeralCredentials'
import { useReviewedMutation } from '../lifecycle/use-reviewed-mutation'
import { replacementIdentityDraft } from './payloads'
import DirectMappingDetails from './DirectMappingDetails'
import { batchOperationLimit } from '../operations/batch'
import { cleanupDescription, cleanupHintId, IdentityCleanupDialog, IdentityCleanupPanel, IdentityCleanupResult, IdentityCleanupSelection, IdentityCleanupSummary } from './IdentityCleanup'
import { identityCleanupCapability } from './identity-cleanup-capability'
import { identityViewMode } from './identity-view'
import IdentityFinder from './IdentityFinder'
import { IdentitySearchControl } from './IdentitySearch'
import { identitySearchFailedText, identitySearchInvalidText, identitySearchLabel, identitySearchNoResultText, identitySearchRestartedText } from './identity-search'
import { useIdentitySearch } from './use-identity-search'
import { IdentityConfirmDialog, IdentityCreateDialog, IdentityDetailsDialog, IdentityEditDialog } from './IdentityDialogs'
import { IdentityPagination, IdentityTable } from './IdentityTable'
import { useBackendChoice } from './use-backend-choice'
import { useIdentityCleanup } from './use-identity-cleanup'
import { useIdentityData } from './use-identity-data'
import { useIdentityWorkflow } from './use-identity-workflow'
import './identities.css'

/**
 * Composition only: queries (`useIdentityData`), the request/credential lifecycle (`useIdentityWorkflow`)
 * and bulk cleanup (`useIdentityCleanup`) are hooks; markup lives in the Identity* components. The one-time
 * secret is read from the workflow and passed to `EphemeralCredentials` only (docs/mutation-lifecycles.md, section 8).
 */
export default function IdentitiesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const viewMode = identityViewMode(searchParams.get('mode'))
  const directMappingsOnly = viewMode === 'direct'
  const readinessIdentityId = searchParams.get('finding') === 'identity_no_enabled_mapping' ? searchParams.get('credential_id') : null
  // The search is a view of the list only: it never enters the cleanup scope, so the selection survives it (009 FR-140).
  const searchControl = useIdentitySearch()
  const searchOffered = identityCleanupCapability.search
  const searchTerm = searchOffered ? searchControl.search : null
  const searchInvalid = searchOffered && searchControl.invalid
  const data = useIdentityData(viewMode, readinessIdentityId, searchTerm, searchInvalid)
  const { identities, cursors, page, backendSelector, capabilities, readiness, readinessFromPage, unmappedOnly, serverCount, total } = data
  const backend = useBackendChoice(backendSelector)
  const mutation = useReviewedMutation<never>()
  const cleanup = useIdentityCleanup({ mutation, data, readinessIdentityId, scopeKey: JSON.stringify([viewMode, readinessIdentityId]), pageKey: `${viewMode}|${data.searchKey ? `${data.searchKey}|` : ''}${cursors.cursor ?? ''}` })
  const workflow = useIdentityWorkflow({ mutation, backend, directMappingsOnly, unmappedOnly, readinessIdentityId, resetCleanup: cleanup.reset })
  const { action, detailsKey, creating, pending, error, indeterminate, dismiss } = workflow
  const draft = action?.kind === 'replace' ? replacementIdentityDraft(action.identity) : undefined
  // An identity opened by exact access key is shown from the projection that lookup just read, never from the list
  // row or an older cache entry: every successful lookup writes the detail cache under the stable id and the details
  // prefer it. Opening a row from the table drops the lookup, so the row (the displayed page) is shown again.
  const client = useQueryClient()
  const [foundId, setFoundId] = useState<string | null>(null)
  const detailsIdentityOnPage = identities.isError ? undefined : identities.data?.find(identity => (identity.credential_id ?? identity.s3_access_key) === detailsKey)
  const foundOpen = foundId !== null && detailsKey === foundId
  const foundDetails = useQuery({ ...controlQueries.identity(foundId ?? ''), enabled: foundOpen })
  const detailsIdentity = foundOpen ? foundDetails.data ?? detailsIdentityOnPage : detailsIdentityOnPage
  const refresh = () => { if (!searchInvalid) void identities.refetch(); if (foundOpen) void foundDetails.refetch(); if (unmappedOnly && identityCleanupCapability.serverCount) void serverCount.refetch() }
  const selectable = new Set(cleanup.candidates.map(identity => identity.s3_access_key))
  // One rule for the summary, the hint and the after-action message: the readiness identity counts only when it is an eligible candidate off this page.
  const readinessEligible = Boolean(readiness.data && !readinessFromPage && cleanup.candidates.some(identity => identity.credential_id === readiness.data?.credential_id))
  const cleanupId = useId()
  const described = cleanupDescription(cleanupId)
  // Same rows the table shows (cached rows stay usable after a failed refresh), so the limit text and notice stay reachable.
  const rows = identities.data
  // The one polite message of the search: what the shown rows are, or why there are none. Never a count.
  const searchStatus = !searchOffered ? '' : searchInvalid ? identitySearchInvalidText(searchControl.field)
    : !searchTerm ? ''
      : identities.isError ? identitySearchFailedText(searchTerm)
        : identities.isPending ? `Searching for "${searchTerm.term}"...`
          : `${data.restarted ? `${identitySearchRestartedText} ` : ''}${rows?.length === 0 ? identitySearchNoResultText(searchTerm) : identitySearchLabel(searchTerm)}`
  const pageKeys = new Set((rows ?? []).map(identity => identity.credential_id))
  const pageCandidates = cleanup.candidates.filter(identity => pageKeys.has(identity.credential_id))

  return <Page title={directMappingsOnly ? 'Direct mappings' : 'S3 identities'} subtitle={directMappingsOnly ? 'S3 identities and Azure account routes' : 'Signing identities and their control-plane dependencies'} action={<div className="page-actions"><RefreshButton pending={identities.isFetching || (unmappedOnly && serverCount.isFetching)} refresh={refresh} /><button className="primary" onClick={workflow.openCreate}><Plus size={17} /> {directMappingsOnly ? 'Add direct mapping' : 'Create identity'}</button></div>}>
    <label className="identity-view-filter">View<select value={viewMode} onChange={event => { dismiss(); cleanup.reset(); cursors.reset(); setSearchParams(event.target.value === 'all' ? {} : { mode: event.target.value }) }}><option value="all">All identities</option><option value="direct">Direct mappings</option>{identityCleanupCapability.unmappedFilter && <option value="unmapped">Unmapped virtual only</option>}</select></label>
    {searchOffered && <IdentitySearchControl field={searchControl.field} input={searchControl.input} status={searchStatus} invalid={searchInvalid} setField={searchControl.setField} setInput={searchControl.setInput} submit={searchControl.submit} clear={searchControl.clear} />}
    {!directMappingsOnly && <IdentityFinder choose={identity => { client.setQueryData(controlKeys.detail('identities', identity.credential_id!), identity); setFoundId(identity.credential_id); workflow.openDetails(identity) }} foundText={accessKey => `Identity "${accessKey}" opened.`} />}
    {!directMappingsOnly && rows && <IdentityCleanupSummary id={cleanupId} searching={searchTerm !== null} rows={rows.length} candidatesOnPage={pageCandidates.length} readinessOffPage={readinessEligible} total={total} hasNextPage={Boolean(page.data?.next_after_id)} limit={batchOperationLimit} limitReached={cleanup.limitReached} announcement={cleanup.announcement} />}
    {!directMappingsOnly && (cleanup.candidates.length > 0 || cleanup.selected.length > 0) && <IdentityCleanupSelection selected={cleanup.selected} rows={rows ?? []} remove={cleanup.remove} clear={cleanup.clearSelection} disabled={pending} />}
    {!directMappingsOnly && <IdentityCleanupPanel readinessEligible={readinessEligible} hintId={cleanupHintId(cleanupId)} describedBy={described} candidates={cleanup.candidates} selectedCount={cleanup.selected.length} pending={pending} readinessCandidate={readiness.data && !readinessFromPage ? readiness.data.s3_access_key : undefined} selectListed={cleanup.selectListed} openDialog={cleanup.openDialog} />}
    {readiness.isError && <ErrorBanner error={new Error('The identity referenced by configuration readiness is no longer available.')} retry={() => { void readiness.refetch() }} />}
    <IdentityCleanupResult regionRef={cleanup.regionRef} result={cleanup.result} guidance={cleanup.guidance} failures={cleanup.failures} />
    {identities.isError && <ErrorBanner error={identities.error} retry={refresh} />}
    {!searchInvalid && (!identities.isError || identities.data) && <IdentityTable rows={identities.data ?? []} loading={identities.isPending} directMappingsOnly={directMappingsOnly} selectable={directMappingsOnly ? new Set() : selectable} isSelected={cleanup.isSelected} toggle={cleanup.toggle} describedBy={described} view={identity => { setFoundId(null); workflow.openDetails(identity) }} act={workflow.openAction} />}
    {!searchInvalid && <IdentityPagination page={cursors.page} canPrevious={cursors.canPrevious} canNext={cursors.canAdvance(page.data?.next_after_id)} fetching={identities.isFetching} previous={() => { dismiss(); cleanup.closeDialog(); data.clearRestart(); cursors.previous() }} next={() => { const next = page.data?.next_after_id; if (cursors.canAdvance(next)) { dismiss(); cleanup.closeDialog(); data.clearRestart(); cursors.advance(next) } }} />}
    {cleanup.open && <IdentityCleanupDialog selected={cleanup.review ?? []} reviews={cleanup.reviews} settled={cleanup.reviewsSettled} deletable={cleanup.deletableCount} pending={pending} progress={cleanup.progressLabel} close={cleanup.closeDialog} confirm={() => { void cleanup.run() }} />}
    {(creating || draft) && <IdentityCreateDialog draft={draft} directMappingsOnly={directMappingsOnly} virtualMapping={workflow.isVirtualMapping()} pending={pending} indeterminate={indeterminate} error={error} choice={backend} selector={backendSelector} submit={workflow.create} close={dismiss} />}
    {action?.kind === 'edit' && <IdentityEditDialog identity={action.identity} directMappingsOnly={directMappingsOnly} pending={pending} error={error} choice={backend} selector={backendSelector} submit={workflow.confirm} close={dismiss} />}
    {action && (action.kind === 'rotate' || action.kind === 'delete') && <IdentityConfirmDialog action={{ ...action, kind: action.kind }} directMappingsOnly={directMappingsOnly} indeterminate={indeterminate} pending={pending} error={error} close={dismiss} confirm={() => { void workflow.confirm() }} />}
    {detailsKey && !directMappingsOnly && <IdentityDetailsDialog identity={detailsIdentity} fetching={identities.isFetching || foundDetails.isFetching} refresh={refresh} close={dismiss} />}
    {detailsKey && directMappingsOnly && <DirectMappingDetails
      identity={detailsIdentity}
      backends={backend.selectedBackend.data ? [backend.selectedBackend.data] : backend.backendFromPage ? [backend.backendFromPage] : backend.selectedBackend.error instanceof ApiError && backend.selectedBackend.error.status === 404 ? [] : undefined}
      capabilities={capabilities.isError ? undefined : capabilities.data}
      onClose={dismiss}
    />}
    {workflow.oneTime && <EphemeralCredentials material={workflow.oneTime} dismiss={workflow.acknowledgeCredentials} acknowledgeLabel={workflow.isVirtualMapping() ? 'I stored these securely; continue' : undefined} pending={workflow.isVirtualMapping() && pending} />}
  </Page>
}
