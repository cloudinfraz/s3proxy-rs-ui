// Shared synthetic setup of the exact access key finder tests (009 T004). Real React Query with the app's
// default staleTime (ControlApp: 10 s), real page components, only `invokeOperation` is replaced.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { allIdentities, byKey, credentialDetail, identityPage, orphanDetail, orphanKey } from './identity-find.fixtures'

export type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
export const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
export type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined
const capabilities = { plane: 'control', authz_mode: 'enforce', sts_enabled: true, iam_assume_role_enabled: true, assume_role_ready: true, iam_account_configured: true, backend_routing_enabled: true, usable_registry_auth_modes: ['managed_identity'], legacy_routing_available: true, public_sts_endpoint: null, public_s3_endpoint: null }

export function mount(node: ReactNode, override?: Override) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    const query = input?.parameters?.query ?? {}
    const path = input?.parameters?.path ?? {}
    switch (operationId) {
      case 'listIdentityProjectionPage': return identityPage(query.after_id as string | undefined, query.access_mode as string | undefined)
      case 'getIdentityProjection': { const found = allIdentities.find(identity => identity.credential_id === path.credential_id); if (!found) throw new ApiError(404, 'gone'); return found }
      case 'getCredential': {
        if (path.access_key === orphanKey) return orphanDetail
        const found = byKey(path.access_key)
        if (!found) throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
        return credentialDetail(found)
      }
      case 'listAdminPolicies': return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      case 'listAdminIdentityPolicies': return { credential_id: path.credential_id, credential_revision: 1, impact_token: 'a'.repeat(64), items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      case 'getCapabilities': return capabilities
      case 'listBackendOptions': return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      case 'listVirtualMappings': return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
      default: throw new Error(`unexpected request ${operationId}`)
    }
  })
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } })}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>)
}

export const FINDER = 'Find identity by exact access key'
export const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
export const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
export const findButton = () => within(finder().closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' })
/** Types the key and uses the Find button (it works both in forms and standalone). */
export function find(key: string) {
  fireEvent.change(finder(), { target: { value: key } })
  fireEvent.click(findButton())
}
export const calls = (operationId: string) => api.mock.calls.filter(([id]) => id === operationId)
export const settle = () => new Promise(resolve => setTimeout(resolve, 0))
export function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }
export const NOT_FOUND = (key: string) => `No identity has the access key "${key}". The match is exact.`
export const NO_IDENTITY = 'This access key has no identity that can be shown here.'
export const INVALID = 'Not looked up. Enter the name exactly as shown: 1 to 255 characters, no line breaks, no space at either end.'
