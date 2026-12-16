// @vitest-environment jsdom
// Regression (009 T004 review): principal lookups are owned by a stable trust statement id. Isolated synthetic data,
// a stateful draft in memory, a mocked read; nothing is sent and no permission changes.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { type TrustStatement } from './role-state'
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
  return <><input aria-label="Account" value={acct} onChange={event => setAcct(event.target.value)} /><TrustEditor account={acct} statements={statements} identities={[]} change={setStatements} /></>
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
