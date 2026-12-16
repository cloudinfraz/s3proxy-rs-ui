// @vitest-environment jsdom
// US5-8 (T015, FR-150): when the pinned contract does not declare the prefix parameters, the page offers no search and sends
// neither parameter; the exact finder of US1 stays.
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('./identity-cleanup-capability', () => ({ identityCleanupCapability: { unmappedFilter: true, serverCount: true, search: false } }))

import { backend, identityRow, loaded, renderPage, resetBackend } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('offers no search, sends no prefix, and keeps the exact finder', async () => {
  backend.page(null, [identityRow(1)], null)
  renderPage()
  await loaded()
  expect(screen.queryByRole('search', { name: 'Search identities' })).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Find identity by exact access key' })).toBeTruthy()
  expect(backend.of('listIdentityProjectionPage').map(call => call.query)).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }])
})
