// @vitest-environment jsdom
// T005 (#232): find a policy by exact name in the role-attach policy picker.
// Rendered dialog, real React Query, request log of every invokeOperation call. Synthetic data only;
// the wanted policy "smoke-1215b-b" is on option page 7 while page 1 is shown.
import type { ReactNode } from 'react'
import { act, configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { focusManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { policyDetail, policyResponse, summary, wanted, wantedName } from '../policies/policy-find.fixtures'
import { api, attachedPolicy, roleDetail, setup } from './role-attach.harness'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
}))

afterEach(() => { cleanup(); vi.resetAllMocks() })

const FINDER = 'Find policy by exact name'
const FOUND = `Policy "${wantedName}" found and selected. Review the change.`
const NOT_FOUND = (name: string) => `No policy is named "${name}". The match is exact.`
const INVALID = 'Not looked up. A policy name has 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'
const policySelect = () => screen.getByLabelText('Policy') as HTMLSelectElement
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
const reviewButton = () => screen.getByRole('button', { name: 'Review change' }) as HTMLButtonElement
const optionNames = () => within(policySelect()).getAllByRole('option').map(option => option.textContent)
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }
function find(name: string) {
  fireEvent.change(finder(), { target: { value: name } })
  fireEvent.submit(finder().closest('form')!)
}
async function ready() { await screen.findByRole('option', { name: 'policy-0001' }) }
const mutationBody = (id: string, revision: number) => ({ expected_impact_token: 'impact', change: { policy_id: id, expected_policy_revision: revision } })

describe('role attach picker: find by exact name', () => {
  it('US1-2: selects a policy from option page 7 while page 1 is shown; review and attach use its id and revision with no further option page', async () => {
    const { changed } = setup()
    await ready()
    const before = api.mock.calls.length
    find(wantedName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    expect(policySelect().value).toBe(wanted.id)
    expect(within(policySelect()).getByRole('option', { name: `${wantedName} (chosen)` })).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(reviewButton()))
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getPolicy', { path: { name: wantedName } }],
      ['getAdminPolicy', { path: { policy_id: wanted.id } }],
    ])

    fireEvent.submit(reviewButton().closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    expect(dialog.textContent).toContain(wantedName)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: mutationBody(wanted.id, wanted.revision) })
    expect(api.mock.calls.filter(([id]) => id === 'listRolePolicyOptions').every(([, input]) => input?.parameters?.query?.after_id === undefined)).toBe(true)
  })

  it('a found policy that is on the shown page adds no option and is attached with the refreshed page revision', async () => {
    setup()
    await ready()
    find(summary(5).name)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    expect(optionNames().filter(name => name?.startsWith(summary(5).name))).toEqual([summary(5).name])
  })

  it('does not select a found policy that the role already has and says so', async () => {
    setup()
    await ready()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find(attachedPolicy.name)
    await waitFor(() => expect(status().textContent).toBe(`Policy "${attachedPolicy.name}" is already attached to this role.`))
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames().some(name => name?.includes('(chosen)'))).toBe(false)
  })

  it('US1-3: a missing name is reported as not found; the picker value and page stay', async () => {
    setup()
    await ready()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find('missing-policy')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('missing-policy')))
    expect(policySelect().value).toBe(summary(5).id)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    setup()
    await ready()
    const before = api.mock.calls.length
    find('not a name')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    expect(api.mock.calls.length).toBe(before)
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
  ])('US1-6: a %s failure stays in the finder; the picker value stays; retry works', async (_, failure) => {
    let failures = 1
    setup({ override: operationId => operationId === 'getPolicy' && failures-- > 0 ? Promise.reject(failure()) : undefined })
    await ready()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find(wantedName)
    const alert = await screen.findByRole('alert')
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(policySelect().value).toBe(summary(5).id)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
  })

  it('US1-7: a second submit aborts the first lookup and only the second result is selected', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    setup({ override: (operationId, input) => operationId === 'getPolicy' && input?.parameters?.path?.name === wantedName && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined })
    await ready()
    find(wantedName)
    find(summary(5).name)
    expect(firstSignal?.aborted).toBe(true)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    first.resolve(policyResponse())
    await settle()
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames()).not.toContain(`${wantedName} (chosen)`)
  })

  it('US1-7: paging the options aborts a pending lookup and drops its result', async () => {
    const first = deferred<unknown>()
    let signal: AbortSignal | undefined
    setup({ override: (operationId, input) => operationId === 'getPolicy' ? (signal = input?.signal, first.promise) : undefined })
    await ready()
    find(wantedName)
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    expect(signal?.aborted).toBe(true)
    await screen.findByRole('option', { name: 'policy-0101' })
    first.resolve(policyResponse())
    await settle()
    expect(policySelect().value).toBe('')
    expect(optionNames().some(name => name?.includes('(chosen)'))).toBe(false)
  })

  it('paging the options keeps a found choice selected and visible as "(chosen)" with one detail read (009 T008)', async () => {
    const { changed } = setup()
    await ready()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(policySelect().value).toBe(wanted.id)
    expect(optionNames()).toContain(`${wantedName} (chosen)`)
    expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy')).toHaveLength(1)
    fireEvent.submit(reviewButton().closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: mutationBody(wanted.id, wanted.revision) })
  })

  it('paging the options keeps a policy chosen from the page, visible as "(chosen)", and attaches it (009 T008)', async () => {
    const { changed } = setup()
    await ready()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames()).toContain(`${summary(5).name} (chosen)`)
    expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy')).toHaveLength(0)
    fireEvent.submit(reviewButton().closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: mutationBody(summary(5).id, summary(5).revision) })
  })

  it('a found policy stays offered after another pick and can be picked again with its revision', async () => {
    const { changed } = setup()
    await ready()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.change(policySelect(), { target: { value: summary(6).id } })
    expect(optionNames()).toContain(`${wantedName} (found)`)
    fireEvent.change(policySelect(), { target: { value: wanted.id } })
    fireEvent.submit(reviewButton().closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: mutationBody(wanted.id, wanted.revision) })
  })

  it('US2: states range, "in server order (the contract does not state the order)" and "More" for the role policy picker; first option does not claim completeness', async () => {
    setup()
    await ready()
    expect(screen.getByText('Policies 1–100, in server order (the contract does not state the order). More on the next page.')).toBeTruthy()
    expect(optionNames()[0]).toBe('Select policy (this page)')
    expect(screen.getByRole('button', { name: 'Previous policy options page' })).toHaveProperty('disabled', true)
  })

  it('the finder is not offered when detaching a policy', async () => {
    setup({ operation: 'detach' })
    await screen.findByLabelText('Policy')
    expect(screen.queryByLabelText(FINDER)).toBeNull()
  })

  it('FR-145: nothing is stored and the URL is unchanged', async () => {
    const before = location.href
    setup()
    await ready()
    find(wantedName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    expect(localStorage.length + sessionStorage.length).toBe(0)
    expect(location.href).toBe(before)
  })
})

describe('role attach picker: kept choice (009 PR 3 review)', () => {
  const attachedNow = () => roleDetail([{ id: attachedPolicy.id, name: attachedPolicy.name, revision: attachedPolicy.revision }, { id: wanted.id, name: wanted.name, revision: wanted.revision }])

  it('P2-1: a kept choice that the latest parent data shows as attached is not offered, not selected and cannot enter the confirm', async () => {
    const { rerenderWith } = setup({ override: operationId => operationId === 'getAdminRole' ? Promise.resolve(attachedNow()) : undefined })
    await ready()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    rerenderWith(attachedNow())
    await waitFor(() => expect(optionNames().some(name => name?.includes(wantedName))).toBe(false))
    expect(policySelect().value).toBe('')
    fireEvent.submit(reviewButton().closest('form')!)
    await screen.findByRole('alert')
    expect(screen.queryByRole('dialog', { name: 'Confirm: Attach policy' })).toBeNull()
    expect(api.mock.calls.some(([id]) => id === 'attachReviewedRolePolicy')).toBe(false)
  })

  it('P2-1: a review whose fresh role detail already holds the policy is refused before any confirm', async () => {
    setup({ override: operationId => operationId === 'getAdminRole' ? Promise.resolve(attachedNow()) : undefined })
    await ready()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.submit(reviewButton().closest('form')!)
    expect((await screen.findByRole('alert')).textContent).toContain('already attached')
    expect(screen.queryByRole('dialog', { name: 'Confirm: Attach policy' })).toBeNull()
  })

  it('P2-2: the latest explicit choice of the same id wins over the earlier lookup (other revision), and the request matches the review', async () => {
    const lookedUp = summary(5, { revision: 3 })
    const { changed } = setup({ override: (operationId, input) => operationId === 'getPolicy' && input?.parameters?.path?.name === summary(5).name ? Promise.resolve(policyResponse(lookedUp)) : operationId === 'getAdminPolicy' && input?.parameters?.path?.policy_id === summary(5).id ? Promise.resolve(policyDetail(lookedUp)) : undefined })
    await ready()
    find(summary(5).name)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    fireEvent.change(policySelect(), { target: { value: '' } })
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(optionNames()).toContain(`${summary(5).name} (chosen)`)
    fireEvent.submit(reviewButton().closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: mutationBody(summary(5).id, 1) })
  })

  it('P2-3: when the options refresh fails the range and "More" hints are hidden and the choice is unchanged', async () => {
    let fail = false
    setup({ override: operationId => operationId === 'listRolePolicyOptions' && fail ? Promise.reject(new ApiError(500, 'boom')) : undefined })
    await ready()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    expect(screen.getByText(/^Policies 1–100, in server order/)).toBeTruthy()
    fail = true
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await screen.findByText('Policy metadata unavailable')
    expect(screen.queryByText(/^Policies 1–100/)).toBeNull()
    expect(policySelect().value).toBe(summary(5).id)
  })
})
