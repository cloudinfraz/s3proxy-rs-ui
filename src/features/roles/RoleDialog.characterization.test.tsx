// @vitest-environment jsdom
// T005 (#232) safety net: the role attach flow as it behaves today, rendered with real React Query.
// Passes on the unchanged production code. Synthetic data only.
import type { ReactNode } from 'react'
import { configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { summary } from '../policies/policy-find.fixtures'
import { api, attachedPolicy, roleDetail, setup } from './role-attach.harness'

// Heavy first renders (hundreds of options) can exceed the 1 s default on a busy CI or developer machine.
configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
}))

afterEach(() => { cleanup(); vi.resetAllMocks() })

const policySelect = () => screen.getByLabelText('Policy') as HTMLSelectElement

describe('role attach policy picker (old behavior)', () => {
  it('requests one option page with limit 100, excludes attached policies, and attaches the chosen id and revision', async () => {
    const { changed } = setup()
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(api.mock.calls.filter(([id]) => id === 'listRolePolicyOptions').map(([, input]) => input?.parameters?.query)).toEqual([{ limit: 100, after_id: undefined }])
    expect(within(policySelect()).queryByRole('option', { name: attachedPolicy.name })).toBeNull()
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    expect(dialog.textContent).toContain(summary(5).name)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    const attach = api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')!
    expect(attach[1]).toEqual({ parameters: { path: { role_id: 'role-id' } }, body: { expected_impact_token: 'impact', change: { policy_id: summary(5).id, expected_policy_revision: 1 } } })
  })

  it('pages the options by cursor and keeps the chosen policy as "(chosen)" (009 T008)', async () => {
    setup()
    await screen.findByRole('option', { name: 'policy-0001' })
    fireEvent.change(policySelect(), { target: { value: summary(5).id } })
    fireEvent.click(screen.getByRole('button', { name: 'Next policy options page' }))
    await screen.findByRole('option', { name: 'policy-0101' })
    expect(policySelect().value).toBe(summary(5).id)
    expect(screen.getByText('Policy option page 2')).toBeTruthy()
    const queries = api.mock.calls.filter(([id]) => id === 'listRolePolicyOptions').map(([, input]) => input?.parameters?.query)
    expect(queries).toEqual([{ limit: 100, after_id: undefined }, { limit: 100, after_id: '00000000-0000-4000-8000-000000000100' }])
  })

  it('does not offer a policy that is already attached', async () => {
    setup()
    await screen.findByRole('option', { name: 'policy-0001' })
    expect(roleDetail().policies.map(policy => policy.name)).toContain(attachedPolicy.name)
    expect(within(policySelect()).queryByRole('option', { name: attachedPolicy.name })).toBeNull()
  })
})
