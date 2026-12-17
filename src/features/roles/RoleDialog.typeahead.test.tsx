// @vitest-environment jsdom
// T014 (#241, 009 US5-4/6/7): typeahead in the role-attach policy picker (`listRolePolicyOptions`). Synthetic data only.
import type { ReactNode } from 'react'
import { configure, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { summary } from '../policies/policy-find.fixtures'
import { api, attachedPolicy, setup } from './role-attach.harness'

configure({ asyncUtilTimeout: 5000 })
vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/query-keys', async importOriginal => ({ ...(await importOriginal<typeof import('../../api/query-keys')>()), invalidateControl: vi.fn() }))
vi.mock('../../components/control', () => ({
  ErrorBanner: ({ error }: { error: Error }) => <div role="alert">{error.message}</div>,
  Modal: ({ title, children }: { title: string; children: ReactNode }) => <section role="dialog" aria-label={title}>{children}</section>,
  DestructiveDialog: ({ title, children }: { title: string; children: ReactNode }) => <section role="alertdialog" aria-label={title}>{children}</section>,
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const LABEL = 'Search policies by name'
const searchCalls = () => api.mock.calls.filter(([id, input]) => id === 'listRolePolicyOptions' && input?.parameters?.query?.name_prefix !== undefined)
const box = () => screen.getByRole('combobox', { name: LABEL }) as HTMLInputElement
const type = (value: string) => { box().focus(); fireEvent.change(box(), { target: { value } }) }
const live = () => box().closest('.search-combobox')!.querySelector('[aria-live]')!.textContent
const matching = (prefix: string, more = false) => (operationId: string, input?: { parameters?: { query?: Record<string, unknown> } }) => {
  if (operationId !== 'listRolePolicyOptions' || input?.parameters?.query?.name_prefix !== prefix) return undefined
  return Promise.resolve({ items: [summary(5), summary(6)].map(({ id, name, revision }) => ({ id, name, revision })), next_after_id: more ? '00000000-0000-4000-8000-000000000050' : null })
}

describe('role attach policy picker: typeahead', () => {
  it('US5-6: sends nothing while the field is empty', async () => {
    setup()
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy'); type('')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(searchCalls()).toEqual([])
  })

  it('US5-4: one request after 300 ms, keyboard choice retained and attached with its revision (MNC-F7), focus stays in the field', async () => {
    const { changed } = setup({ override: matching('policy-000') })
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy-000')
    expect(searchCalls()).toEqual([])
    await waitFor(() => expect(searchCalls()).toHaveLength(1))
    expect(searchCalls()[0][1]?.parameters?.query).toEqual({ limit: 50, name_prefix: 'policy-000' })
    const list = await screen.findByRole('listbox')
    expect(within(list).getAllByRole('option').map(option => option.textContent)).toEqual([summary(5).name, summary(6).name])
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect((screen.getByLabelText('Policy') as HTMLSelectElement).value).toBe(summary(6).id)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(box())
    expect(live()).toBe(`Policy "${summary(6).name}" selected. Review the change.`)
    fireEvent.submit(screen.getByRole('button', { name: 'Review change' }).closest('form')!)
    const dialog = await screen.findByRole('dialog', { name: 'Confirm: Attach policy' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm change' }))
    await waitFor(() => expect(changed).toHaveBeenCalled())
    expect(api.mock.calls.find(([id]) => id === 'attachReviewedRolePolicy')![1]!.body).toEqual({ expected_impact_token: 'impact', change: { policy_id: summary(6).id, expected_policy_revision: 1 } })
    expect(searchCalls()).toHaveLength(1)
  })

  it('does not offer a policy already attached to the role', async () => {
    setup({ override: (operationId, input) => operationId === 'listRolePolicyOptions' && input?.parameters?.query?.name_prefix !== undefined ? Promise.resolve({ items: [attachedPolicy, summary(5)].map(({ id, name, revision }) => ({ id, name, revision })), next_after_id: null }) : undefined })
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy')
    const list = await screen.findByRole('listbox')
    expect(within(list).getAllByRole('option').map(option => option.textContent)).toEqual([summary(5).name])
  })

  it('US5-4: says when more matches exist and never pages beyond the limit', async () => {
    setup({ override: matching('policy', true) })
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy')
    await screen.findByText('More than 50 policies start with "policy". Type more characters.')
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(searchCalls()).toHaveLength(1)
  })

  it('US5-7: a 400 is shown for the search, no options are offered and the field clears', async () => {
    setup({ override: (operationId, input) => operationId === 'listRolePolicyOptions' && input?.parameters?.query?.name_prefix !== undefined ? Promise.reject(new ApiError(400, 'The request is invalid. Review the entered values and try again.')) : undefined })
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy')
    await waitFor(() => expect(live()).toContain('The request is invalid.'))
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(live()).toBe('')
  })

  it('the typeahead is offered only for attach, not for detach', async () => {
    setup({ operation: 'detach' })
    await screen.findByLabelText('Policy')
    expect(screen.queryByRole('combobox', { name: LABEL })).toBeNull()
  })

  it('round 1: the selected hint follows the dropdown and the exact finder; the attached id and revision stay right', async () => {
    setup({ override: matching('policy-000') })
    await screen.findByRole('option', { name: 'policy-0001' })
    type('policy-000')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    const select = screen.getByLabelText('Policy') as HTMLSelectElement
    expect(live()).toBe(`Policy "${summary(5).name}" selected. Review the change.`)
    fireEvent.change(select, { target: { value: summary(7).id } })
    expect(live()).toBe('')
    fireEvent.change(select, { target: { value: '' } })
    expect(live()).toBe('')
    fireEvent.change(select, { target: { value: summary(5).id } })
    expect(live()).toBe(`Policy "${summary(5).name}" selected. Review the change.`)
    fireEvent.change(select, { target: { value: summary(7).id } })
    const finder = screen.getByLabelText('Find policy by exact name')
    fireEvent.change(finder, { target: { value: summary(5).name } })
    fireEvent.submit(finder.closest('form')!)
    await screen.findByText(`Policy "${summary(5).name}" found and selected. Review the change.`)
    expect(select.value).toBe(summary(5).id)
    expect(live()).toBe('')
    // And back: a typeahead choice drops the finder's status.
    type('policy-000')
    await screen.findByRole('listbox')
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.queryByText(/found and selected/)).toBeNull()
    expect(select.value).toBe(summary(6).id)
  })
})
