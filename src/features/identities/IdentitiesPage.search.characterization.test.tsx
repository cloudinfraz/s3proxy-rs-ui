// @vitest-environment jsdom
// T015 (#242), safety net written BEFORE the change: the list behavior that the search must not alter. These tests pass on the
// code as it was before the search existed (see the PR). Page-level: real page and router, only invokeOperation is replaced.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

import { active, backend, checkedKeys, id, identityRow, loaded, renderPage, resetBackend, selectListed } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

const lists = () => backend.of('listIdentityProjectionPage').map(call => call.query)
const goNext = async () => {
  await waitFor(() => expect((screen.getByRole('button', { name: 'Next identity page' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
}

describe('characterization of the identities list without a search term (MNC-F1)', () => {
  it('sends exactly limit, after_id and access_mode for the first page and for the next cursor', async () => {
    backend.page(null, [identityRow(1), active(2)], id(2))
    backend.page(id(2), [identityRow(3)], null)
    renderPage()
    await loaded()
    await goNext()
    await screen.findByText('KEY003')
    expect(lists()).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }, { limit: 100, after_id: id(2), access_mode: undefined }])
    expect(Object.keys(backend.calls.find(call => call.operation === 'listIdentityProjectionPage')!.query!).sort()).toEqual(['access_mode', 'after_id', 'limit'])
  })

  it('offers the exact finder in the All view only, and sends the direct view with access_mode=direct', async () => {
    backend.page(null, [identityRow(1), identityRow(2, { access_mode: 'direct' })], null)
    renderPage()
    await loaded()
    expect(screen.getByRole('textbox', { name: 'Find identity by exact access key' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('View', { selector: 'select' }), { target: { value: 'direct' } })
    await screen.findByRole('heading', { name: 'Direct mappings' })
    expect(screen.queryByRole('textbox', { name: 'Find identity by exact access key' })).toBeNull()
    expect(lists().at(-1)).toEqual({ limit: 100, after_id: undefined, access_mode: 'direct' })
  })

  it('keeps the selection across page changes and keeps the readiness candidate rule', async () => {
    backend.page(null, [identityRow(1), active(2)], id(2))
    backend.page(id(2), [identityRow(3)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    await screen.findByText('Readiness candidate:')
    selectListed()
    await goNext()
    await screen.findByText('KEY003')
    expect(screen.getByRole('button', { name: 'Delete selected (2)' })).toBeTruthy()
    expect(checkedKeys()).toEqual([])
  })
})
