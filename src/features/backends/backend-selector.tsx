import { useState } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { backendOptionPageSize, controlQueries } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { controlKeys } from '../../api/query-keys'
import { PickerPager, PickerPagingText, serverOrder } from '../find/picker-paging'
import { useCommittedTerm } from '../find/use-committed-term'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { backendSearchDeclared, backendSearchOrderText, backendSearchRestartedText, isBackendSearchConflict, isBackendSearchTerm, retryBackendSearch } from './backend-search'

const searchKey = controlKeys.backendOptionSearch

/**
 * One page of backend options. With a committed search term (T022, 009 US6-1) the page is the term's own query: the term is part of the
 * cursor-history reset key and of the query key, so a new term starts at page 1 and React Query aborts the earlier request; the term lives in
 * memory only. Without a term the request is exactly the unsearched page. A vanished cursor (409, only with a prefix) restarts at page 1.
 */
export function useBackendSelectorPage(enabled = true) {
  const search = useCommittedTerm()
  const term = search.committed
  const rejected = backendSearchDeclared && term !== '' && !isBackendSearchTerm(term)
  const searching = backendSearchDeclared && term !== '' && !rejected ? term : null
  const history = useCursorHistory({ resetKey: backendSearchDeclared ? term : '' })
  const client = useQueryClient()
  const cursor = history.cursor
  const plain = controlQueries.backendOptionPage(cursor)
  const searchOptions = queryOptions({
    queryKey: searchKey(term, cursor),
    // A rejected term (400) or a vanished cursor (409) answers the same again, and a committed search is never re-sent by a focus or a reconnect (009 FR-182).
    retry: retryBackendSearch, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      let response
      try {
        response = await invokeOperation('listBackendOptions', { parameters: { query: { limit: backendOptionPageSize, after_id: cursor ?? undefined, name_prefix: term } }, signal })
      } catch (cause) {
        // The vanished cursor means the first page may be stale too: the restart must read it again, not reuse the cache.
        if (cursor !== null && isBackendSearchConflict(cause)) client.removeQueries({ queryKey: searchKey(term, null), exact: true })
        throw cause
      }
      if (!Array.isArray(response.items) || response.items.length > backendOptionPageSize || !(response.next_after_id === null || typeof response.next_after_id === 'string')) throw new Error('Invalid backend option page response')
      return response
    },
  })
  // Two observers, one enabled: the unsearched page keeps its own cache entry while a term is committed.
  const unsearched = term === '' || !backendSearchDeclared
  const plainQuery = useQuery({ ...plain, enabled: enabled && unsearched })
  const searchQuery = useQuery({ ...searchOptions, enabled: enabled && !unsearched && !rejected })
  const query = unsearched ? plainQuery : searchQuery
  // A search page after the first answers 409 when its cursor row vanished (contract): restart once at page 1 and say so. Page 1 carries no cursor, so this cannot loop.
  const [handled, setHandled] = useState<Error | null>(null)
  const [restarted, setRestarted] = useState<string | null>(null)
  if (searching !== null && cursor !== null && isBackendSearchConflict(query.error) && query.error !== handled) {
    setHandled(query.error)
    history.reset()
    setRestarted(searching)
  }
  return {
    query,
    page: history.page,
    previous: history.previous,
    next: () => { history.advance(query.data?.next_after_id) },
    canPrevious: history.canPrevious,
    canNext: history.canAdvance(query.data?.next_after_id),
    search,
    /** The valid committed term the page is searched with, or null. */
    searching,
    /** A committed term outside the declared alphabet: nothing is sent and no list is shown. */
    rejected,
    restartNotice: restarted !== null && restarted === searching && history.page === 1 ? backendSearchRestartedText : '',
  }
}

/** Range, order (not declared by the contract) and pager of a backend picker. */
export function BackendSelectorPagination({ selector, pending, disabled = false }: { selector: ReturnType<typeof useBackendSelectorPage>; pending: boolean; /** The picker it belongs to is disabled: no range or "more" hint. */ disabled?: boolean }) {
  const { query } = selector
  return <>
    <PickerPagingText plural="Backends" order={selector.searching !== null ? backendSearchOrderText : serverOrder} page={selector.page} pageSize={backendOptionPageSize} shown={query.data?.items.length ?? 0} hasNext={Boolean(query.data?.next_after_id)} loading={query.isFetching || !query.data || query.isError} disabled={disabled} />
    <PickerPager noun="backend" page={selector.page} previous={selector.previous} next={selector.next} canPrevious={selector.canPrevious} canNext={selector.canNext} pending={pending} />
  </>
}
