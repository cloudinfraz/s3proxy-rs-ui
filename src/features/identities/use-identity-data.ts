import { useQuery } from '@tanstack/react-query'
import { controlQueries } from '../../api/control'
import { useBackendSelectorPage } from '../backends/backend-selector'
import { useCursorHistory } from '../lifecycle/use-cursor-history'

/** Read-only queries of the page. Holds no mutation, secret or dialog state. */
export function useIdentityData(directMappingsOnly: boolean, readinessIdentityId: string | null) {
  const cursors = useCursorHistory({ resetKey: directMappingsOnly ? 'direct' : 'all' })
  const page = useQuery(controlQueries.identityPage(cursors.cursor, directMappingsOnly ? 'direct' : null))
  const identities = { ...page, data: page.data?.items }
  const readinessFromPage = identities.data?.find(identity => identity.credential_id === readinessIdentityId)
  const readiness = useQuery({ ...controlQueries.identity(readinessIdentityId ?? ''), enabled: Boolean(readinessIdentityId && !readinessFromPage) })
  const backendSelector = useBackendSelectorPage()
  const capabilities = useQuery(controlQueries.capabilities)
  return { cursors, page, identities, readiness, readinessFromPage, backendSelector, capabilities }
}

export type IdentityData = ReturnType<typeof useIdentityData>
