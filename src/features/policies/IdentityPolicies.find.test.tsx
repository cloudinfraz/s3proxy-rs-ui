// @vitest-environment jsdom
// T003 (#230): find a policy by exact name in the identity-attach picker, and honest option paging text.
// Rendered page, real React Query, request log of every invokeOperation call. Synthetic data only;
// the wanted policy "smoke-1215b-b" is on option page 7 while page 1 is shown (the owner's case).
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { act, configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { focusManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import IdentityPolicies from './IdentityPolicies'
import { cursorFor, policyDetail, policyPage, policyResponse, summary, wanted, wantedName } from './policy-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error, retry, retryLabel = 'Retry' }: { error: Error; retry?: () => void; retryLabel?: string }) => <div role="alert">{error.message}{retry && <button onClick={retry}>{retryLabel}</button>}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, confirmLabel, onConfirm }: { title: string; confirmLabel: string; onConfirm: () => void }) => <section role="alertdialog" aria-label={title}><button onClick={onConfirm}>{confirmLabel}</button></section>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

const identityA = { credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'IDENTITY_A', azure_account: 'syntheticaccount', access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 1 }
const identityB = { ...identityA, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'IDENTITY_B' }
const attachedOnPage1 = summary(2)
const asAttachment = (policy: typeof wanted) => ({ policy_id: policy.id, policy_name: policy.name, policy_revision: policy.revision, attached_at: '2026-01-01T00:00:00Z' })

const FINDER = 'Find policy by exact name'
const FOUND = `Policy "${wantedName}" found and selected. Review the attachment.`
const ALREADY = `Policy "${wantedName}" is already attached to this identity.`
const NOT_FOUND = (name: string) => `No policy is named "${name}". The match is exact.`
const INVALID = 'Not looked up. A policy name has 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'
const RANGE_FIRST = 'Policies 1–100, ordered by id (not by name). More on the next page.'

function setup({ attachments = [asAttachment(attachedOnPage1)], override }: { attachments?: ReturnType<typeof asAttachment>[]; override?: Override } = {}) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    const query = input?.parameters?.query ?? {}
    if (operationId === 'listIdentityProjectionPage') return { items: [identityA, identityB], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listAdminPolicies') return policyPage(query.after_id as string | undefined)
    if (operationId === 'listAdminIdentityPolicies') return { credential_id: input!.parameters!.path!.credential_id, credential_revision: 9, impact_token: 'a'.repeat(64), items: attachments, next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'getPolicy') {
      const name = input?.parameters?.path?.name
      if (name === wantedName) return policyResponse()
      if (name === summary(5).name) return policyResponse(summary(5))
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    if (operationId === 'getAdminPolicy') return input?.parameters?.path?.policy_id === summary(5).id ? policyDetail(summary(5)) : policyDetail()
    if (operationId === 'attachReviewedAdminIdentityPolicy') return { changed: true, detail: { credential_id: identityA.credential_id, credential_revision: 10, attachments: [], impact_token: 'b'.repeat(64) } }
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><MemoryRouter><IdentityPolicies /></MemoryRouter></QueryClientProvider>)
}

const policySelect = () => screen.getByLabelText('Managed policy') as HTMLSelectElement
const optionNames = () => within(policySelect()).getAllByRole('option').map(option => option.textContent)
const reviewButton = () => screen.getByRole('button', { name: /Review attachment/ }) as HTMLButtonElement
const finder = () => screen.getByLabelText(FINDER) as HTMLInputElement
const status = () => finder().closest('.exact-finder')!.querySelector('[aria-live]')!
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
function deferred<Value>() { let resolve!: (value: Value) => void; const promise = new Promise<Value>(resolvePromise => { resolve = resolvePromise }); return { promise, resolve } }

async function chooseIdentity(credentialId = identityA.credential_id) {
  await screen.findByRole('option', { name: 'IDENTITY_B' })
  fireEvent.change(screen.getByLabelText('Identity'), { target: { value: credentialId } })
  await screen.findByRole('option', { name: 'policy-0001' })
  await screen.findByText(RANGE_FIRST)
}
function find(name: string) {
  fireEvent.change(finder(), { target: { value: name } })
  fireEvent.submit(finder().closest('form')!)
}

afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('IdentityPolicies attach picker: find by exact name', () => {
  it('US1-2 and SC-101: selects a policy from option page 7 while page 1 is shown, focuses review, and attaches it with at most 3 requests before the confirm', async () => {
    setup()
    await chooseIdentity()
    const before = api.mock.calls.length
    find(wantedName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    expect(policySelect().value).toBe(wanted.id)
    expect(within(policySelect()).getByRole('option', { name: `${wantedName} (chosen)` })).toBeTruthy()
    expect(reviewButton().disabled).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(reviewButton()))
    expect(screen.getByText('Policy option page 1')).toBeTruthy()

    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(dialog.textContent).toContain(wantedName)
    expect(api.mock.calls.slice(before).map(([id, input]) => [id, input?.parameters])).toEqual([
      ['getPolicy', { path: { name: wantedName } }],
      ['getAdminPolicy', { path: { policy_id: wanted.id } }],
      ['listAdminIdentityPolicies', { path: { credential_id: identityA.credential_id }, query: { limit: 100 } }],
    ])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]).toEqual({
      parameters: { path: { credential_id: identityA.credential_id } },
      body: { expected_impact_token: 'a'.repeat(64), expected_credential_revision: 9, policy: { policy_id: wanted.id, expected_policy_revision: wanted.revision } },
    })
    expect(api.mock.calls.filter(([id]) => id === 'listAdminPolicies').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined }])
  })

  it('selects a found policy that is on the shown option page without adding an option', async () => {
    setup()
    await chooseIdentity()
    find(summary(5).name)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    expect(optionNames().filter(name => name?.startsWith(summary(5).name))).toEqual([summary(5).name])
  })

  it('reviews and attaches the found revision when the found policy is also on the shown option page with an older cached revision', async () => {
    const fresh = summary(5, { revision: 9 })
    setup({ override: (operationId, input) => operationId === 'getAdminPolicy' && input?.parameters?.path?.policy_id === fresh.id ? Promise.resolve(policyDetail(fresh)) : undefined })
    await chooseIdentity()
    find(fresh.name)
    await waitFor(() => expect(policySelect().value).toBe(fresh.id))
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(within(dialog).getByText('Policy revision').nextElementSibling?.textContent).toBe('9')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: fresh.id, expected_policy_revision: 9 })
  })

  it('a manual pick back to the found id after picking another policy uses the option page revision', async () => {
    const fresh = summary(5, { revision: 9 })
    setup({ override: (operationId, input) => operationId === 'getAdminPolicy' && input?.parameters?.path?.policy_id === fresh.id ? Promise.resolve(policyDetail(fresh)) : undefined })
    await chooseIdentity()
    find(fresh.name)
    await waitFor(() => expect(policySelect().value).toBe(fresh.id))
    fireEvent.change(policySelect(), { target: { value: summary(6).id } })
    fireEvent.change(policySelect(), { target: { value: fresh.id } })
    const before = api.mock.calls.length
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(within(dialog).getByText('Policy revision').nextElementSibling?.textContent).toBe('1')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect(api.mock.calls.slice(before, before + 2).map(([id]) => id)).toEqual(['listAdminIdentityPolicies', 'attachReviewedAdminIdentityPolicy'])
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: fresh.id, expected_policy_revision: 1 })
  })

  it('a manual pick back to the extra found option (not on the option page) uses the found summary', async () => {
    setup()
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.change(policySelect(), { target: { value: summary(6).id } })
    fireEvent.change(policySelect(), { target: { value: wanted.id } })
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: wanted.id, expected_policy_revision: wanted.revision })
  })

  it('a manual choice after a find still reviews with the option page revision', async () => {
    setup()
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.change(policySelect(), { target: { value: summary(6).id } })
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: summary(6).id, expected_policy_revision: 1 })
  })

  it('US1-2: does not select a found policy that is in the displayed attachments and says it is already attached', async () => {
    setup({ attachments: [asAttachment(attachedOnPage1), asAttachment(wanted)] })
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find(wantedName)
    await waitFor(() => expect(status().textContent).toBe(ALREADY))
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames()).not.toContain(`${wantedName} (chosen)`)
    expect(api.mock.calls.filter(([id]) => id === 'listAdminIdentityPolicies')).toHaveLength(1)
  })

  it('a fresh review read that already lists the selected policy blocks the attach and opens no confirmation', async () => {
    let fresh = false
    setup({ override: (id, input) => id === 'listAdminIdentityPolicies' && fresh ? Promise.resolve({ credential_id: input!.parameters!.path!.credential_id, credential_revision: 9, impact_token: 'a'.repeat(64), items: [asAttachment(attachedOnPage1), asAttachment(wanted)], next_after_id: null, default_page_size: 100, max_page_size: 200 }) : undefined })
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(status().textContent).toBe(FOUND))
    fresh = true
    fireEvent.click(reviewButton())
    expect((await screen.findByRole('alert')).textContent).toContain('already attached')
    expect(screen.queryByRole('dialog', { name: 'Confirm: attach policy' })).toBeNull()
    expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(false)
  })

  it('US1-3: a missing name is reported as not found and the picker value and page stay', async () => {
    setup()
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find('missing-policy')
    await waitFor(() => expect(status().textContent).toBe(NOT_FOUND('missing-policy')))
    expect(policySelect().value).toBe(summary(5).id)
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-4: an invalid value sends nothing and shows the rule', async () => {
    setup()
    await chooseIdentity()
    const before = api.mock.calls.length
    find('not a name')
    expect(status().textContent).toBe(INVALID)
    expect(finder().getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Exact name: 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).')).toBeTruthy()
    expect(api.mock.calls.length).toBe(before)
  })

  it.each([
    ['403', () => new ApiError(403, 'The request was denied. Your session will be verified.')],
    ['500', () => new ApiError(500, 'The control service could not complete the request.')],
    ['network', () => new ApiError(0, 'The control service could not be reached.', null, 'transport')],
    ['invalid response', () => new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')],
  ])('US1-6: a %s failure stays in the finder; the picker value stays; retry works', async (_, failure) => {
    let failures = 1
    setup({ override: operationId => operationId === 'getPolicy' && failures-- > 0 ? Promise.reject(failure()) : undefined })
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    find(wantedName)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(failure().message)
    expect(finder().closest('.exact-finder')!.contains(alert)).toBe(true)
    expect(policySelect().value).toBe(summary(5).id)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry lookup' }))
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('US1-7: a second submit aborts the first lookup and only the second result is selected', async () => {
    const first = deferred<unknown>()
    let firstSignal: AbortSignal | undefined
    setup({ override: (operationId, input) => operationId === 'getPolicy' && input?.parameters?.path?.name === wantedName && !firstSignal ? (firstSignal = input.signal, first.promise) : undefined })
    await chooseIdentity()
    find(wantedName)
    find(summary(5).name)
    expect(firstSignal?.aborted).toBe(true)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    first.resolve(policyResponse())
    await settle()
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames()).not.toContain(`${wantedName} (chosen)`)
  })

  it('US1-7: changing the identity aborts a pending lookup, drops its result and clears the finder', async () => {
    const first = deferred<unknown>()
    let signal: AbortSignal | undefined
    setup({ override: (operationId, input) => operationId === 'getPolicy' ? (signal = input?.signal, first.promise) : undefined })
    await chooseIdentity()
    find(wantedName)
    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identityB.credential_id } })
    expect(signal?.aborted).toBe(true)
    first.resolve(policyResponse())
    await settle()
    expect(policySelect().value).toBe('')
    expect(finder().value).toBe('')
    expect(status().textContent).toBe('')
    expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy')).toHaveLength(0)
  })

  it.each(['getPolicy', 'getAdminPolicy'])('a page change while the find waits on %s drops its late result; the manual choice on the new page is reviewed and attached', async phase => {
    const late = deferred<unknown>()
    let signal: AbortSignal | undefined
    setup({ override: (operationId, input) => operationId === phase ? (signal = input?.signal, late.promise) : undefined })
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(signal).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    expect(signal?.aborted).toBe(true)
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(status().textContent).toBe('')
    const manual = summary(105)
    fireEvent.change(policySelect(), { target: { value: manual.id } })
    late.resolve(phase === 'getPolicy' ? policyResponse() : policyDetail())
    await settle()
    expect(policySelect().value).toBe(manual.id)
    expect(optionNames()).not.toContain(`${wantedName} (chosen)`)
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(dialog.textContent).toContain(manual.name)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: manual.id, expected_policy_revision: manual.revision })
    if (phase === 'getPolicy') expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy')).toHaveLength(0)
  })

  it('keeps the found choice, visible as "(chosen)", when the option page changes, with at most one detail read (009 T008)', async () => {
    setup()
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(policySelect().value).toBe(wanted.id)
    expect(optionNames()).toContain(`${wantedName} (chosen)`)
    expect(reviewButton().disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Previous policy options page' }))
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(policySelect().value).toBe(wanted.id)
    expect(api.mock.calls.filter(([id]) => id === 'getAdminPolicy')).toHaveLength(1)
  })
})

describe('IdentityPolicies attach picker: honest option paging', () => {
  it('US2-1: states range, order and more; the first option does not claim completeness; pager names say options page', async () => {
    setup()
    await chooseIdentity()
    expect(screen.getByText(RANGE_FIRST)).toBeTruthy()
    expect(optionNames()[0]).toBe('Select policy (this page)')
    expect(screen.getByRole('button', { name: 'Previous policy options page' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Next policy options page' })).toHaveProperty('disabled', false)
  })

  it('US2-1 and US2-2: middle page range, then the last page without "More on the next page"', async () => {
    setup()
    await chooseIdentity()
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    expect(await screen.findByText('Policies 101–200, ordered by id (not by name). More on the next page.')).toBeTruthy()
    for (let page = 3; page <= 7; page += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
      await screen.findByText(`Policy option page ${page}`)
      await screen.findByRole('option', { name: summary((page - 1) * 100 + 1).name })
    }
    expect(await screen.findByText('Policies 601–640, ordered by id (not by name).')).toBeTruthy()
    expect(screen.queryByText(/More on the next page/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Next policy options page' })).toHaveProperty('disabled', true)
    expect(api.mock.calls.filter(([id]) => id === 'listAdminPolicies').map(([, input]) => input?.parameters?.query?.after_id)).toEqual([undefined, cursorFor(2), cursorFor(3), cursorFor(4), cursorFor(5), cursorFor(6), cursorFor(7)])
  })

  it('US2-4: shows no range from stale data while the next option page loads', async () => {
    const second = deferred<unknown>()
    setup({ override: (operationId, input) => operationId === 'listAdminPolicies' && input?.parameters?.query?.after_id ? second.promise : undefined })
    await chooseIdentity()
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByText('Policy option page 2')
    expect(screen.queryByText(/^Policies \d/)).toBeNull()
    second.resolve(policyPage(cursorFor(2)!))
    expect(await screen.findByText('Policies 101–200, ordered by id (not by name). More on the next page.')).toBeTruthy()
  })
})

describe('IdentityPolicies attach picker: kept choice (009 PR 3 review)', () => {
  it('P2-1 (same class): a kept choice that the latest attachment page shows as attached is not offered, not reviewable and sends nothing', async () => {
    let attachments = [asAttachment(attachedOnPage1)]
    setup({ override: operationId => operationId === 'listAdminIdentityPolicies' ? Promise.resolve({ credential_id: identityA.credential_id, credential_revision: 9, impact_token: 'a'.repeat(64), items: attachments, next_after_id: null, default_page_size: 100, max_page_size: 200 }) : undefined })
    await chooseIdentity()
    find(wantedName)
    await waitFor(() => expect(policySelect().value).toBe(wanted.id))
    attachments = [asAttachment(attachedOnPage1), asAttachment(wanted)]
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(optionNames().some(name => name?.includes(wantedName))).toBe(false))
    expect(policySelect().value).toBe('')
    expect(reviewButton().disabled).toBe(true)
    expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(false)
  })

  it('P2-2: the latest explicit choice of the same id wins over the earlier lookup (other revision), and the review and the request match', async () => {
    const lookedUp = summary(5, { revision: 3 })
    setup({ override: (operationId, input) => operationId === 'getPolicy' && input?.parameters?.path?.name === summary(5).name ? Promise.resolve(policyResponse(lookedUp)) : operationId === 'getAdminPolicy' && input?.parameters?.path?.policy_id === summary(5).id ? Promise.resolve(policyDetail(lookedUp)) : undefined })
    await chooseIdentity()
    find(summary(5).name)
    await waitFor(() => expect(policySelect().value).toBe(summary(5).id))
    fireEvent.change(policySelect(), { target: { value: '' } })
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(dialog.textContent).toContain(`${summary(5).name}Policy revision1`)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: summary(5).id, expected_policy_revision: 1 })
  })

  it('P2-3 (same class): when the options refresh fails the range and "More" hints are hidden and the choice is unchanged', async () => {
    let fail = false
    setup({ override: operationId => operationId === 'listAdminPolicies' && fail ? Promise.reject(new ApiError(500, 'boom')) : undefined })
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fail = true
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await screen.findByText('Managed policy metadata unavailable')
    expect(screen.queryByText(RANGE_FIRST)).toBeNull()
    expect(policySelect().value).toBe(summary(5).id)
  })
})
