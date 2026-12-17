// @vitest-environment jsdom
// T014 (#241, 009 US5-4/6/7): typeahead in the identity-attach policy picker. Rendered page, real React Query,
// request log of every invokeOperation call. Synthetic data only.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { act, configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import IdentityPolicies from './IdentityPolicies'
import { policyDetail, policyPage, policyResponse, summary, wanted, wantedName } from './policy-find.fixtures'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title }: { title: string }) => <section role="alertdialog" aria-label={title} />,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

const identityA = { credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'IDENTITY_A', azure_account: 'syntheticaccount', access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 1 }
const attachedOnPage1 = summary(2)
const asAttachment = (policy: typeof wanted) => ({ policy_id: policy.id, policy_name: policy.name, policy_revision: policy.revision, attached_at: '2026-01-01T00:00:00Z' })
const LABEL = 'Search policies by name'
const MORE = (term: string) => `More than 50 policies start with "${term}". Type more characters.`
const pickerCalls = () => api.mock.calls.filter(([id, input]) => id === 'listAdminPolicies' && input?.parameters?.query?.name_prefix !== undefined)

function setup({ override }: { override?: Override } = {}) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    const query = input?.parameters?.query ?? {}
    if (operationId === 'listIdentityProjectionPage') return { items: [identityA], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listAdminPolicies') {
      const prefix = query.name_prefix as string | undefined
      if (prefix === undefined) return policyPage(query.after_id as string | undefined)
      const matches = [...policyPage(undefined).items, wanted].filter(item => item.name.toLowerCase().startsWith(prefix.toLowerCase()))
      return { items: matches.slice(0, query.limit as number), next_after_id: null, default_page_size: 100, max_page_size: 200 }
    }
    if (operationId === 'listAdminIdentityPolicies') return { credential_id: identityA.credential_id, credential_revision: 9, impact_token: 'a'.repeat(64), items: [asAttachment(attachedOnPage1)], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'getPolicy') return input?.parameters?.path?.name === summary(5).name ? policyResponse(summary(5)) : policyResponse()
    if (operationId === 'getAdminPolicy') return policyDetail(input?.parameters?.path?.policy_id === summary(5).id ? summary(5) : undefined)
    if (operationId === 'attachReviewedAdminIdentityPolicy') return { changed: true, detail: { credential_id: identityA.credential_id, credential_revision: 10, attachments: [], impact_token: 'b'.repeat(64) } }
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: 'always' } } })
  return render(<QueryClientProvider client={client}><MemoryRouter><IdentityPolicies /></MemoryRouter></QueryClientProvider>)
}
const box = () => screen.getByRole('combobox', { name: LABEL }) as HTMLInputElement
const liveText = () => box().closest('.search-combobox')!.querySelector('[aria-live]')!.textContent
const policySelect = () => screen.getByLabelText('Managed policy') as HTMLSelectElement
async function chooseIdentity() {
  await screen.findByRole('option', { name: 'IDENTITY_A' })
  fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identityA.credential_id } })
  await screen.findByRole('option', { name: 'policy-0001' })
  await screen.findByRole('combobox', { name: LABEL })
}
const type = (value: string) => { box().focus(); fireEvent.change(box(), { target: { value } }) }

afterEach(() => { cleanup(); vi.resetAllMocks(); focusManager.setFocused(undefined) })

describe('IdentityPolicies attach picker: typeahead', () => {
  it('US5-6: an empty field sends no search request', async () => {
    setup()
    await chooseIdentity()
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(pickerCalls()).toEqual([])
    type('policy-00'); type('')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(pickerCalls()).toEqual([])
  })

  it('US5-4: sends one request with the prefix after 300 ms, offers matches in a combobox, and keeps a chosen match that is off the option page', async () => {
    setup()
    await chooseIdentity()
    type('smoke-1215')
    expect(pickerCalls()).toEqual([])
    await waitFor(() => expect(pickerCalls()).toHaveLength(1))
    expect(pickerCalls()[0][1]?.parameters?.query).toEqual({ limit: 50, name_prefix: 'smoke-1215' })
    await screen.findByRole('listbox')
    await waitFor(() => expect(liveText()).toBe('1 policy matches.'))
    expect(box().getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    expect(box().getAttribute('aria-activedescendant')).toBe(within(screen.getByRole('listbox')).getByRole('option', { name: wantedName }).id)
    fireEvent.keyDown(box(), { key: 'Enter' })
    // The choice is retained like a found one, the popup closes and focus stays in the field (APG).
    expect(policySelect().value).toBe(wanted.id)
    expect(within(policySelect()).getByRole('option', { name: `${wantedName} (chosen)` })).toBeTruthy()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(box())
    expect(box().value).toBe('')
    expect(liveText()).toBe(`Policy "${wantedName}" selected. Review the change.`)
    // The option page did not move and nothing else was requested for the choice.
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
    expect(pickerCalls()).toHaveLength(1)
    // MNC-F7: the attach review runs unchanged with the chosen id and revision.
    fireEvent.click(screen.getByRole('button', { name: /Review attachment/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body).toEqual({ expected_impact_token: 'a'.repeat(64), expected_credential_revision: 9, policy: { policy_id: wanted.id, expected_policy_revision: wanted.revision } })
  })

  it('Escape closes the popup first and clears the field second; the field keeps focus', async () => {
    setup()
    await chooseIdentity()
    type('policy-000')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(box().value).toBe('policy-000')
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(box().value).toBe('')
    expect(document.activeElement).toBe(box())
  })

  it('does not offer a policy that is already attached', async () => {
    setup()
    await chooseIdentity()
    type(attachedOnPage1.name.slice(0, -1))
    const list = await screen.findByRole('listbox')
    expect(within(list).getByRole('option', { name: 'policy-0001' })).toBeTruthy()
    expect(within(list).queryByRole('option', { name: attachedOnPage1.name })).toBeNull()
  })

  it('US5-4: says when more matches exist and never pages beyond the limit', async () => {
    setup({ override: (operationId, input) => operationId === 'listAdminPolicies' && input?.parameters?.query?.name_prefix !== undefined
      ? Promise.resolve({ items: [summary(1), summary(3)], next_after_id: '00000000-0000-4000-8000-000000000050', default_page_size: 100, max_page_size: 200 }) : undefined })
    await chooseIdentity()
    type('policy')
    await screen.findByText(MORE('policy'))
    expect(liveText()).toContain(MORE('policy'))
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(pickerCalls()).toHaveLength(1)
  })

  it('US5-7: a 400 shows the error for the search, offers no options, never falls back to the page as results, and clears', async () => {
    setup({ override: (operationId, input) => operationId === 'listAdminPolicies' && input?.parameters?.query?.name_prefix !== undefined ? Promise.reject(new ApiError(400, 'The request is invalid. Review the entered values and try again.')) : undefined })
    await chooseIdentity()
    type('policy')
    await waitFor(() => expect(liveText()).toContain('The request is invalid. Review the entered values and try again.'))
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(liveText()).toBe('')
    expect(box().value).toBe('')
  })

  it('sends nothing for a term outside the declared alphabet and says why', async () => {
    setup()
    await chooseIdentity()
    type('bad term')
    await waitFor(() => expect(liveText()).toContain('Not searched.'))
    expect(pickerCalls()).toEqual([])
  })

  it('FR-182: no background request on window focus or reconnect while a search is shown', async () => {
    setup()
    await chooseIdentity()
    type('policy-000')
    await screen.findByRole('listbox')
    const before = api.mock.calls.length
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    window.dispatchEvent(new Event('online'))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(api.mock.calls.slice(before).filter(([id, input]) => id === 'listAdminPolicies' && input?.parameters?.query?.name_prefix !== undefined)).toEqual([])
  })

  it('P3: after a successful attach no "found and selected" text is left behind', async () => {
    setup()
    await chooseIdentity()
    const finder = screen.getByLabelText('Find policy by exact name')
    fireEvent.change(finder, { target: { value: wantedName } })
    fireEvent.submit(finder.closest('form')!)
    await screen.findByText(`Policy "${wantedName}" found and selected. Review the attachment.`)
    fireEvent.click(screen.getByRole('button', { name: /Review attachment/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText(/found and selected/)).toBeNull()
  })

  async function chooseTypedWanted() {
    type('smoke-1215')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(liveText()).toBe(`Policy "${wantedName}" selected. Review the change.`)
  }

  it('round 1: the selected hint follows the parent selection (dropdown reselect, clear, exact find)', async () => {
    setup()
    await chooseIdentity()
    await chooseTypedWanted()
    fireEvent.change(policySelect(), { target: { value: summary(6).id } })
    expect(liveText()).toBe('')
    fireEvent.change(policySelect(), { target: { value: wanted.id } })
    expect(liveText()).toBe(`Policy "${wantedName}" selected. Review the change.`)
    fireEvent.change(policySelect(), { target: { value: '' } })
    expect(liveText()).toBe('')
    fireEvent.change(policySelect(), { target: { value: wanted.id } })
    const finder = screen.getByLabelText('Find policy by exact name')
    fireEvent.change(finder, { target: { value: summary(5).name } })
    fireEvent.submit(finder.closest('form')!)
    await screen.findByText(`Policy "${summary(5).name}" found and selected. Review the attachment.`)
    expect(policySelect().value).toBe(summary(5).id)
    expect(liveText()).toBe('')
  })

  it('round 1: a typeahead or dropdown choice drops the stale exact-finder status', async () => {
    setup()
    await chooseIdentity()
    const finder = screen.getByLabelText('Find policy by exact name')
    fireEvent.change(finder, { target: { value: summary(5).name } })
    fireEvent.submit(finder.closest('form')!)
    await screen.findByText(`Policy "${summary(5).name}" found and selected. Review the attachment.`)
    await chooseTypedWanted()
    expect(screen.queryByText(/found and selected/)).toBeNull()
    expect(policySelect().value).toBe(wanted.id)
  })
})
