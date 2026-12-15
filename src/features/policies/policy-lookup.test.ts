import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { policyDetail, policyResponse, wanted, wantedName } from './policy-find.fixtures'
import { findPolicyByName, isPolicyName, policyNotFoundText } from './policy-lookup'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
afterEach(() => { vi.resetAllMocks() })

describe('policy lookup adapter', () => {
  it('accepts exactly the declared name pattern', () => {
    expect(['a', wantedName, 'A.b_c-1', 'x'.repeat(128)].every(isPolicyName)).toBe(true)
    expect(['', ' a', 'a ', 'a/b', 'é', 'x'.repeat(129), 'a*'].some(isPolicyName)).toBe(false)
  })

  it('reads getPolicy by exact name, then the detail by id, with the caller signal, and nothing else', async () => {
    api.mockImplementation(async operationId => operationId === 'getPolicy' ? policyResponse() : policyDetail())
    const signal = new AbortController().signal
    expect(await findPolicyByName(wantedName, signal)).toEqual(policyDetail())
    expect(api.mock.calls).toEqual([
      ['getPolicy', { parameters: { path: { name: wantedName } }, signal }],
      ['getAdminPolicy', { parameters: { path: { policy_id: wanted.id } }, signal }],
    ])
  })

  it('does not send the detail read once the lookup is aborted', async () => {
    const controller = new AbortController()
    api.mockImplementation(async () => { controller.abort(); return policyResponse() })
    await expect(findPolicyByName(wantedName, controller.signal)).rejects.toBeTruthy()
    expect(api.mock.calls.map(([id]) => id)).toEqual(['getPolicy'])
  })

  it('sends nothing for a name outside the pattern', async () => {
    await expect(findPolicyByName('bad name', new AbortController().signal)).rejects.toMatchObject({ status: 400 })
    expect(api).not.toHaveBeenCalled()
  })

  it('passes a 404 through so the finder reports not found, without the detail read', async () => {
    api.mockRejectedValueOnce(new ApiError(404, 'gone'))
    await expect(findPolicyByName('missing', new AbortController().signal)).rejects.toMatchObject({ status: 404 })
    expect(api).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a getPolicy answer without an id', { ...policyResponse(), id: undefined }, policyDetail()],
    ['a getPolicy answer for another name', { ...policyResponse(), name: 'other' }, policyDetail()],
    ['a detail for another id', policyResponse(), policyDetail({ ...wanted, id: 'other-id' })],
  ])('rejects %s as an invalid response', async (_, found, detail) => {
    api.mockImplementation(async operationId => operationId === 'getPolicy' ? found : detail)
    await expect(findPolicyByName(wantedName, new AbortController().signal)).rejects.toMatchObject({ status: 502, kind: 'invalid-response' })
  })

  it('words not found as an exact match, without claiming case sensitivity (BR-0 open)', () => {
    expect(policyNotFoundText('x')).toBe('No policy is named "x". The match is exact.')
  })
})
