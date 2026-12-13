import { useQuery } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { controlQueries, type Schema } from '../../api/control'
import type { useBackendSelectorPage } from '../backends/backend-selector'
import type { useIdentitySelectorPage } from '../identities/identity-selector'
import { reviewedRoutingContext, type Mapping, type MappingDraft, type RoutingContext } from './routing'

/**
 * Read-only routing metadata for the mapping dialogs: selected owner and backend options
 * (including the cross-page lookups fixed in #65/#69), the handed-off identity and the
 * reviewed routing context. The selected owner and backend stay explicit by id.
 */
export function useMappingRouting({ draft, selected, mappingIntent, requestedIdentityId, identitySelector, backendSelector }: {
  draft: MappingDraft
  selected: Mapping | null
  mappingIntent: string | null
  requestedIdentityId: string | null
  identitySelector: ReturnType<typeof useIdentitySelectorPage>
  backendSelector: ReturnType<typeof useBackendSelectorPage>
}) {
  const capabilities = useQuery(controlQueries.capabilities)
  const ownerFromPage = identitySelector.query.data?.items.find(item => item.credential_id === draft.owner)
  const ownerQuery = useQuery({ ...controlQueries.identity(draft.owner), enabled: Boolean(draft.owner && !ownerFromPage) })
  const requestedIdentityQuery = useQuery({ ...controlQueries.identity(requestedIdentityId ?? ''), enabled: Boolean(mappingIntent && requestedIdentityId) })
  const owner = ownerFromPage ?? ownerQuery.data ?? requestedIdentityQuery.data
  const backendFromPage = backendSelector.query.data?.items.find(item => item.id === draft.backend)
  const backendQuery = useQuery({ ...controlQueries.backendOption(draft.backend), enabled: Boolean(draft.backend && !backendFromPage) })
  const defaultBackendId = owner?.default_backend_id ?? selected?.credential_default_backend_id ?? ''
  const defaultBackendFromPage = backendSelector.query.data?.items.find(item => item.id === defaultBackendId)
  const defaultBackendQuery = useQuery({ ...controlQueries.backendOption(defaultBackendId), enabled: Boolean(defaultBackendId && !defaultBackendFromPage && defaultBackendId !== draft.backend) })
  const backendMissing = backendQuery.error instanceof ApiError && backendQuery.error.status === 404
  const defaultBackendMissing = defaultBackendQuery.error instanceof ApiError && defaultBackendQuery.error.status === 404
  const identities = [...(identitySelector.query.data?.items ?? []), ...[ownerQuery.data, requestedIdentityQuery.data].filter((item): item is Schema['IdentityProjection'] => Boolean(item))]
    .filter((item, index, items) => items.findIndex(candidate => candidate.credential_id === item.credential_id) === index)
  const backends = [...(backendSelector.query.data?.items ?? []), ...[backendQuery.data, defaultBackendQuery.data].filter((item): item is Schema['StorageBackendOption'] => Boolean(item))]
    .filter((item, index, items) => items.findIndex(candidate => candidate.id === item.id) === index)
  const contextPending = identitySelector.query.isPending || backendSelector.query.isPending || ownerQuery.isFetching || requestedIdentityQuery.isFetching || backendQuery.isFetching || defaultBackendQuery.isFetching
  const context: RoutingContext | null = capabilities.data && !contextPending && !identitySelector.query.isError && !backendSelector.query.isError && !ownerQuery.isError && !requestedIdentityQuery.isError && (!backendQuery.isError || backendMissing) && (!defaultBackendQuery.isError || defaultBackendMissing) && !capabilities.isError
    ? reviewedRoutingContext({ identities, backends, capabilities: capabilities.data }, selected) : null
  return { capabilities, owner, ownerQuery, requestedIdentityQuery, backendQuery, defaultBackendQuery, backendMissing, defaultBackendMissing, identities, context }
}

export type MappingRouting = ReturnType<typeof useMappingRouting>
