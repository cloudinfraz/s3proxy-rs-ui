// @vitest-environment jsdom
// T006 (#233): find a direct bucket policy by exact bucket name on Bucket policies.
// Real React Query, rendered page, request log. Synthetic data only; the wanted bucket is not on page 1.
import { configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { api, bucketName, directDetail, setup, wantedBucket } from './BucketPolicies.test-support'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../components/control', async () => (await import('./bucket-policies.control-mock')).controlMock)
afterEach(() => { cleanup(); vi.resetAllMocks() })

const FINDER = 'Find by exact bucket name'
const NOT_FOUND = (name: string) => `No direct bucket policy exists for the bucket "${name}". The match is exact.`
const INVALID = 'Not looked up. Enter the name exactly as shown: 1 to 255 characters, no line breaks, no space at either end.'
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }
function find(name: string) {
  fireEvent.change(finder(), { target: { value: name } })
  fireEvent.submit(finder().closest('form')!)
}
async function ready() { await screen.findByText(`Direct global bucket: ${bucketName(1)}`) }
const lists = () => api.mock.calls.filter(([id]) => id === 'listAdminBucketPolicies').map(([, input]) => input?.parameters?.query)

describe('Bucket policies: find a direct policy by exact bucket name', () => {
  it('US1-1: opens the existing detail for a bucket that is not on the shown page, with one read and no list page', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find(wantedBucket)
    const dialog = await screen.findByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })
    expect(within(dialog).getByText('Revision').nextElementSibling?.textContent).toBe('3')
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([['getAdminDirectBucketPolicy', { path: { bucket: wantedBucket } }]])
    expect(lists()).toEqual([{ limit: 100, scope_kind: 'direct', after_key: undefined }])
    expect(status().textContent).toBe(`Direct bucket policy for "${wantedBucket}" opened.`)
  })

  it('the opened detail still supports the existing edit flow entry (Edit policy is enabled)', async () => {
    setup()
    await ready()
    find(wantedBucket)
    const dialog = await screen.findByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })
    await waitFor(() => expect((within(dialog).getByRole('button', { name: /Edit policy/ }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('US1-3: a missing bucket is reported as not found; the list, page and any open detail stay', async () => {
    setup()
    await ready()
    find('missing-bucket')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('missing-bucket')))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(lists()).toHaveLength(1)
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find(' padded ')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    find('')
    expect(api.mock.calls.length).toBe(before)
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
  ])('US1-6: a %s failure stays in the finder; the page is unchanged; retry works', async (_, failure) => {
    let failures = 1
    setup(operationId => operationId === 'getAdminDirectBucketPolicy' && failures-- > 0 ? Promise.reject(failure()) : undefined)
    await ready()
    find(wantedBucket)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await screen.findByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })
  })

  it('US1-7: a second submit aborts the first lookup and only the second result opens', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    setup((operationId, input) => operationId === 'getAdminDirectBucketPolicy' && input?.parameters?.path?.bucket === wantedBucket && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined)
    await ready()
    find(wantedBucket)
    find(bucketName(5))
    expect(firstSignal?.aborted).toBe(true)
    await screen.findByRole('dialog', { name: `Direct global bucket: ${bucketName(5)}` })
    first.resolve(directDetail(wantedBucket))
    await settle()
    expect(screen.getByRole('dialog', { name: `Direct global bucket: ${bucketName(5)}` })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })).toBeNull()
  })

  it('US1-7: switching scope aborts a pending lookup and drops its result', async () => {
    const first = deferred<unknown>()
    let signal: AbortSignal | undefined
    setup((operationId, input) => operationId === 'getAdminDirectBucketPolicy' ? (signal = input?.signal, first.promise) : undefined)
    await ready()
    find(wantedBucket)
    fireEvent.click(screen.getByRole('button', { name: 'Virtual scoped' }))
    expect(signal?.aborted).toBe(true)
    first.resolve(directDetail(wantedBucket))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the finder is shown for the Direct scope only, and the scope list request is unchanged', async () => {
    setup()
    await ready()
    expect(screen.getByLabelText(FINDER)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Virtual scoped' }))
    await waitFor(() => expect(lists().at(-1)).toEqual({ limit: 100, scope_kind: 'virtual', after_key: undefined }))
    expect(screen.queryByLabelText(FINDER)).toBeNull()
  })

  it('FR-145: nothing is stored and the URL is unchanged', async () => {
    const before = location.href
    setup()
    await ready()
    find(wantedBucket)
    await screen.findByRole('dialog', { name: `Direct global bucket: ${wantedBucket}` })
    expect(localStorage.length + sessionStorage.length).toBe(0)
    expect(location.href).toBe(before)
  })
})
