import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { controlKeys } from '../../api/query-keys'
import { useCommittedTerm } from '../find/use-committed-term'
import { useCursorHistory } from '../lifecycle/use-cursor-history'
import { isRoleSearchTerm, roleNameSearchDeclared, roleSearchInvalidText, roleSearchListedText, roleSearchNoMatchText, roleSearchPendingText, roleSearchRestartedText } from './role-search'

const isConflict = (cause: unknown): cause is ApiError => cause instanceof ApiError && cause.status === 409
/** Same single retry as the app default, but never for an answer the server meant (400 invalid term, 409 vanished cursor). */
const retrySearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)

/**
 * The role list with the name search (T019, 009 US6-1), the ONE send point of the role name prefix parameter: it serves the IAM roles page and
 * the Temporary credentials role list. Each page keeps its own cache entries (`list` key for the plain list, `search` key for searches), so the two
 * pages never share or poison each other's cache. The committed term (300 ms idle or Enter, empty = the normal list) is part of the cursor
 * history key and of the query key; React Query aborts the earlier request when the key changes. Terms live in memory only.
 * The search query does not refetch on window focus or reconnect (FR-182: no request the operator did not cause); the plain list keeps the app default.
 */
export function useRoleList({ list, search: searchKey, requireLimits }: { list: string; search: string; requireLimits: boolean }) {
  const committed = useCommittedTerm()
  const term = committed.committed
  const searchable = roleNameSearchDeclared && isRoleSearchTerm(term)
  const termRejected = roleNameSearchDeclared && term !== '' && !searchable
  const searching = searchable ? term : null
  const cursors = useCursorHistory({ resetKey: roleNameSearchDeclared ? term : '' })
  const { cursor } = cursors
  // A restart after a vanished cursor bumps this number, so the first page is a new cache entry and is read again (the cache time is 10 s).
  const [restarts, setRestarts] = useState(0)
  const roles = useQuery({
    queryKey: !roleNameSearchDeclared || term === '' ? [...controlKeys.list('roles'), list, cursor] : [...controlKeys.list('roles'), searchKey, { term, cursor, restarts }],
    enabled: !termRejected,
    ...(searching === null ? {} : { retry: retrySearch, refetchOnWindowFocus: false, refetchOnReconnect: false }),
    queryFn: async ({ signal }) => {
      // An invalid term is never searched and never replaced by the unfiltered list (also not by Refresh or Retry).
      if (termRejected) throw new Error('Search term not sent')
      const result = await invokeOperation('listAdminRoles', { parameters: { query: { limit: 100, after_id: cursor ?? undefined, ...(searching !== null ? { role_name_prefix: searching } : {}) } }, signal })
      if (!result || !Array.isArray(result.items) || result.items.length > 100 || (requireLimits && !result.limits) || !(result.next_after_id === null || typeof result.next_after_id === 'string')) throw new Error('Invalid role page response')
      return result
    },
  })
  // A search page after the first answers 409 when its cursor row vanished (contract): restart once at page 1 and say so. Page 1 has no cursor, so this cannot loop.
  const [handled, setHandled] = useState<Error | null>(null)
  const [restarted, setRestarted] = useState<string | null>(null)
  if (searching !== null && cursor !== null && isConflict(roles.error) && roles.error !== handled) {
    setHandled(roles.error); cursors.reset(); setRestarts(count => count + 1); setRestarted(searching)
  }
  const nextCursor = roles.data?.next_after_id
  const restartNotice = restarted !== null && restarted === searching && cursors.page === 1 ? roleSearchRestartedText : ''
  const searchStatus = termRejected ? roleSearchInvalidText : searching === null ? '' : roles.isError ? '' : roles.isPending ? roleSearchPendingText(searching) : roles.data?.items.length === 0 ? roleSearchNoMatchText(searching) : roleSearchListedText(searching, Boolean(nextCursor))
  return {
    roles, cursors, committed, searching, termRejected, nextCursor,
    status: [restartNotice, searchStatus].filter(Boolean).join(' '),
    /** Refresh and Retry: never for a rejected term. */
    refetch: () => { if (!termRejected) void roles.refetch() },
    forgetRestart: () => setRestarted(null),
  }
}
