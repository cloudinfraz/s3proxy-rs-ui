// Synthetic fixtures for the identity cleanup page tests: an in-memory backend behind `invokeOperation`
// and rendered-page helpers. Imported by tests that mock '../../api/operations' themselves. Never real data.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useNavigate } from 'react-router'
import { ApiError } from '../../api/client'
import { markStaleCsrf, STALE_CSRF_MESSAGE } from '../../api/stale-csrf'
import type { Schema } from '../../api/control'
import IdentitiesPage from './IdentitiesPage'

export type Identity = Schema['IdentityProjection']
export type Review = Schema['AdminIdentityDeletionReview']
export type Call = { operation: string; path?: Record<string, string>; query?: Record<string, unknown> }

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const identityRow = (n: number, overrides: Partial<Identity> = {}): Identity => ({
  credential_id: id(n), s3_access_key: `KEY${String(n).padStart(3, '0')}`, azure_account: 'syntheticaccount',
  access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
  enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...overrides,
})
export const active = (n: number) => identityRow(n, { virtual_bucket_count: 3, policy_attachment_count: 1 })

export const reviewOf = (identity: Identity, overrides: Partial<Review> = {}): Review => ({
  credential_id: identity.credential_id!, virtual_bucket_count: identity.virtual_bucket_count, policy_attachment_count: identity.policy_attachment_count,
  scoped_bucket_policy_count: 0, blocking_role_count: 0, active_sts_session_count: 0, truncated: false, count_limit: 10000, deletable: true,
  evaluated_at: '2026-12-14T10:00:00Z', impact_token: 'f'.repeat(64), ...overrides,
})

/** Synthetic backend: pages keyed by `after_id`, a detail store, scripted delete outcomes, a call log. */
export class FakeBackend {
  calls: Call[] = []
  pages = new Map<string | null, { items: Identity[]; next: string | null }>()
  detail = new Map<string, Identity>()
  deleteOutcome = new Map<string, 'ok' | '404' | '500' | 'transport' | 'csrf'>()
  readFailure = new Map<string, 'transport' | '500'>()
  gate: Promise<void> | null = null
  /** Holds identity reads (the recheck before each delete). */
  readGate: Promise<void> | null = null
  /** Holds list responses (simulates a slow refresh) and/or makes them fail with 503. */
  listGate: Promise<void> | null = null
  listFails = false
  /** "Unmapped virtual only" (US6): the pages the server returns when `mapping_state=unmapped_virtual` is sent, keyed by `after_id`. */
  unmappedPages = new Map<string | null, { items: Identity[]; next: string | null }>()
  /** Makes the filtered list fail with this HTTP status (a rejection of the filter, 403, 503). */
  unmappedListStatus: number | null = null
  /** Answer of getAdminIdentityCleanupSummary; a thrown error is the failure. */
  summary: () => unknown = () => ({ unmapped_virtual_count: 0, truncated: false, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z' })
  /**
   * Prefix search (009 US5): answers a list request that carries `s3_access_key_prefix` or `azure_account_prefix`. It may return
   * a promise (a slow or out-of-order answer) or throw an ApiError (400, 409, 503). Without it such a request is unexpected.
   */
  search: ((query: Record<string, unknown>, signal?: AbortSignal) => { items: Identity[]; next: string | null } | Promise<{ items: Identity[]; next: string | null }>) | null = null
  /** Abort signals of the search list requests, in order. */
  searchSignals: (AbortSignal | undefined)[] = []
  inFlight = 0
  maxInFlight = 0
  /** Reviewed delete (US5): per-identity review overrides, revisions that make an earlier token stale, and the bodies sent. */
  reviewOverrides = new Map<string, Partial<Review>>()
  revisions = new Map<string, number>()
  reviewedBodies: unknown[] = []

  /** The token the backend currently accepts for an identity: lowercase hex, 64 chars, changes with each revision. */
  tokenOf(credentialId: string) { return credentialId.replaceAll('-', '') + String(this.revisions.get(credentialId) ?? 0).padStart(32, '0') }

  /** An identity changed after its review: any token issued before is now stale. */
  changeAfterReview(credentialId: string) { this.revisions.set(credentialId, (this.revisions.get(credentialId) ?? 0) + 1) }

  reviewCalls() { return this.calls.filter(call => call.operation === 'getAdminIdentityDeletionReview').map(call => call.path?.credential_id) }

  reviewedDeletes() { return this.reviewedLog }

  legacyDeletes() { return this.calls.filter(call => call.operation === 'deleteCredential').map(call => call.path?.access_key) }

  private reviewedLog: string[] = []

  /** Pages of the filtered view; details are registered like `page` does. */
  unmapped(after: string | null, items: Identity[], next: string | null) {
    this.unmappedPages.set(after, { items, next })
    for (const item of items) this.detail.set(item.credential_id!, item)
  }

  /** Requests of one operation, in order. */
  of(operation: string) { return this.calls.filter(call => call.operation === operation) }

  page(after: string | null, items: Identity[], next: string | null) {
    this.pages.set(after, { items, next })
    for (const item of items) this.detail.set(item.credential_id!, item)
  }

  /** Review reads and reviewed deletes in the order they were sent. */
  sequence(from = 0) { return this.calls.slice(from).filter(call => ['getAdminIdentityDeletionReview', 'deleteReviewedAdminIdentity'].includes(call.operation)).map(call => call.operation === 'deleteReviewedAdminIdentity' ? `DELETE ${call.path?.credential_id}` : `GET ${call.path?.credential_id}`) }

  /** Access keys of every reviewed delete sent, in order (cleanup no longer uses deleteCredential). */
  deletes() { return this.reviewedLog }

  readonly handler = async (operation: string, input?: { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; signal?: AbortSignal }) => {
    this.calls.push({ operation, path: input?.parameters?.path, query: input?.parameters?.query })
    if (operation === 'listIdentityProjectionPage' && (input?.parameters?.query?.s3_access_key_prefix !== undefined || input?.parameters?.query?.azure_account_prefix !== undefined)) {
      if (!this.search) throw new Error('unexpected search request')
      this.searchSignals.push(input?.signal)
      const found = await this.search(input?.parameters?.query ?? {}, input?.signal)
      for (const item of found.items) this.detail.set(item.credential_id!, item)
      return { items: found.items, next_after_id: found.next, default_page_size: 100, max_page_size: 200 }
    }
    if (operation === 'listIdentityProjectionPage') {
      if (this.listGate) await this.listGate
      if (this.listFails) throw new ApiError(503, 'unavailable')
      const query = input?.parameters?.query ?? {}
      if (query.mapping_state === 'unmapped_virtual') {
        if (this.unmappedListStatus) throw new ApiError(this.unmappedListStatus, 'unmapped filter refused')
        const filtered = this.unmappedPages.get((query.after_id as string | undefined) ?? null) ?? { items: [], next: null }
        return { items: filtered.items, next_after_id: filtered.next, default_page_size: 100, max_page_size: 200 }
      }
      const page = this.pages.get((query.after_id as string | undefined) ?? null) ?? { items: [], next: null }
      const direct = query.access_mode === 'direct'
      return { items: direct ? page.items.filter(item => item.access_mode === 'direct') : page.items, next_after_id: page.next, default_page_size: 100, max_page_size: 200 }
    }
    if (operation === 'getAdminIdentityCleanupSummary') return this.summary()
    if (operation === 'getIdentityProjection') {
      if (this.readGate) await this.readGate
      const requested = input?.parameters?.path?.credential_id ?? ''
      const failure = this.readFailure.get(requested)
      if (failure === '500') throw new ApiError(500, 'read boom')
      if (failure === 'transport') throw new ApiError(0, 'network', null, 'transport')
      const found = this.detail.get(requested)
      if (!found) throw new ApiError(404, 'not found')
      return found
    }
    if (operation === 'getAdminIdentityDeletionReview') {
      if (this.readGate) await this.readGate
      const requested = input?.parameters?.path?.credential_id ?? ''
      const failure = this.readFailure.get(requested)
      if (failure === '500') throw new ApiError(500, 'read boom')
      if (failure === 'transport') throw new ApiError(0, 'network', null, 'transport')
      const found = this.detail.get(requested)
      if (!found) throw new ApiError(404, 'not found')
      return reviewOf(found, { impact_token: this.tokenOf(requested), ...this.reviewOverrides.get(requested) })
    }
    if (operation === 'deleteReviewedAdminIdentity') {
      const requested = input?.parameters?.path?.credential_id ?? ''
      const body = (input as { body?: { expected_impact_token?: string } } | undefined)?.body
      this.reviewedBodies.push(body)
      this.reviewedLog.push(this.detail.get(requested)?.s3_access_key ?? requested)
      this.inFlight += 1
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
      try {
        if (this.gate) await this.gate
        if (!/^[0-9a-f]{64}$/.test(body?.expected_impact_token ?? '')) throw new ApiError(400, 'bad token')
        const found = this.detail.get(requested)
        if (!found) throw new ApiError(404, 'not found')
        if (body?.expected_impact_token !== this.tokenOf(requested) || this.reviewOverrides.get(requested)?.deletable === false) throw new ApiError(409, 'stale')
        const outcome = this.deleteOutcome.get(found.s3_access_key) ?? 'ok'
        if (outcome === '404') throw new ApiError(404, 'gone')
        if (outcome === '500') throw new ApiError(500, 'boom')
        if (outcome === 'csrf') throw markStaleCsrf(new ApiError(403, STALE_CSRF_MESSAGE, 'AccessDenied'))
        if (outcome === 'transport') throw new ApiError(0, 'network', null, 'transport')
        for (const [, page] of [...this.pages, ...this.unmappedPages]) page.items = page.items.filter(item => item.credential_id !== requested)
        this.detail.delete(requested)
        return undefined
      } finally { this.inFlight -= 1 }
    }
    if (operation === 'listBackendOptions') return { items: [], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operation === 'getCapabilities') return {}
    if (operation === 'deleteCredential') {
      const key = input?.parameters?.path?.access_key ?? ''
      this.inFlight += 1
      this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
      try {
        if (this.gate) await this.gate
        const outcome = this.deleteOutcome.get(key) ?? 'ok'
        if (outcome === '404') throw new ApiError(404, 'gone')
        if (outcome === '500') throw new ApiError(500, 'boom')
        if (outcome === 'transport') throw new ApiError(0, 'network', null, 'transport')
        for (const [, page] of this.pages) page.items = page.items.filter(item => item.s3_access_key !== key)
        for (const [credential, found] of this.detail) if (found.s3_access_key === key) this.detail.delete(credential)
        return undefined
      } finally { this.inFlight -= 1 }
    }
    throw new Error(`unexpected operation ${operation}`)
  }
}

/** Shared instance; call `resetBackend()` in beforeEach. */
export let backend = new FakeBackend()
export function resetBackend() { backend = new FakeBackend() }

export function NavigationProbe() {
  const navigate = useNavigate()
  return <nav>
    <button onClick={() => navigate('/?finding=identity_no_enabled_mapping&credential_id=' + id(900))}>probe: readiness link</button>
    <button onClick={() => navigate('/')}>probe: clear link</button>
  </nav>
}

/** `staleTime` 10_000 reproduces the production cache of ControlApp.tsx. */
export function renderPage(url = '/', staleTime = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[url]}><NavigationProbe /><IdentitiesPage /></MemoryRouter></QueryClientProvider>)
}

export const checkbox = (key: string) => screen.getByRole('checkbox', { name: `Select ${key} for cleanup` }) as HTMLInputElement
export const queryCheckbox = (key: string) => screen.queryByRole('checkbox', { name: `Select ${key} for cleanup` })
export const checkedKeys = () => screen.queryAllByRole('checkbox').filter(box => (box as HTMLInputElement).checked).map(box => box.getAttribute('aria-label')!.replace(/^Select (.*) for cleanup$/, '$1'))
export const deleteSelected = (count: number) => screen.getByRole('button', { name: `Delete selected (${count})`, hidden: true }) as HTMLButtonElement
export const selectListed = () => fireEvent.click(screen.getByRole('button', { name: 'Select listed candidates on this page' }))
export const dialog = () => screen.queryByRole('alertdialog', { name: 'Delete obsolete identities' })
export const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })

export async function loaded(firstKey = 'KEY001') {
  // A selected identity is also listed in the Selected list (009 T011), so its key can appear twice.
  await screen.findAllByText(firstKey)
}

/** Clicks the confirm button once every deletion review has settled (it is disabled until then). */
export async function clickConfirm(open: HTMLElement, name: string) {
  await waitFor(() => expect((within(open).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(within(open).getByRole('button', { name }))
}

export async function confirmRun(count: number) {
  fireEvent.click(deleteSelected(count))
  const open = await screen.findByRole('alertdialog', { name: 'Delete obsolete identities' })
  // The confirm button stays disabled until every deletion review has settled.
  await waitFor(() => expect((within(open).getByRole('button', { name: `Delete ${count} identities` }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(within(open).getByRole('button', { name: `Delete ${count} identities` }))
}

/** Page one: 25 candidates (KEY001..KEY025) among 100 rows, next page cursor set. */
export function seedTwentyFiveCandidates() {
  const rows = Array.from({ length: 100 }, (_, index) => index < 25 ? identityRow(index + 1) : active(index + 1))
  backend.page(null, rows, id(100))
  backend.page(id(100), [identityRow(101), active(102)], null)
}

