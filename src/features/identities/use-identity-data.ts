import { useQuery } from '@tanstack/react-query'
import { controlQueries } from '../../api/control'
import { controlKeys } from '../../api/query-keys'
import { invokeOperation } from '../../api/operations'
import { useBackendSelectorPage } from '../backends/backend-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { identityServerCleanupCount, serverTotalText } from '../policies/cleanup-summary'
import { identityCleanupCapability } from './identity-cleanup-capability'
import type { IdentityViewMode } from './identity-view'

/** Read-only queries of the page. Holds no mutation, secret or dialog state. */
export function useIdentityData(view: IdentityViewMode, readinessIdentityId: string | null) {
  // Each view has its own cursor history: a view change starts at that view's first page.
  const cursors = useCursorHistory({ resetKey: view })
  const unmappedOnly = view === 'unmapped'
  const page = useQuery(controlQueries.identityPage(cursors.cursor, view === 'direct' ? 'direct' : null, unmappedOnly ? 'unmapped_virtual' : null))
  const identities = { ...page, data: page.data?.items }
  const readinessFromPage = identities.data?.find(identity => identity.credential_id === readinessIdentityId)
  const readiness = useQuery({ ...controlQueries.identity(readinessIdentityId ?? ''), enabled: Boolean(readinessIdentityId && !readinessFromPage) })
  const backendSelector = useBackendSelectorPage()
  const capabilities = useQuery(controlQueries.capabilities)
  // Server total, read only in the unmapped view. Any failure leaves the page-scoped summary alone (FR-061, FR-065).
  // It is never the readiness count (`identity_no_enabled_mapping`): that is a different predicate.
  const serverCount = useQuery({ queryKey: controlKeys.identityCleanupSummary, enabled: unmappedOnly && identityCleanupCapability.serverCount, queryFn: async ({ signal }) => identityServerCleanupCount(await invokeOperation('getAdminIdentityCleanupSummary', { signal })) })
  // Decided from the current query state: after a later failed or invalid read the cached total is stale, so it is not shown.
  const total = unmappedOnly && serverCount.isSuccess ? serverTotalText(serverCount.data, 'unmapped virtual identities') : null
  return { cursors, page, identities, readiness, readinessFromPage, backendSelector, capabilities, unmappedOnly, serverCount, total }
}

export type IdentityData = ReturnType<typeof useIdentityData>
