// @vitest-environment jsdom
// T016 (#243, 009 US5-5, FR-121): the identity typeahead in every identity picker consumer: requests, retention across ordinary
// pages, both entries in sync. Rendered pages, real React Query, request log. Synthetic data only.
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/control'
import IdentityPolicies from '../policies/IdentityPolicies'
import PolicyDiagnostics from '../policies/PolicyDiagnostics'
import RoleDialog from '../roles/RoleDialog'

const operationMocks = vi.hoisted(() => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: operationMocks.invokeOperation }))

type Input = { parameters?: { path?: Record<string, string>; query?: { after_id?: string; limit?: number; s3_access_key_prefix?: string; azure_account_prefix?: string } } }
const identity = (n: number, patch: Partial<Schema['IdentityProjection']> = {}): Schema['IdentityProjection'] => ({
  credential_id: `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`, s3_access_key: `KEY${n}`, azure_account: `acct${n}`,
  access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...patch,
})
const first = identity(1)
const second = identity(2)
const wanted = identity(7, { s3_access_key: 'WANTED7' })
const disabled = identity(8, { s3_access_key: 'WANTED8', enabled: false })
const cursor = '33333333-3333-4333-8333-333333333333'
const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }
const all = [first, second, wanted, disabled]

function mockApi() {
  operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: Input) => {
    const query = input.parameters?.query ?? {}
    if (operationId === 'listIdentityProjectionPage') {
      if (query.s3_access_key_prefix) return { items: all.filter(item => item.s3_access_key.startsWith(query.s3_access_key_prefix!.toUpperCase())), next_after_id: null, default_page_size: 100, max_page_size: 200 }
      return query.after_id === cursor ? { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 } : { items: [first], next_after_id: cursor, default_page_size: 100, max_page_size: 200 }
    }
    if (operationId === 'getIdentityProjection') return all.find(item => item.credential_id === input.parameters?.path?.credential_id)
    if (operationId === 'listAdminPolicies') return { items: [], next_after_id: null, max_page_size: 100 }
    if (operationId === 'listAdminIdentityPolicies') return { credential_id: wanted.credential_id, credential_revision: 1, impact_token: 'impact', items: [], next_after_id: null, max_page_size: 100, default_page_size: 100 }
    if (operationId === 'getCredential') return { s3_access_key: 'KEY2', credential_id: second.credential_id }
    throw new Error(`Unexpected operation: ${operationId}`)
  })
}
const calls = (id: string) => operationMocks.invokeOperation.mock.calls.filter(call => call[0] === id) as Array<[string, Input]>
const searches = () => calls('listIdentityProjectionPage').filter(call => call[1].parameters?.query?.s3_access_key_prefix !== undefined)
function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0, refetchOnWindowFocus: 'always' } } })
  render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>)
}
const box = (suffix = '') => screen.getByRole('combobox', { name: `Search identities by prefix${suffix}` }) as HTMLInputElement
const live = (suffix = '') => box(suffix).closest('.search-combobox')!.querySelector('[aria-live]')!.textContent
const type = (value: string, suffix = '') => { box(suffix).focus(); fireEvent.change(box(suffix), { target: { value } }) }

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }) })
})
afterEach(() => { cleanup(); vi.resetAllMocks(); focusManager.setFocused(undefined) })

async function pickWanted(suffix = '') {
  type('WANT', suffix)
  await screen.findByRole('listbox', { name: `Search identities by prefix${suffix}` })
  fireEvent.keyDown(box(suffix), { key: 'ArrowDown' }); fireEvent.keyDown(box(suffix), { key: 'Enter' })
}

describe.each([
  ['IdentityPolicies', <IdentityPolicies />, 'Identity'],
  ['PolicyDiagnostics', <PolicyDiagnostics />, 'Identity'],
])('%s identity picker typeahead', (_name, node, label) => {
  it('searches by prefix with no access_mode, retains the chosen off-page identity through ordinary paging with no detail read, and the hint follows the selection', async () => {
    mockApi(); mount(node)
    const select = await screen.findByLabelText(label) as HTMLSelectElement
    await screen.findAllByRole('option', { name: 'KEY1' })
    await pickWanted()
    expect(searches()).toHaveLength(1)
    expect(searches()[0][1].parameters?.query).toEqual({ limit: 100, s3_access_key_prefix: 'WANT' })
    expect(select.value).toBe(wanted.credential_id)
    expect(live()).toBe('Identity "WANTED7" selected.')
    expect(document.activeElement).toBe(box())
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findAllByRole('option', { name: 'KEY2' })
    expect(select.value).toBe(wanted.credential_id)
    expect(within(select).getByRole('option', { name: 'WANTED7' })).toBeTruthy()
    expect(calls('getIdentityProjection')).toEqual([])
    expect(calls('listIdentityProjectionPage').filter(call => call[1].parameters?.query?.after_id === undefined && call[1].parameters?.query?.s3_access_key_prefix === undefined)).toHaveLength(1)
    // Choosing from the select drops the hint (the hint follows the selection id); the typed match stays retained as an option.
    fireEvent.change(select, { target: { value: second.credential_id } })
    expect(live()).toBe('')
  })

  it('the exact finder and the typeahead stay in sync: a typeahead choice drops the finder status, a find drops the typeahead hint', async () => {
    mockApi(); mount(node)
    await screen.findAllByRole('option', { name: 'KEY1' })
    const finderBox = () => screen.getByLabelText('Find identity by exact access key') as HTMLInputElement
    const finderStatus = () => finderBox().closest('.exact-finder')!.querySelector('[aria-live]')!.textContent
    const find = () => { fireEvent.change(finderBox(), { target: { value: 'KEY2' } }); fireEvent.click(within(finderBox().closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' })) }
    find()
    await waitFor(() => expect(finderStatus()).toContain('found and selected'))
    await pickWanted()
    expect(finderStatus()).toBe('')
    expect((screen.getByLabelText(label) as HTMLSelectElement).value).toBe(wanted.credential_id)
    find()
    await waitFor(() => expect(live()).toBe(''))
    expect((screen.getByLabelText(label) as HTMLSelectElement).value).toBe(second.credential_id)
  })

  it('no automatic refetch on focus or reconnect for the search; empty and invalid terms send nothing', async () => {
    mockApi(); mount(node)
    await screen.findAllByRole('option', { name: 'KEY1' })
    type('WANT'); await waitFor(() => expect(searches()).toHaveLength(1))
    focusManager.setFocused(false); focusManager.setFocused(true)
    window.dispatchEvent(new Event('online'))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(searches()).toHaveLength(1)
    type(''); type('has space')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(searches()).toHaveLength(1)
  })
})

describe('RoleDialog create identity typeaheads', () => {
  it('the owner typeahead retains the choice and refuses a disabled identity', async () => {
    mockApi(); mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    const select = await screen.findByLabelText('Resource owner') as HTMLSelectElement
    await screen.findAllByRole('option', { name: 'KEY1' })
    type('WANTED8', ' (role owner)'); await screen.findByRole('listbox', { name: 'Search identities by prefix (role owner)' })
    fireEvent.keyDown(box(' (role owner)'), { key: 'ArrowDown' }); fireEvent.keyDown(box(' (role owner)'), { key: 'Enter' })
    expect(select.value).toBe('')
    expect(live(' (role owner)')).toBe('Identity "WANTED8" is disabled and cannot be chosen as the owner.')
    await pickWanted(' (role owner)')
    expect(select.value).toBe(wanted.credential_id)
    expect(live(' (role owner)')).toBe('Identity "WANTED7" selected.')
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findAllByRole('option', { name: 'KEY2' })
    expect(select.value).toBe(wanted.credential_id)
    expect(calls('getIdentityProjection')).toEqual([])
  })

  it('the principal typeahead adds the match to its own statement only after the 12-digit account is entered', async () => {
    mockApi(); mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY1' })
    const principals = screen.getByLabelText('Statement 1 principals') as HTMLSelectElement
    expect(box(' (statement 1)').disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    expect(box(' (statement 1)').disabled).toBe(false)
    await pickWanted(' (statement 1)')
    expect(live(' (statement 1)')).toBe('Identity "WANTED7" added as a principal of statement 1.')
    expect(within(principals).getByRole('option', { name: wanted.credential_id! }).getAttribute('value')).toBe(`arn:aws:iam::123456789012:user/s3proxy/${wanted.credential_id}`)
    expect(searches()).toHaveLength(1)
  })

  it('the principal notice follows the current membership and statement number', async () => {
    mockApi(); mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY1' })
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    fireEvent.click(screen.getByRole('button', { name: /Add statement/ }))
    await pickWanted(' (statement 2)')
    expect(live(' (statement 2)')).toBe('Identity "WANTED7" added as a principal of statement 2.')
    // Removing the earlier statement renumbers this one: the notice says so.
    fireEvent.click(screen.getByRole('button', { name: 'Remove statement 1' }))
    expect(live(' (statement 1)')).toBe('Identity "WANTED7" added as a principal of statement 1.')
    // Deselecting the principal withdraws the notice.
    const principals = screen.getByLabelText('Statement 1 principals') as HTMLSelectElement
    fireEvent.change(principals, { target: { value: '' } })
    for (const option of Array.from(principals.options)) option.selected = false
    fireEvent.change(principals)
    expect(live(' (statement 1)')).toBe('')
  })
})
