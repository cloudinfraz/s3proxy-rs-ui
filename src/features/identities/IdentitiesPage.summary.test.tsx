// @vitest-environment jsdom
// T005 (US2): page-scoped summary, per-run limit, partial-selection notice, announced refusal, other-pages hint.
// Page-level: real page, components, queries and router; only `invokeOperation` is replaced (see the fixtures).
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeOperation } from '../../api/operations'
import { active, backend, checkbox, checkedKeys, deleteSelected, id, identityRow, loaded, renderPage, resetBackend, seedTwentyFiveCandidates, selectListed } from './IdentitiesPage.cleanup.fixtures'

vi.mock('../../api/operations', () => ({ invokeOperation: vi.fn() }))
// 100-row pages re-render on every interaction; coverage instrumentation makes that slow.
vi.setConfig({ testTimeout: 30_000 })

const text = () => document.body.textContent ?? ''
const HINT = 'Other pages may contain more cleanup candidates'
const LIMIT_REACHED = 'Limit of 20 per run reached; the identity was not selected.'
const keyOf = (n: number) => `KEY${String(n).padStart(3, '0')}`

beforeEach(() => {
  resetBackend()
  vi.mocked(invokeOperation).mockImplementation(((operation: string, input: never) => backend.handler(operation, input)) as never)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('identity cleanup page summary', () => {
  it('US2-1: states candidates of total on this page and the per-run limit', async () => {
    backend.page(null, Array.from({ length: 100 }, (_, index) => index < 5 ? identityRow(index + 1) : active(index + 1)), null)
    renderPage()
    expect(await screen.findByText('5 cleanup candidates of 100 identities on this page')).toBeTruthy()
    expect(screen.getByText('Up to 20 per run')).toBeTruthy()
    expect(screen.queryByText(HINT)).toBeNull()
    expect(text()).not.toContain('configuration readiness, which is not on this page')
  })

  it('US2-2: the Direct view shows no summary, limit, hint or notice', async () => {
    backend.page(null, [identityRow(1, { access_mode: 'direct' })], id(100))
    renderPage('/?mode=direct')
    await screen.findByText('KEY001')
    expect(text()).not.toMatch(/cleanup candidates|on this page|Up to 20 per run|Other pages may contain|No cleanup candidates/)
  })

  it('US2-3: 25 candidates: Select listed candidates selects 20 and says how many of how many; the 21st is refused and announced', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    expect(await screen.findByText('25 cleanup candidates of 100 identities on this page')).toBeTruthy()
    expect(text()).not.toContain('selected; select the rest')
    selectListed()
    // 009 FR-141/FR-142 (was "20 of 25 cleanup candidates on this page selected; select the rest after this run").
    expect(screen.queryByText(/cleanup candidates on this page selected; select the rest/)).toBeNull()
    expect(screen.getByText('20 added. 20 of 20 per run selected; 5 more on this page can be selected after this run.')).toBeTruthy()
    expect(screen.getByText('20 selected, limit 20 per run')).toBeTruthy()
    expect(deleteSelected(20)).toBeTruthy()
    expect(text()).not.toContain('reached')
    fireEvent.click(checkbox(keyOf(21)))
    expect(checkbox(keyOf(21)).checked).toBe(false)
    expect(deleteSelected(20)).toBeTruthy()
    const region = screen.getByText(LIMIT_REACHED).closest('[aria-live]')!
    expect(region.getAttribute('aria-live')).toBe('polite')
    for (const control of [checkbox(keyOf(21)), checkbox(keyOf(1)), screen.getByRole('button', { name: 'Select listed candidates on this page' })]) {
      expect((control.getAttribute('aria-describedby') ?? '').split(' ')).toContain(region.id)
    }
    const limitId = checkbox(keyOf(21)).getAttribute('aria-describedby')!.split(' ').find(token => document.getElementById(token)?.textContent === 'Up to 20 per run')
    expect(limitId).toBeTruthy()
    fireEvent.click(checkbox(keyOf(20)))
    expect(text()).not.toContain('Limit of 20 per run reached')
    expect(backend.deletes()).toEqual([])
  })

  it('US2-6: an off-page readiness candidate is stated as included from configuration readiness and is not counted as a page row', async () => {
    backend.page(null, [identityRow(1), active(2)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    expect(await screen.findByText('1 cleanup candidates of 2 identities on this page')).toBeTruthy()
    expect(screen.getByText('Readiness candidate:')).toBeTruthy()
    expect(screen.getByText('Also included: the identity selected from configuration readiness, which is not on this page')).toBeTruthy()
  })

  it('a readiness identity that is on the page is counted once and not described as outside the page', async () => {
    backend.page(null, [identityRow(900, { virtual_bucket_count: 4 }), active(2)], null)
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    expect(await screen.findByText('1 cleanup candidates of 2 identities on this page')).toBeTruthy()
    expect(text()).not.toContain('which is not on this page')
  })

  it('a page without candidates says so, offers no selection and hints at other pages only with a next cursor, never with a number', async () => {
    backend.page(null, [active(1), active(2), identityRow(3, { access_mode: 'direct' })], id(100))
    renderPage()
    expect(await screen.findByText('No cleanup candidates on this page')).toBeTruthy()
    expect(screen.getByText('0 cleanup candidates of 3 identities on this page')).toBeTruthy()
    expect(screen.getByText('Up to 20 per run')).toBeTruthy()
    expect(screen.getByText(HINT).textContent).not.toMatch(/\d/)
    expect(screen.queryByRole('button', { name: 'Select listed candidates on this page' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Select' })).toBeNull()
  })

  it('the last page has no other-pages hint', async () => {
    backend.page(null, [active(1), identityRow(2)], null)
    renderPage()
    await screen.findByText('1 cleanup candidates of 2 identities on this page')
    expect(screen.queryByText(HINT)).toBeNull()
    expect(screen.queryByText('No cleanup candidates on this page')).toBeNull()
  })

  it('shows the hint with candidates when the page has a next cursor', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    expect(await screen.findByText(HINT)).toBeTruthy()
  })

  it('shows no summary numbers while loading or when the list failed without data', async () => {
    vi.mocked(invokeOperation).mockReturnValue(new Promise(() => {}) as never)
    renderPage()
    expect(text()).not.toMatch(/on this page|Up to 20 per run|No cleanup candidates/)
    cleanup()
    vi.mocked(invokeOperation).mockImplementation((async (operation: string) => { if (operation === 'listIdentityProjectionPage') throw new Error('identity list failed'); return {} }) as never)
    renderPage()
    await screen.findByRole('alert')
    expect(text()).not.toMatch(/on this page|Up to 20 per run|No cleanup candidates|Other pages may contain/)
  })

  it('the summary follows the displayed page only and never requests a page the operator did not open', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await screen.findByText('25 cleanup candidates of 100 identities on this page')
    await waitFor(() => expect((screen.getByRole('button', { name: 'Next identity page' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Next identity page' }))
    expect(await screen.findByText('1 cleanup candidates of 2 identities on this page')).toBeTruthy()
    expect(backend.calls.filter(call => call.operation === 'listIdentityProjectionPage').map(call => call.query?.after_id)).toEqual([undefined, id(100)])
  })

  it('limit basis is the still-selectable selection: 19 after a refresh drops one, then 20, then the next is refused', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    selectListed()
    backend.pages.get(null)!.items = backend.pages.get(null)!.items.filter(item => item.s3_access_key !== keyOf(1))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(deleteSelected(19)).toBeTruthy())
    fireEvent.click(checkbox(keyOf(21)))
    expect(checkbox(keyOf(21)).checked).toBe(true)
    expect(deleteSelected(20)).toBeTruthy()
    expect(text()).not.toContain('Limit of 20 per run reached')
    fireEvent.click(checkbox(keyOf(22)))
    expect(checkbox(keyOf(22)).checked).toBe(false)
    expect(screen.getByText(LIMIT_REACHED)).toBeTruthy()
  })

  it('an identity missing during a refresh never reclaims its slot when it returns: the selection never exceeds 20', async () => {
    seedTwentyFiveCandidates()
    const first = identityRow(1)
    renderPage()
    await loaded()
    selectListed()
    backend.pages.get(null)!.items = backend.pages.get(null)!.items.filter(item => item.s3_access_key !== keyOf(1))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(deleteSelected(19)).toBeTruthy())
    fireEvent.click(checkbox(keyOf(21)))
    expect(deleteSelected(20)).toBeTruthy()
    backend.pages.get(null)!.items = [first, ...backend.pages.get(null)!.items]
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: `Select ${keyOf(1)} for cleanup` })).toBeTruthy())
    expect(checkbox(keyOf(1)).checked).toBe(false)
    expect(checkbox(keyOf(21)).checked).toBe(true)
    expect(deleteSelected(20)).toBeTruthy()
    expect(checkedKeys()).toHaveLength(20)
    fireEvent.click(checkbox(keyOf(22)))
    expect(checkbox(keyOf(22)).checked).toBe(false)
    expect(screen.getByText(LIMIT_REACHED)).toBeTruthy()
  })

  it('selection with an off-page readiness candidate still never exceeds 20', async () => {
    seedTwentyFiveCandidates()
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    await loaded()
    selectListed()
    expect(deleteSelected(20)).toBeTruthy()
    fireEvent.click(checkbox(keyOf(21)))
    expect(checkbox(keyOf(21)).checked).toBe(false)
    expect(deleteSelected(20)).toBeTruthy()
  })

  it('keeps the limit text and the polite announcement reachable when a refresh fails and the cached table stays usable', async () => {
    seedTwentyFiveCandidates()
    renderPage()
    await loaded()
    selectListed()
    backend.listFails = true
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('alert')
    fireEvent.click(checkbox(keyOf(21)))
    expect(checkbox(keyOf(21)).checked).toBe(false)
    const message = screen.getByText(LIMIT_REACHED)
    expect(message.closest('[aria-live]')!.getAttribute('aria-live')).toBe('polite')
    for (const control of [checkbox(keyOf(21)), screen.getByRole('button', { name: 'Select listed candidates on this page' })]) {
      const ids = (control.getAttribute('aria-describedby') ?? '').split(' ')
      expect(ids).toHaveLength(control.tagName === 'BUTTON' ? 3 : 2) // the add button also points at its visible hint (FR-142)
      for (const token of ids) expect(document.getElementById(token)).toBeTruthy()
    }
  })

  it('FR-017: only an off-page readiness candidate still gets the empty-state sentence for this page', async () => {
    backend.page(null, [active(1), active(2)], null)
    backend.detail.set(id(900), identityRow(900, { virtual_bucket_count: 2 }))
    renderPage(`/?finding=identity_no_enabled_mapping&credential_id=${id(900)}`)
    expect(await screen.findByText('0 cleanup candidates of 2 identities on this page')).toBeTruthy()
    expect(screen.getByText('No cleanup candidates on this page')).toBeTruthy()
    expect(screen.getByText('Also included: the identity selected from configuration readiness, which is not on this page')).toBeTruthy()
  })
})
