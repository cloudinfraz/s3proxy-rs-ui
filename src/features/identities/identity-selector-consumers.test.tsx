// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Schema } from '../../api/control'
import IdentityPolicies from '../policies/IdentityPolicies'
import PolicyDiagnostics from '../policies/PolicyDiagnostics'
import RoleDialog from '../roles/RoleDialog'
import { IdentitySelectorPagination, useIdentitySelectorPage } from './identity-selector'

const operationMocks = vi.hoisted(() => ({ invokeOperation: vi.fn() }))
vi.mock('../../api/operations', () => ({ invokeOperation: operationMocks.invokeOperation }))

type Input = { parameters?: { path?: Record<string, string>; query?: { after_id?: string; limit?: number } } }
const first: Schema['IdentityProjection'] = {
  credential_id: '11111111-1111-4111-8111-111111111111', s3_access_key: 'FIRST', azure_account: 'first',
  access_mode: 'direct', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
  enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0,
}
const second: Schema['IdentityProjection'] = { ...first, credential_id: '22222222-2222-4222-8222-222222222222', s3_access_key: 'SECOND' }
const cursor = '33333333-3333-4333-8333-333333333333'
const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }

function identityPage(input: Input) {
  return input.parameters?.query?.after_id === cursor
    ? { items: [second], next_after_id: null, default_page_size: 100, max_page_size: 200 }
    : { items: [first], next_after_id: cursor, default_page_size: 100, max_page_size: 200 }
}

function mockApi() {
  operationMocks.invokeOperation.mockImplementation(async (operationId: string, input: Input) => {
    if (operationId === 'listIdentityProjectionPage') return identityPage(input)
    if (operationId === 'getIdentityProjection') return input.parameters?.path?.credential_id === first.credential_id ? first : second
    if (operationId === 'listAdminPolicies') return { items: [], next_after_id: null, max_page_size: 100 }
    if (operationId === 'listAdminIdentityPolicies') return { credential_id: first.credential_id, credential_revision: 1, impact_token: 'impact', items: [], next_after_id: null, max_page_size: 100, default_page_size: 100 }
    throw new Error(`Unexpected operation: ${operationId}`)
  })
}

function operations(operationId: string) {
  return operationMocks.invokeOperation.mock.calls.filter(call => call[0] === operationId) as Array<[string, Input]>
}

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>)
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

function expectBoundedCursorWalk(select: HTMLElement) {
  return async () => {
    await screen.findAllByRole('option', { name: 'FIRST' })
    fireEvent.change(select, { target: { value: first.credential_id } })
    expect(operations('listIdentityProjectionPage')).toHaveLength(1)
    expect(operations('listIdentityProjectionPage')[0][1].parameters?.query).toMatchObject({ limit: 100 })
    expect(operations('listIdentityProjectionPage')[0][1].parameters?.query?.after_id).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findAllByRole('option', { name: 'SECOND' })
    expect(operations('listIdentityProjectionPage').map(call => call[1].parameters?.query?.after_id)).toEqual([undefined, cursor])
    expect((select as HTMLSelectElement).value).toBe(first.credential_id)

    fireEvent.click(screen.getByRole('button', { name: 'Previous identity options page' }))
    await screen.findByText('Identity option page 1')
    expect((select as HTMLSelectElement).value).toBe(first.credential_id)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(operations('listIdentityProjectionPage').length).toBeLessThanOrEqual(3)
    expect(operationMocks.invokeOperation.mock.calls.map(call => call[0])).not.toContain('listIdentityProjections')
  }
}

describe('identity selector consumers', () => {
  it('IdentityPolicies walks one bounded page at a time and keeps its selection', async () => {
    mockApi()
    mount(<IdentityPolicies />)
    await expectBoundedCursorWalk(await screen.findByLabelText('Identity'))()
  })

  it('PolicyDiagnostics walks one bounded page at a time and keeps its selection', async () => {
    mockApi()
    mount(<PolicyDiagnostics />)
    await expectBoundedCursorWalk(await screen.findByLabelText('Identity'))()
  })

  it('RoleDialog create walks one bounded page at a time and keeps its selection', async () => {
    mockApi()
    mount(<RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />)
    await expectBoundedCursorWalk(await screen.findByLabelText('Resource owner'))()
  })
})

describe('identity selector consumers: honest paging text (009 T007)', () => {
  const TEXT = 'Identities 1–1, ordered by id (not by access key). More on the next page.'
  const firstOption = (select: HTMLElement) => (select as HTMLSelectElement).options[0]?.textContent

  it.each([
    ['IdentityPolicies', <IdentityPolicies />, 'Identity'],
    ['PolicyDiagnostics', <PolicyDiagnostics />, 'Identity'],
    ['RoleDialog create', <RoleDialog operation="create" limits={limits} close={() => {}} changed={() => {}} />, 'Resource owner'],
  ])('%s states range, order and more, and its first option does not claim completeness', async (_name, node, label) => {
    mockApi()
    mount(node)
    const select = await screen.findByLabelText(label)
    expect(await screen.findByText(TEXT)).toBeTruthy()
    expect(firstOption(select)).toMatch(/\(this page\)$/)
    expect(screen.getByRole('button', { name: 'Previous identity options page' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    expect(await screen.findByText('Identities 101–101, ordered by id (not by access key).')).toBeTruthy()
  })
})

describe('identity selector hook cursors', () => {
  function Harness({ mode = null }: { mode?: 'direct' | 'virtual' | null }) {
    const selector = useIdentitySelectorPage(mode, true, '')
    return <><span>{selector.items.map(item => item.s3_access_key).join(',')}</span>
      <IdentitySelectorPagination selector={selector} pending={false} /></>
  }

  it('never follows next_after_id without an explicit action and disables Next on the last page', async () => {
    mockApi()
    mount(<Harness />)
    await screen.findByText('FIRST')
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(operations('listIdentityProjectionPage')).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Previous identity options page' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findByText('SECOND')
    expect((screen.getByRole('button', { name: 'Next identity options page' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(operations('listIdentityProjectionPage')).toHaveLength(2)
  })

  it('goes back to the previous server cursor and never sends an unbounded limit', async () => {
    mockApi()
    mount(<Harness />)
    await screen.findByText('FIRST')
    fireEvent.click(screen.getByRole('button', { name: 'Next identity options page' }))
    await screen.findByText('SECOND')
    fireEvent.click(screen.getByRole('button', { name: 'Previous identity options page' }))
    await waitFor(() => expect(screen.getByText('Identity option page 1')).toBeTruthy())
    await screen.findByText('FIRST')
    for (const [, input] of operations('listIdentityProjectionPage')) expect(input.parameters?.query?.limit).toBe(100)
  })
})
