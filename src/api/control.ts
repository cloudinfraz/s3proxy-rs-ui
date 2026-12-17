import { queryOptions } from '@tanstack/react-query'
import type { components } from './schema'
import { controlKeys } from './query-keys'
import { auditLimit } from './parameters'
import { invokeOperation } from './operations'
import { ApiError } from './client'

export type Schema = components['schemas']

export function envelopeRows<Row>(response: { count: number; items: Row[] }): Row[] {
  if (!response || !Array.isArray(response.items) || !Number.isInteger(response.count) || response.count !== response.items.length) {
    throw new Error('Invalid resource collection response')
  }
  return response.items
}

export function arrayRows<Row>(response: Row[]): Row[] {
  if (!Array.isArray(response)) throw new Error('Invalid resource collection response')
  return response
}

export const identityPageSize = 100
export type IdentityPrefix = { param: 's3_access_key_prefix' | 'azure_account_prefix'; term: string }
export const backendOptionPageSize = 100
const readinessPageSize = 20

export const controlQueries = {
  /**
   * `mappingState` is the "Unmapped virtual only" cleanup filter (US6); `prefix` is the search by access key or Azure account (009 US5,
   * one declared parameter, never both). Each is sent only when set, so every other caller's request is unchanged.
   */
  identityPage: (afterId: string | null, accessMode: 'direct' | 'virtual' | null, mappingState: 'unmapped_virtual' | null = null, prefix: IdentityPrefix | null = null) => queryOptions({
    queryKey: controlKeys.identityPage(afterId, accessMode, mappingState, prefix),
    // A rejected term (400) or a vanished cursor (409) answers the same again: no automatic second request for a search, and no background one on focus or reconnect (009 FR-182).
    ...(prefix && { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: (failures: number, error: Error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failures < 1 }),
    queryFn: async ({ signal }) => {
      const query = { limit: identityPageSize, after_id: afterId ?? undefined, access_mode: accessMode ?? undefined }
      const response = await invokeOperation('listIdentityProjectionPage', { parameters: { query: { ...query, ...(mappingState && { mapping_state: mappingState }), ...(prefix && { [prefix.param]: prefix.term }) } }, signal })
      if (!Array.isArray(response.items) || response.items.length > identityPageSize || !(response.next_after_id === null || typeof response.next_after_id === 'string')) throw new Error('Invalid identity page response')
      return response
    },
  }),
  identity: (credentialId: string) => queryOptions({ queryKey: controlKeys.detail('identities', credentialId), queryFn: ({ signal }) => invokeOperation('getIdentityProjection', { parameters: { path: { credential_id: credentialId } }, signal }) }),
  backendOptionPage: (afterId: string | null) => queryOptions({
    queryKey: controlKeys.backendOptionPage(afterId),
    queryFn: async ({ signal }) => {
      const response = await invokeOperation('listBackendOptions', { parameters: { query: { limit: backendOptionPageSize, after_id: afterId ?? undefined } }, signal })
      if (!Array.isArray(response.items) || response.items.length > backendOptionPageSize || !(response.next_after_id === null || typeof response.next_after_id === 'string')) throw new Error('Invalid backend option page response')
      return response
    },
  }),
  backendOption: (backendId: string) => queryOptions({ queryKey: controlKeys.backendOption(backendId), queryFn: ({ signal }) => invokeOperation('getBackendOption', { parameters: { path: { backend_id: backendId } }, signal }) }),
  overview: queryOptions({ queryKey: controlKeys.overview, queryFn: ({ signal }) => invokeOperation('getAdminOverview', { signal }) }),
  readiness: (afterKey: string | null) => queryOptions({
    queryKey: controlKeys.readinessPage(afterKey),
    queryFn: ({ signal }) => invokeOperation('getAdminReadiness', { parameters: { query: { limit: readinessPageSize, after_key: afterKey ?? undefined } }, signal }),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  }),
  policies: queryOptions({ queryKey: controlKeys.list('policies'), queryFn: async ({ signal }) => envelopeRows(await invokeOperation('listPolicies', { signal })) }),
  buckets: queryOptions({ queryKey: controlKeys.list('buckets'), queryFn: async ({ signal }) => arrayRows(await invokeOperation('listVirtualBuckets', { signal })) }),
  backends: queryOptions({ queryKey: controlKeys.list('backends'), queryFn: async ({ signal }) => envelopeRows(await invokeOperation('listBackendProjections', { signal })) }),
  keys: queryOptions({ queryKey: controlKeys.list('keys'), queryFn: async ({ signal }) => arrayRows(await invokeOperation('listAdminKeys', { signal })) }),
  roles: queryOptions({ queryKey: controlKeys.list('roles'), queryFn: async ({ signal }) => {
    const response = await invokeOperation('listAdminRoles', { parameters: { query: { limit: 100 } }, signal })
    if (!response || !Array.isArray(response.items) || response.items.length > 100 || !(response.next_after_id === null || typeof response.next_after_id === 'string')) throw new Error('Invalid role page response')
    return response
  } }),
  capabilities: queryOptions({ queryKey: controlKeys.capabilities, queryFn: ({ signal }) => invokeOperation('getCapabilities', { signal }) }),
  health: queryOptions({ queryKey: controlKeys.health, queryFn: ({ signal }) => invokeOperation('adminHealth', { signal }) }),
  audit: (limit: number) => queryOptions({ queryKey: controlKeys.audit(auditLimit(limit)), queryFn: async ({ signal }) => arrayRows(await invokeOperation('listAuditEvents', { parameters: { query: { limit: auditLimit(limit) } }, signal })) }),
}