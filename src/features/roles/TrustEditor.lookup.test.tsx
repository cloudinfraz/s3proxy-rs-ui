// @vitest-environment jsdom
// Regression (009 T004 review): principal lookups are owned by a stable trust statement id. Isolated synthetic data,
// a stateful draft in memory, a mocked read; nothing is sent and no permission changes.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { appendTrustPrincipal, type TrustStatement } from './role-state'
import TrustEditor from './TrustEditor'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
type Input = { parameters?: { path?: Record<string, string> }; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
const account = '123456789012'
const credentialId = '00000000-0000-4000-8000-000000000217'
const principal = `arn:aws:iam::${account}:user/s3proxy/${credentialId}`
const identity = { credential_id: credentialId, s3_access_key: 'AKIASYNTHETIC1', azure_account: 'syntheticaccount', access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0 }
const start: TrustStatement[] = [
  { id: 'a', effect: 'Allow', principals: [], conditions: [] },
  { id: 'b', effect: 'Deny', principals: [], conditions: [] },
]
let draft: TrustStatement[] = []
let signals: AbortSignal[] = []
let release: Array<() => void> = []

function Host({ initialAccount = account }: { initialAccount?: string }) {
  const [statements, setStatements] = useState(start)
  const [acct, setAcct] = useState(initialAccount)
  draft = statements
  return <><input aria-label="Account" value={acct} onChange={event => setAcct(event.target.value)} /><TrustEditor account={acct} statements={statements} identities={[]} change={setStatements} addPrincipal={(id, value) => setStatements(current => appendTrustPrincipal(current, id, value))} /></>
}

function pendingLookups() {
  api.mockImplementation(async (operationId, input) => {
    if (operationId === 'getCredential') return { s3_access_key: 'AKIASYNTHETIC1', credential_id: credentialId }
    if (operationId === 'getIdentityProjection') {
      signals.push(input!.signal!)
      await new Promise<void>(resolve => { release.push(resolve) })
      return identity
    }
    throw new Error(`unexpected ${operationId}`)
  })
}
afterEach(() => { cleanup(); vi.resetAllMocks(); signals = []; release = [] })

const finderFor = (n: number) => screen.getByLabelText(`Find principal by exact access key (statement ${n})`)
function startFind(n: number) {
  fireEvent.change(finderFor(n), { target: { value: 'AKIASYNTHETIC1' } })
  fireEvent.click(within(finderFor(n).closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
}
const settleAll = async () => { await waitFor(() => expect(release.length).toBeGreaterThan(0)); release.forEach(resolve => resolve()); await new Promise(resolve => setTimeout(resolve, 20)) }

describe('trust principal lookup ownership', () => {
  it('a result lands only on the statement that started it, even after an earlier statement was removed', async () => {
    pendingLookups()
    render(<Host />)
    startFind(2)
    await waitFor(() => expect(signals).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Remove statement 1' }))
    expect(signals[0].aborted).toBe(false)
    await settleAll()
    expect(draft.map(statement => [statement.id, statement.principals])).toEqual([['b', [principal]]])
    expect(draft[0].effect).toBe('Deny')
  })

  it('removing the statement cancels its lookup and the stale result is written nowhere', async () => {
    pendingLookups()
    render(<Host />)
    startFind(1)
    await waitFor(() => expect(signals).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Remove statement 1' }))
    expect(signals[0].aborted).toBe(true)
    await settleAll()
    expect(draft.map(statement => [statement.id, statement.principals])).toEqual([['b', []]])
    expect(screen.getByLabelText('Statement 1 principals')).toBeTruthy()
  })

  it('adding a statement while a lookup runs does not move its result', async () => {
    pendingLookups()
    render(<Host />)
    startFind(1)
    await waitFor(() => expect(signals).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }))
    await settleAll()
    expect(draft.map(statement => statement.principals.length)).toEqual([1, 0, 0])
    expect(draft[0].id).toBe('a')
  })

  it('changing the account cancels a pending lookup and ignores its result', async () => {
    pendingLookups()
    render(<Host />)
    startFind(1)
    await waitFor(() => expect(signals).toHaveLength(1))
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: '210987654321' } })
    expect(signals[0].aborted).toBe(true)
    await settleAll()
    expect(draft.every(statement => statement.principals.length === 0)).toBe(true)
  })
})

describe('concurrent principal appends never lose a selection (pure, in memory)', () => {
  const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const principalOf = (n: number) => `arn:aws:iam::${account}:user/s3proxy/${idOf(n)}`

  it('appendTrustPrincipal applied to the current draft keeps every earlier append, ignores unknown ids and duplicates', () => {
    const step1 = appendTrustPrincipal(start, 'a', principalOf(1))
    const step2 = appendTrustPrincipal(step1, 'b', principalOf(2))
    const step3 = appendTrustPrincipal(step2, 'a', principalOf(3))
    expect(step3.map(statement => statement.principals)).toEqual([[principalOf(1), principalOf(3)], [principalOf(2)]])
    expect(appendTrustPrincipal(step3, 'gone', principalOf(4))).toBe(step3)
    expect(appendTrustPrincipal(step3, 'a', principalOf(1))).toBe(step3)
    expect(start.every(statement => statement.principals.length === 0)).toBe(true)
  })

  it('two lookups for two statements that complete in the same batch both keep their result', async () => {
    api.mockImplementation(async (operationId, input) => {
      const key = input?.parameters?.path?.access_key
      if (operationId === 'getCredential') return { s3_access_key: key, credential_id: key === 'AKIAONE' ? idOf(1) : idOf(2) }
      if (operationId === 'getIdentityProjection') {
        await new Promise<void>(resolve => { release.push(resolve) })
        return { ...identity, credential_id: input?.parameters?.path?.credential_id, s3_access_key: input?.parameters?.path?.credential_id === idOf(1) ? 'AKIAONE' : 'AKIATWO' }
      }
      throw new Error(`unexpected ${operationId}`)
    })
    render(<Host />)
    for (const [n, key] of [[1, 'AKIAONE'], [2, 'AKIATWO']] as const) {
      fireEvent.change(finderFor(n), { target: { value: key } })
      fireEvent.click(within(finderFor(n).closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
    }
    await waitFor(() => expect(release).toHaveLength(2))
    release.forEach(resolve => resolve())
    await waitFor(() => expect(draft.map(statement => statement.principals)).toEqual([[principalOf(1)], [principalOf(2)]]))
  })

  it('a later append to a statement keeps the results of an earlier batch', async () => {
    api.mockImplementation(async (operationId, input) => {
      const key = input?.parameters?.path?.access_key
      if (operationId === 'getCredential') return { s3_access_key: key, credential_id: key === 'AKIAONE' ? idOf(1) : idOf(2) }
      if (operationId === 'getIdentityProjection') {
        await new Promise<void>(resolve => { release.push(resolve) })
        return { ...identity, credential_id: input?.parameters?.path?.credential_id, s3_access_key: input?.parameters?.path?.credential_id === idOf(1) ? 'AKIAONE' : 'AKIATWO' }
      }
      throw new Error(`unexpected ${operationId}`)
    })
    render(<Host />)
    // The second submit of one finder supersedes the first (US1-7), so use the two statements' finders for the batch and
    // add a third append to statement 1 afterwards: the earlier results must still be there.
    for (const [n, key] of [[1, 'AKIAONE'], [2, 'AKIATWO']] as const) {
      fireEvent.change(finderFor(n), { target: { value: key } })
      fireEvent.click(within(finderFor(n).closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
    }
    await waitFor(() => expect(release).toHaveLength(2))
    release.forEach(resolve => resolve())
    await waitFor(() => expect(draft[0].principals).toEqual([principalOf(1)]))
    fireEvent.change(finderFor(1), { target: { value: 'AKIATWO' } })
    fireEvent.click(within(finderFor(1).closest('.exact-finder') as HTMLElement).getByRole('button', { name: 'Find' }))
    await waitFor(() => expect(release).toHaveLength(3))
    release[2]()
    await waitFor(() => expect(draft.map(statement => statement.principals)).toEqual([[principalOf(1), principalOf(2)], [principalOf(2)]]))
  })
})
