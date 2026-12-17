// @vitest-environment jsdom
// US5-8 (T016 #243): when the pinned contract does not declare the prefix parameters, an identity picker offers no typeahead
// and sends neither parameter; the exact finder of US1 stays.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
vi.mock('./identity-cleanup-capability', () => ({ identityCleanupCapability: { unmappedFilter: true, serverCount: true, search: false } }))
import IdentityTypeahead from './IdentityTypeahead'

afterEach(() => { cleanup(); vi.resetAllMocks() })

it('renders nothing and sends nothing', () => {
  const { container } = render(<IdentityTypeahead accessMode={null} selectedId="" onChoose={() => {}} />)
  expect(container.innerHTML).toBe('')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(invokeOperation).not.toHaveBeenCalled()
})
