// @vitest-environment jsdom
// T001 (#228): characterization of the identity-attach policy picker on the code before 009 slice 1.
// Rendered page, real React Query, request log of every invokeOperation call. Synthetic data only.
// Already pinned elsewhere and not duplicated here (IdentityPolicies.test.tsx): attached policies are
// excluded from the options, stale reviews are dropped on identity or policy change, reviewed detach,
// identity selection kept across identity pages.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { invokeOperation } from '../../api/operations'
import IdentityPolicies from './IdentityPolicies'
import { cursorFor, policyPage, summary } from './policy-find.fixtures'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  RefreshButton: ({ refresh }: { refresh: () => void }) => <button onClick={refresh}>Refresh</button>,
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, confirmLabel, onConfirm }: { title: string; confirmLabel: string; onConfirm: () => void }) => <section role="alertdialog" aria-label={title}><button onClick={onConfirm}>{confirmLabel}</button></section>,
  DataTable: ({ rows, loading, columns }: { rows: unknown[]; loading: boolean; columns: Array<{ label: string; value: (row: never) => ReactNode }> }) => loading ? <p role="status">Loading...</p> : <div>{rows.map((row, index) => <div key={index}>{columns.map(column => <span key={column.label}>{column.value(row as never)}</span>)}</div>)}</div>,
}))

type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>

const identityA = { credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'IDENTITY_A', azure_account: 'syntheticaccount', access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null, enabled: true, virtual_bucket_count: 0, policy_attachment_count: 1 }
const identityB = { ...identityA, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'IDENTITY_B' }
const attachedOnPage1 = summary(2)
const attachment = { policy_id: attachedOnPage1.id, policy_name: attachedOnPage1.name, policy_revision: attachedOnPage1.revision, attached_at: '2026-01-01T00:00:00Z' }
const attachmentCursor = 'attachment-cursor-2'

function relationshipPage(credentialId: string, afterId: string | undefined) {
  return { credential_id: credentialId, credential_revision: 9, impact_token: 'a'.repeat(64), items: afterId ? [] : [attachment], next_after_id: afterId ? null : attachmentCursor, default_page_size: 100, max_page_size: 200 }
}

function setup() {
  api.mockImplementation(async (operationId, input) => {
    const query = input?.parameters?.query ?? {}
    if (operationId === 'listIdentityProjectionPage') return { items: [identityA, identityB], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    if (operationId === 'listAdminPolicies') return policyPage(query.after_id as string | undefined)
    if (operationId === 'listAdminIdentityPolicies') return relationshipPage(input!.parameters!.path!.credential_id, query.after_id as string | undefined)
    if (operationId === 'attachReviewedAdminIdentityPolicy') return { changed: true, detail: { credential_id: identityA.credential_id, credential_revision: 10, attachments: [], impact_token: 'b'.repeat(64) } }
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><IdentityPolicies /></MemoryRouter></QueryClientProvider>)
}

const calls = (operationId: string) => api.mock.calls.filter(([id]) => id === operationId).map(([, input]) => input)
const policySelect = () => screen.getByLabelText('Managed policy') as HTMLSelectElement
const optionNames = () => within(policySelect()).getAllByRole('option').map(option => option.textContent)
const reviewButton = () => screen.getByRole('button', { name: /Review attachment/ }) as HTMLButtonElement

async function chooseIdentity(credentialId = identityA.credential_id) {
  await screen.findByRole('option', { name: 'IDENTITY_B' })
  fireEvent.change(screen.getByLabelText('Identity'), { target: { value: credentialId } })
  await screen.findByRole('option', { name: 'policy-0001' })
  await screen.findByRole('button', { name: `Detach ${attachedOnPage1.name}` })
}

afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('IdentityPolicies attach picker (characterization, old code)', () => {
  it('offers the current option page minus the displayed attachments, with "Select policy" first and a "Policy option page N" pager', async () => {
    setup()
    await chooseIdentity()
    const names = optionNames()
    expect(names[0]).toBe('Select policy (this page)')
    expect(names).toHaveLength(1 + 100 - 1)
    expect(names).not.toContain(attachedOnPage1.name)
    expect(names[1]).toBe('policy-0001')
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Previous policy options page' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Next policy options page' })).toHaveProperty('disabled', false)
    expect(reviewButton().disabled).toBe(true)
  })

  it('requests only the option page the operator opens, with limit 100 and the server cursor', async () => {
    setup()
    await chooseIdentity()
    expect(calls('listAdminPolicies').map(input => input?.parameters)).toEqual([{ query: { limit: 100, after_id: undefined } }])
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(screen.getByText('Policy option page 2')).toBeTruthy()
    expect(calls('listAdminPolicies').map(input => input?.parameters)).toEqual([{ query: { limit: 100, after_id: undefined } }, { query: { limit: 100, after_id: cursorFor(2) } }])
    fireEvent.click(screen.getByRole('button', { name: 'Previous policy options page' }))
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
  })

  it('enables "Review attachment" for a chosen policy, reviews with listAdminIdentityPolicies (limit 100) and attaches with the chosen id and revision', async () => {
    setup()
    await chooseIdentity()
    const chosen = summary(5, { revision: 1 })
    fireEvent.change(policySelect(), { target: { value: chosen.id } })
    expect(reviewButton().disabled).toBe(false)
    const before = api.mock.calls.length
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(api.mock.calls.slice(before)).toEqual([['listAdminIdentityPolicies', { parameters: { path: { credential_id: identityA.credential_id }, query: { limit: 100 } } }]])
    expect(dialog.textContent).toContain(chosen.name)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(calls('attachReviewedAdminIdentityPolicy')).toHaveLength(1))
    expect(calls('attachReviewedAdminIdentityPolicy')[0]).toEqual({
      parameters: { path: { credential_id: identityA.credential_id } },
      body: { expected_impact_token: 'a'.repeat(64), expected_credential_revision: 9, policy: { policy_id: chosen.id, expected_policy_revision: chosen.revision } },
    })
  })

  it('keeps the chosen policy selected and visible as "(chosen)" while paging the options (009 T008, intentional change 7)', async () => {
    setup()
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    expect(reviewButton().disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(policySelect().value).toBe(summary(5).id)
    expect(optionNames()).toContain(`${summary(5).name} (chosen)`)
    expect(reviewButton().disabled).toBe(false)
    fireEvent.change(policySelect(), { target: { value: summary(105).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Previous policy options page' }))
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(policySelect().value).toBe(summary(105).id)
    expect(optionNames()).toContain(`${summary(105).name} (chosen)`)
    expect(optionNames().some(name => name === `${summary(5).name} (chosen)`)).toBe(false)
    expect(reviewButton().disabled).toBe(false)
    expect(calls('getAdminPolicy')).toHaveLength(0)
  })

  it('reviews and attaches a policy chosen on page 1 after paging away, with its id and revision', async () => {
    setup()
    await chooseIdentity()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    fireEvent.click(reviewButton())
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: attach policy' })
    expect(dialog.textContent).toContain(summary(5).name)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Attach policy' }))
    await waitFor(() => expect(api.mock.calls.some(([id]) => id === 'attachReviewedAdminIdentityPolicy')).toBe(true))
    expect((api.mock.calls.find(([id]) => id === 'attachReviewedAdminIdentityPolicy')![1]!.body as { policy: unknown }).policy).toEqual({ policy_id: summary(5).id, expected_policy_revision: summary(5).revision })
  })

  it('resets the chosen policy, the policy option cursor and the attachment cursor when the identity changes', async () => {
    setup()
    await chooseIdentity()
    fireEvent.click(screen.getByRole('button', { name: 'Next attachment page' }))
    await screen.findByText('Attachment page 2')
    expect(calls('listAdminIdentityPolicies').map(input => input?.parameters)).toContainEqual({ path: { credential_id: identityA.credential_id }, query: { limit: 100, after_id: attachmentCursor } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    fireEvent.change(policySelect(), { target: { value: summary(105).id } })

    fireEvent.change(screen.getByLabelText('Identity'), { target: { value: identityB.credential_id } })
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(screen.getByText('Policy option page 1')).toBeTruthy()
    expect(screen.getByText('Attachment page 1')).toBeTruthy()
    expect(policySelect().value).toBe('')
    expect(reviewButton().disabled).toBe(true)
    await waitFor(() => expect(calls('listAdminIdentityPolicies').map(input => input?.parameters)).toContainEqual({ path: { credential_id: identityB.credential_id }, query: { limit: 100, after_id: undefined } }))
    expect(calls('listAdminIdentityPolicies').some(input => input?.parameters?.path?.credential_id === identityB.credential_id && input.parameters.query?.after_id !== undefined)).toBe(false)
  })

  it('sends no request other than the identity page, the option page and the attachment page before the operator acts', async () => {
    setup()
    await chooseIdentity()
    expect(api.mock.calls.map(([id]) => id).sort()).toEqual(['listAdminIdentityPolicies', 'listAdminPolicies', 'listIdentityProjectionPage'])
  })
})
