// @vitest-environment jsdom
// T004 (#231): the exact access key finder in every identity picker (US1-2 identity pickers, US1-3..US1-8, FR-121).
// Real React Query (app staleTime), real components, request log. Synthetic data only; the wanted identity is on page 3.
import { configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import VirtualMappingsPage from '../buckets/VirtualMappingsPage'
import IdentityPolicies from '../policies/IdentityPolicies'
import PolicyDiagnostics from '../policies/PolicyDiagnostics'
import RoleDialog from '../roles/RoleDialog'
import { api, calls, deferred, find, finder, INVALID, NO_IDENTITY, NOT_FOUND, mount, settle, status } from './identity-find.harness'
import { directKey, disabledKey, identityId, wanted, wantedKey } from './identity-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }
beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const FOUND = `Identity "${wantedKey}" found and selected.`
const identityReads = () => calls('getIdentityProjection').map(([, input]) => input?.parameters?.path?.credential_id)
const identityPages = () => calls('listIdentityProjectionPage').map(([, input]) => input?.parameters?.query?.after_id)

type Consumer = { name: string; node: () => React.ReactNode; select: string; ready: () => Promise<unknown> }
const consumers: Consumer[] = [
  { name: 'identity attach (IdentityPolicies)', node: () => <IdentityPolicies />, select: 'Identity', ready: () => screen.findByRole('option', { name: 'KEY0001' }) },
  { name: 'policy diagnostics', node: () => <PolicyDiagnostics />, select: 'Identity', ready: () => screen.findAllByRole('option', { name: 'KEY0001' }) },
  { name: 'role create owner', node: () => <RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />, select: 'Resource owner', ready: () => screen.findAllByRole('option', { name: 'KEY0001' }) },
]

describe.each(consumers)('identity picker: $name', ({ node, select, ready }) => {
  const picker = () => screen.getByLabelText(select) as HTMLSelectElement

  it('US1-2 and FR-121: selects an identity from page 3 while page 1 is shown; one detail read; it stays selected and visible while paging; no list page is walked', async () => {
    mount(node())
    await ready()
    const before = api.mock.calls.length
    find(wantedKey)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    await waitFor(() => expect(picker().value).toBe(wanted.credential_id))
    expect(within(picker()).getByRole('option', { name: wantedKey })).toBeTruthy()
    expect(api.mock.calls.slice(before).filter(([id]) => id === 'getCredential' || id === 'getIdentityProjection').map(([id]) => id)).toEqual(['getCredential', 'getIdentityProjection'])
    await settle()
    expect(identityReads()).toEqual([wanted.credential_id])
    expect(identityPages()).toEqual([undefined])
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await waitFor(() => expect(identityPages()).toEqual([undefined, identityId(100)]))
    await screen.findAllByRole('option', { name: 'KEY0101' })
    expect(picker().value).toBe(wanted.credential_id)
    expect(within(picker()).getByRole('option', { name: wantedKey })).toBeTruthy()
    expect(identityReads().length).toBeLessThanOrEqual(2)
  })

  it('US1-5: an access key without an identity says so and the choice stays', async () => {
    mount(node())
    await ready()
    fireEvent.change(picker(), { target: { value: identityId(5) } })
    find('AKIANOIDENT001')
    await waitFor(() => expect(status().textContent).toBe(NO_IDENTITY))
    expect(picker().value).toBe(identityId(5))
  })

  it('US1-3: a missing access key is reported as not found; the choice and page stay', async () => {
    mount(node())
    await ready()
    fireEvent.change(picker(), { target: { value: identityId(5) } })
    find('AKIAMISSING')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('AKIAMISSING')))
    expect(picker().value).toBe(identityId(5))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    mount(node())
    await ready()
    const before = api.mock.calls.length
    find(' padded ')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    expect(api.mock.calls.length).toBe(before)
  })

  it('US1-6: a failure stays in the finder; the choice stays; retry works', async () => {
    let failures = 1
    mount(node(), operationId => operationId === 'getCredential' && failures-- > 0 ? Promise.reject(new ApiError(500, 'The control service could not complete the request.')) : undefined)
    await ready()
    fireEvent.change(picker(), { target: { value: identityId(5) } })
    find(wantedKey)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(picker().value).toBe(identityId(5))
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await waitFor(() => expect(picker().value).toBe(wanted.credential_id))
  })

  it('US1-7: a second submit aborts the first lookup and only the second result is selected', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    mount(node(), (operationId, input) => operationId === 'getCredential' && input?.parameters?.path?.access_key === wantedKey && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined)
    await ready()
    find(wantedKey)
    find('KEY0005')
    expect(firstSignal?.aborted).toBe(true)
    await waitFor(() => expect(picker().value).toBe(identityId(5)))
    first.resolve({ s3_access_key: wantedKey, credential_id: wanted.credential_id })
    await settle()
    expect(picker().value).toBe(identityId(5))
  })

  it('FR-145: nothing is stored and the URL is unchanged', async () => {
    const before = location.href
    mount(node())
    await ready()
    find(wantedKey)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    expect(localStorage.length + sessionStorage.length).toBe(0)
    expect(location.href).toBe(before)
  })
})

describe('role create owner: refusals', () => {
  it('a disabled identity is not chosen as the resource owner and the status says why', async () => {
    mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY0001' })
    find(disabledKey)
    await waitFor(() => expect(status().textContent).toBe(`Identity "${disabledKey}" is disabled and cannot be chosen as the owner.`))
    expect((screen.getByLabelText('Resource owner') as HTMLSelectElement).value).toBe('')
  })
})

describe('role create with a found off-page owner', () => {
  it('reviews successfully with the found owner (the review does not need the owner on the shown page)', async () => {
    mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY0001' })
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Reader' } })
    find(wantedKey)
    await waitFor(() => expect((screen.getByLabelText('Resource owner') as HTMLSelectElement).value).toBe(wanted.credential_id))
    const principals = screen.getByLabelText('Statement 1 principals') as HTMLSelectElement
    ;(within(principals).getAllByRole('option')[0] as HTMLOptionElement).selected = true
    fireEvent.change(principals)
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Create IAM role' })
    expect(within(dialog).getByText(wanted.credential_id!)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('role trust principals', () => {
  const principal = (id: string) => `arn:aws:iam::123456789012:user/s3proxy/${id}`
  it('adds a found identity as a principal of its statement, kept while paging, one detail read', async () => {
    mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY0001' })
    fireEvent.change(screen.getByLabelText('Account ID'), { target: { value: '123456789012' } })
    const principals = () => screen.getByLabelText('Statement 1 principals') as HTMLSelectElement
    const input = screen.getByLabelText('Find principal by exact access key (statement 1)')
    fireEvent.change(input, { target: { value: wantedKey } })
    fireEvent.click(within(input.closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
    await waitFor(() => expect(Array.from(principals().selectedOptions).map(option => option.value)).toEqual([principal(wanted.credential_id!)]))
    expect(input.closest('.exact-finder')!.querySelector('[aria-live]')!.textContent).toBe(`Identity "${wantedKey}" added as a principal of statement 1.`)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findAllByRole('option', { name: 'KEY0101' })
    expect(Array.from(principals().selectedOptions).map(option => option.value)).toEqual([principal(wanted.credential_id!)])
    expect(identityPages()).toEqual([undefined, identityId(100)])
  })

  it('asks for the account ID first and sends nothing', async () => {
    mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await screen.findAllByRole('option', { name: 'KEY0001' })
    const input = screen.getByLabelText('Find principal by exact access key (statement 1)')
    fireEvent.change(input, { target: { value: wantedKey } })
    fireEvent.click(within(input.closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
    await waitFor(() => expect(input.closest('.exact-finder')!.querySelector('[aria-live]')!.textContent).toBe('Enter the 12-digit account ID first. The principal is built from it.'))
    expect(calls('getCredential')).toHaveLength(0)
  })
})

describe('mapping dialog owner', () => {
  async function open() {
    mount(<VirtualMappingsPage />)
    await waitFor(() => expect(api.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(['getCapabilities', 'listBackendOptions', 'listIdentityProjectionPage'])))
    fireEvent.click(await screen.findByRole('button', { name: /add bucket routing/i }))
    await screen.findByRole('option', { name: 'KEY0001' })
  }
  const owner = () => screen.getByLabelText('Identity') as HTMLSelectElement

  it('intentional change 11: an off-page virtual owner is selected and stays visible, with one detail read', async () => {
    await open()
    find(wantedKey)
    await waitFor(() => expect(owner().value).toBe(wanted.credential_id))
    expect(within(owner()).getByRole('option', { name: wantedKey })).toBeTruthy()
    await settle()
    expect(identityReads()).toEqual([wanted.credential_id])
    expect(calls('listIdentityProjectionPage').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined, access_mode: 'virtual' }])
  })

  it('refuses a direct identity (virtual owners only) and a disabled one, and says why', async () => {
    await open()
    find(directKey)
    await waitFor(() => expect(status().textContent).toBe(`Identity "${directKey}" is a direct identity. Bucket routing owners must be virtual identities.`))
    find(disabledKey)
    await waitFor(() => expect(status().textContent).toBe(`Identity "${disabledKey}" is disabled and cannot be chosen as the owner.`))
    expect(owner().value).toBe('')
  })
})
