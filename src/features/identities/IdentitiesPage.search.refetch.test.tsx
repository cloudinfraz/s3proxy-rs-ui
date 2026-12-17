// @vitest-environment jsdom
// 009 FR-182: a committed prefix search is never re-sent by a window focus or a reconnect (production query defaults, request log).
import { QueryClient, focusManager, onlineManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { appQueryDefaults } from '../../query-defaults'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))

import { backend, identityRow, loaded, renderPage, resetBackend } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { vi.useRealTimers(); cleanup(); vi.resetAllMocks() })

const lists = () => backend.of('listIdentityProjectionPage').length
const box = () => screen.getByRole('textbox', { name: 'Search identities' }) as HTMLInputElement
const refocus = () => act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
const reconnect = () => act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true) })
const later = () => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11_000 })

describe.each([['access key', 's3_access_key_prefix'], ['Azure account', 'azure_account_prefix']])('search by %s under the production query defaults', (_label, param) => {
  it('sends no extra list request on focus or reconnect after the freshness window; the plain list refetches on focus again', async () => {
    backend.page(null, [identityRow(1), identityRow(3)], null)
    backend.search = () => ({ items: [identityRow(10)], next: null })
    renderPage('/', 0, new QueryClient({ defaultOptions: appQueryDefaults }))
    await loaded()
    if (param === 'azure_account_prefix') fireEvent.change(screen.getByLabelText('Search by', { selector: 'select' }), { target: { value: 'azure_account' } })
    fireEvent.change(box(), { target: { value: 'KEY' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    await screen.findByText('KEY010')
    const sent = lists()
    later()
    await refocus()
    await reconnect()
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)) })
    expect(lists()).toBe(sent)
    fireEvent.change(box(), { target: { value: '' } })
    await waitFor(() => expect(screen.queryByText('KEY010')).toBeNull())
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)) })
    const plain = lists()
    later()
    await refocus()
    await waitFor(() => expect(lists()).toBeGreaterThan(plain), { timeout: 3000 })
  })
})
