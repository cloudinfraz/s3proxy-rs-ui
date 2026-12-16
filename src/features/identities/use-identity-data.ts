import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { controlQueries } from '../../api/control'
import { controlKeys } from '../../api/query-keys'
import { invokeOperation } from '../../api/operations'
import { useBackendSelectorPage } from '../backends/backend-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { identityServerCleanupCount, serverTotalText } from '../policies/cleanup-summary'
import { identityCleanupCapability } from './identity-cleanup-capability'
import { identitySearchFields, identitySearchKey, type IdentitySearch } from './identity-search'
import type { IdentityViewMode } from './identity-view'

/**
 * Read-only queries of the page. Holds no mutation, secret or dialog state.
 * `search` is the committed, valid search term (null = the normal list); `searchInvalid` is a committed term that fails the
 * contract rule: then no list is requested at all (never an unfiltered list that could pass as results).
 */
export function useIdentityData(view: IdentityViewMode, readinessIdentityId: string | null, search: IdentitySearch | null = null, searchInvalid = false) {
  // Each view and each term has its own cursor history: a view or term change starts at the first page (the cursor is not bound to the prefix).
  const searchKey = identitySearchKey(search)
  const cursors = useCursorHistory({ resetKey: search ? `${view}\u0000${searchKey}` : view })
  const unmappedOnly = view === 'unmapped'
  const prefix = search ? { param: identitySearchFields[search.field].param, term: search.term } : null
  const accessMode = view === 'direct' ? 'direct' : null
  const mappingState = unmappedOnly ? 'unmapped_virtual' : null
  const client = useQueryClient()
  const observed = useQuery({ ...controlQueries.identityPage(cursors.cursor, accessMode, mappingState, prefix), enabled: !searchInvalid })
  // An invalid term observes the ordinary list's cache entry only because the hook must be called: its data is masked and its
  // refresh is a no-op, so no ordinary row can be listed, selected from, or re-read while the term is invalid.
  const page = searchInvalid ? { ...observed, data: undefined, error: null, isError: false, isPending: false, isFetching: false, refetch: () => Promise.resolve(observed) } : observed
  // The cursor row of a prefix page vanished (409, contract): start again at page 1 once and say so. Page 1 has no cursor, so it cannot loop.
  const [restartedFor, setRestartedFor] = useState<string | null>(null)
  const [restarts, setRestarts] = useState(0)
  const vanished = prefix !== null && cursors.cursor !== null && page.error instanceof ApiError && page.error.status === 409
  // Adjusting state during render (as the cursor history itself does): the next render has no cursor, so this runs once.
  if (vanished) { cursors.reset(); setRestartedFor(`${view}\u0000${searchKey}`); setRestarts(count => count + 1) }
  // The production cache keeps the old first page fresh: read it again under this exact key, once per restart.
  useEffect(() => {
    if (restarts > 0) void client.refetchQueries({ queryKey: controlKeys.identityPage(null, accessMode, mappingState, prefix), exact: true, type: 'active' }, { cancelRefetch: false })
  }, [restarts]) // eslint-disable-line react-hooks/exhaustive-deps
  const restarted = restartedFor === `${view}\u0000${searchKey}` && cursors.page === 1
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
  return { cursors, page, restarted, clearRestart: () => setRestartedFor(null), searchKey, identities, readiness, readinessFromPage, backendSelector, capabilities, unmappedOnly, serverCount, total }
}

export type IdentityData = ReturnType<typeof useIdentityData>
