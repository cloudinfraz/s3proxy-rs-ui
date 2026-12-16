// @vitest-environment jsdom
// US6 (T016, FR-065, FR-063): when the pinned contract does not declare the filter and the count, the page offers no
// "Unmapped virtual only" option and never sends the parameter or calls the count, also from a stale link.
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('./identity-cleanup-capability', () => ({ identityCleanupCapability: { unmappedFilter: false, serverCount: false } }))

import { backend, identityRow, loaded, renderPage, resetBackend } from './IdentitiesPage.cleanup.fixtures'

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  window.matchMedia = window.matchMedia ?? (((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as never)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it.each(['/', '/?mode=unmapped'])('offers no unmapped view and sends neither the filter nor the count (%s)', async url => {
  backend.page(null, [identityRow(1)], null)
  renderPage(url)
  await loaded()
  const select = screen.getByLabelText('View', { selector: 'select' }) as HTMLSelectElement
  expect(Array.from(select.options).map(option => option.value)).toEqual(['all', 'direct'])
  expect(select.value).toBe('all')
  expect(backend.calls.map(call => call.operation)).not.toContain('getAdminIdentityCleanupSummary')
  expect(backend.of('listIdentityProjectionPage').map(call => call.query)).toEqual([{ limit: 100, after_id: undefined, access_mode: undefined }])
})
