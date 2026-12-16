// @vitest-environment jsdom
// T004 (#231): find an identity by exact access key on S3 identities (US1-1 identities, US1-3..US1-8).
// Real React Query, real page, request log. Synthetic data only; the wanted identity is on page 3.
import { configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import IdentitiesPage from './IdentitiesPage'
import { api, calls, deferred, find, finder, INVALID, NO_IDENTITY, NOT_FOUND, mount, settle, status } from './identity-find.harness'
import { directKey, identityId, identityRow, wanted, wantedIndex, wantedKey } from './identity-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })
async function ready() { await screen.findByText('KEY0001') }

describe('S3 identities: find by exact access key', () => {
  it('US1-1: opens the identity details of an off-page identity with getCredential then getIdentityProjection, and no list page', async () => {
    mount(<IdentitiesPage />)
    await ready()
    const before = api.mock.calls.length
    find(wantedKey)
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    expect(within(dialog).getByText(wantedKey)).toBeTruthy()
    expect(within(dialog).getByText(wanted.credential_id!)).toBeTruthy()
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getCredential', { path: { access_key: wantedKey } }],
      ['getIdentityProjection', { path: { credential_id: identityId(wantedIndex) } }],
    ])
    expect(calls('listIdentityProjectionPage').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }])
    expect(status().textContent).toBe(`Identity "${wantedKey}" opened.`)
  })

  it('opens a displayed identity too (same details, still no list page)', async () => {
    mount(<IdentitiesPage />)
    await ready()
    find('KEY0002')
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    expect(within(dialog).getByText('KEY0002')).toBeTruthy()
    expect(calls('listIdentityProjectionPage')).toHaveLength(1)
  })

  it('regression: finding the same identity again shows the fresh projection, not the earlier lookup', async () => {
    let account = 'firstaccount'
    mount(<IdentitiesPage />, operationId => operationId === 'getIdentityProjection' ? Promise.resolve({ ...wanted, azure_account: account }) : undefined)
    await ready()
    find(wantedKey)
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    await within(dialog).findByText('firstaccount')
    fireEvent.click(within(dialog).getByRole('button', { name: /Close/ }))
    account = 'secondaccount'
    find(wantedKey)
    await within(await screen.findByRole('dialog', { name: 'Identity details' })).findByText('secondaccount')
    expect(within(screen.getByRole('dialog', { name: 'Identity details' })).queryByText('firstaccount')).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Identity details' })).getByRole('button', { name: /Close/ }))
    account = 'thirdaccount'
    find(wantedKey)
    await within(await screen.findByRole('dialog', { name: 'Identity details' })).findByText('thirdaccount')
  })

  it('regression: an identity on the displayed page opens from the fresh lookup, not from its stale list row', async () => {
    mount(<IdentitiesPage />, operationId => operationId === 'getIdentityProjection' ? Promise.resolve({ ...identityRow(2), azure_account: 'freshaccount' }) : undefined)
    await ready()
    find('KEY0002')
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    await within(dialog).findByText('freshaccount')
    expect(within(dialog).queryByText('syntheticaccount')).toBeNull()
  })

  it('regression: opening the same identity from its table row afterwards shows the row again', async () => {
    mount(<IdentitiesPage />, operationId => operationId === 'getIdentityProjection' ? Promise.resolve({ ...identityRow(2), azure_account: 'freshaccount' }) : undefined)
    await ready()
    find('KEY0002')
    await within(await screen.findByRole('dialog', { name: 'Identity details' })).findByText('freshaccount')
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Identity details' })).getByRole('button', { name: /Close/ }))
    fireEvent.click(screen.getByRole('button', { name: /^View KEY0002/ }))
    await within(await screen.findByRole('dialog', { name: 'Identity details' })).findByText('syntheticaccount')
  })

  it('US1-5: an access key without an identity says so and changes nothing', async () => {
    mount(<IdentitiesPage />)
    await ready()
    find('AKIANOIDENT001')
    await waitFor(() => expect(status().textContent).toBe(NO_IDENTITY))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls('getIdentityProjection')).toHaveLength(0)
  })

  it('US1-3: a missing access key is reported as not found; the list and page stay', async () => {
    mount(<IdentitiesPage />)
    await ready()
    find('AKIAMISSING')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('AKIAMISSING')))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('KEY0001')).toBeTruthy()
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    mount(<IdentitiesPage />)
    await ready()
    const before = api.mock.calls.length
    find(' padded ')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    expect(api.mock.calls.length).toBe(before)
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
  ])('US1-6: a %s failure stays in the finder; the page is unchanged; retry works', async (_, failure) => {
    let failures = 1
    mount(<IdentitiesPage />, operationId => operationId === 'getCredential' && failures-- > 0 ? Promise.reject(failure()) : undefined)
    await ready()
    find(wantedKey)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(screen.queryByRole('dialog', { name: 'Identity details' })).toBeNull()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await screen.findByRole('dialog', { name: 'Identity details' })
  })

  it('US1-7: a second submit aborts the first lookup and only the second result opens', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    mount(<IdentitiesPage />, (operationId, input) => operationId === 'getCredential' && input?.parameters?.path?.access_key === wantedKey && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined)
    await ready()
    find(wantedKey)
    find(directKey)
    expect(firstSignal?.aborted).toBe(true)
    const dialog = await screen.findByRole('dialog', { name: 'Identity details' })
    expect(within(dialog).getByText(directKey)).toBeTruthy()
    first.resolve({ ...wanted, credential_id: wanted.credential_id })
    await settle()
    expect(within(screen.getByRole('dialog', { name: 'Identity details' })).queryByText(wantedKey)).toBeNull()
  })

  it('the existing list, cleanup selection and paging are untouched by a find (MNC-F1)', async () => {
    mount(<IdentitiesPage />)
    await ready()
    find('AKIAMISSING')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('AKIAMISSING')))
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    await screen.findByText('KEY0101')
    expect(calls('listIdentityProjectionPage').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }, { limit: 100, after_id: identityId(100), access_mode: undefined }])
  })

  it('FR-145: nothing is stored and the URL is unchanged', async () => {
    const before = location.href
    mount(<IdentitiesPage />)
    await ready()
    find(wantedKey)
    await screen.findByRole('dialog', { name: 'Identity details' })
    expect(localStorage.length + sessionStorage.length).toBe(0)
    expect(location.href).toBe(before)
  })

  it('the finder is not offered in the Direct mappings view', async () => {
    mount(<IdentitiesPage />)
    await ready()
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'direct' } })
    await waitFor(() => expect(screen.queryByLabelText('Find identity by exact access key')).toBeNull())
  })
})
