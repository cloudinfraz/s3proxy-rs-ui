// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuditHistoryInput } from './audit-history-state'
import AuditHistoryView from './audit-history-view'

const rows = (count: number) => Array.from({ length: count }, (_, index) => ({
  id: `id-${index}`,
  created_at: `2026-09-07T10:${String(index % 60).padStart(2, '0')}:00.123456Z`,
  entity_type: 'policy',
  entity_id: `secret-entity-${index}`,
  action: `action-${index}`,
  changed_by: index % 2 ? null : 'operator',
  changes: { token: `synthetic-not-for-display-${index}` },
  changes_truncated: true,
}))
const base: AuditHistoryInput = { page: 1, rows: rows(3), nextCursor: 'c2', pending: false, error: null, windowActive: false }

function handlers() {
  return { onPrevious: vi.fn(), onNext: vi.fn(), onBackToNewest: vi.fn(), onRetry: vi.fn(), onClearWindow: vi.fn() }
}
function setup(input: Partial<AuditHistoryInput> = {}, extra: { pageSizeControl?: ReactElement; windowControl?: ReactElement } = {}) {
  const fns = handlers()
  const merged = { ...base, ...input }
  const view = render(<AuditHistoryView input={merged} {...fns} {...extra} />)
  const update = (next: Partial<AuditHistoryInput>) => view.rerender(<AuditHistoryView input={{ ...merged, ...next }} {...fns} {...extra} />)
  return { ...fns, update }
}
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const status = () => screen.getByRole('status')

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, media: '', onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(() => true) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('AuditHistoryView structure', () => {
  it('renders the unchanged columns with created_at verbatim and a null actor as "-"', () => {
    setup()
    expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual(['Time', 'Entity', 'Action', 'Actor'])
    const cells = within(screen.getAllByRole('row')[2]).getAllByRole('cell').map(cell => cell.textContent)
    expect(cells).toEqual(['2026-09-07T10:01:00.123456Z', 'policy', 'action-1', '-'])
  })

  it('never renders changes, changes_truncated or entity_id, and has no links', () => {
    setup({ rows: rows(60) })
    expect(document.body.textContent).not.toContain('synthetic-not-for-display')
    expect(document.body.textContent).not.toContain('secret-entity')
    expect(document.body.textContent).not.toMatch(/truncated/i)
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('has one stable polite status region and an alert container that persist across states', () => {
    const { update } = setup()
    const region = status()
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(screen.getAllByRole('status')).toHaveLength(1)
    update({ rows: undefined, pending: true })
    expect(status()).toBe(region)
    update({ rows: undefined, pending: false, error: { kind: 'unavailable' } })
    expect(status()).toBe(region)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(document.querySelectorAll('[data-testid="audit-alerts"]')).toHaveLength(1)
  })

  it('renders the toolbar slots', () => {
    setup({}, { pageSizeControl: <label>Page size<select /></label>, windowControl: <fieldset aria-label="Window" /> })
    expect(screen.getByLabelText('Page size')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Window' })).toBeTruthy()
  })

  it('puts the pager in a labelled nav with Previous page, Page n (no total) and Next page', () => {
    setup({ page: 2 })
    const nav = screen.getByRole('navigation', { name: 'Audit pages' })
    expect(within(nav).getByRole('button', { name: 'Previous page' })).toBeTruthy()
    expect(within(nav).getByRole('button', { name: 'Next page' })).toBeTruthy()
    expect(within(nav).getByText('Page 2')).toBeTruthy()
    expect(nav.textContent).not.toMatch(/ of \d/)
  })

  it('shows Back to newest on page > 1 only (inside the pager)', () => {
    const { update } = setup({ page: 1 })
    expect(screen.queryByRole('button', { name: 'Back to newest' })).toBeNull()
    update({ page: 2 })
    expect(within(screen.getByRole('navigation', { name: 'Audit pages' })).getByRole('button', { name: 'Back to newest' })).toBeTruthy()
  })

  it('forwards pager actions', () => {
    const { onNext, onPrevious, onBackToNewest } = setup({ page: 2 })
    fireEvent.click(button('Next page'))
    fireEvent.click(button('Previous page'))
    fireEvent.click(button('Back to newest'))
    expect([onNext, onPrevious, onBackToNewest].map(fn => fn.mock.calls.length)).toEqual([1, 1, 1])
  })
})

describe('AuditHistoryView states (text and role)', () => {
  it('rows: polite "Page n, k events"', () => {
    setup({ page: 2, rows: rows(3) })
    expect(status().textContent).toBe('Page 2, 3 events')
  })
  it('end: no older events', () => {
    setup({ page: 2, nextCursor: null })
    expect(status().textContent).toContain('No older events in this view when this page was loaded.')
    expect(button('Next page').disabled).toBe(true)
  })
  it('navigation limit: text, Next disabled, Back to newest', () => {
    setup({ page: 1000, nextCursor: 'c' })
    expect(status().textContent).toContain('Navigation limit reached. Narrow the time window to see older events.')
    expect(button('Next page').disabled).toBe(true)
    expect(button('Back to newest')).toBeTruthy()
  })
  it('loading first page and loading page n: no table, pager disabled, same status region', () => {
    const { update } = setup({ rows: undefined, pending: true })
    expect(status().textContent).toBe('Loading audit events...')
    expect(screen.queryByRole('table')).toBeNull()
    expect(button('Next page').disabled && button('Previous page').disabled).toBe(true)
    update({ page: 3 })
    expect(status().textContent).toBe('Loading page 3...')
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })
  it('pager is disabled while a refresh keeps the rows on screen', () => {
    setup({ page: 2, pending: true })
    expect(screen.getByRole('table')).toBeTruthy()
    expect(button('Next page').disabled).toBe(true)
    expect(button('Previous page').disabled).toBe(true)
  })
  it('empty log and empty window are distinct; only the window offers Clear time window', () => {
    const { update, onClearWindow } = setup({ rows: [], nextCursor: null })
    expect(status().textContent).toBe('No audit events have been recorded.')
    expect(screen.queryByRole('button', { name: 'Clear time window' })).toBeNull()
    update({ windowActive: true })
    expect(status().textContent).toBe('No audit events in this time window.')
    fireEvent.click(button('Clear time window'))
    expect(onClearWindow).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('No records')).toBeNull()
  })

  it.each([
    ['cursor no longer valid', { page: 3, rows: undefined, hasCursor: true, error: { kind: 'bad-request' as const } }, 'This page can no longer be continued.'],
    ['invalid request', { rows: undefined, error: { kind: 'bad-request' as const } }, 'The audit request was not valid.'],
    ['invalid window', { rows: undefined, windowActive: true, error: { kind: 'bad-request' as const } }, 'The server did not accept this time window. Change the window or clear it.'],
    ['unavailable', { rows: undefined, error: { kind: 'unavailable' as const } }, 'Audit history is temporarily unavailable.'],
    ['forbidden', { rows: undefined, error: { kind: 'forbidden' as const } }, 'Access to audit history was denied. Your session is being verified.'],
    ['network', { rows: undefined, error: { kind: 'network' as const } }, 'Audit history could not be loaded.'],
    ['invalid response', { rows: undefined, error: { kind: 'invalid-response' as const } }, 'The server response was not valid. No events are shown.'],
  ])('%s: announced as an alert, no rows', (_name, input, text) => {
    setup(input)
    expect(screen.getByRole('alert').textContent).toContain(text)
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('offers Retry only where retrying can help, and Retry re-requests', () => {
    const { update, onRetry } = setup({ rows: undefined, error: { kind: 'unavailable' } })
    fireEvent.click(button('Retry'))
    expect(onRetry).toHaveBeenCalledTimes(1)
    update({ error: { kind: 'forbidden' } })
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    update({ error: { kind: 'bad-request' } })
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('cursor no longer valid: Back to newest is offered and the pager is otherwise off (no automatic jump)', () => {
    const { onBackToNewest } = setup({ page: 4, rows: undefined, hasCursor: true, error: { kind: 'bad-request' } })
    expect(button('Next page').disabled && button('Previous page').disabled).toBe(true)
    fireEvent.click(button('Back to newest'))
    expect(onBackToNewest).toHaveBeenCalledTimes(1)
  })

  it('keeps the last rows next to the alert when a refresh fails', () => {
    setup({ page: 2, error: { kind: 'network', message: 'refresh failed' } })
    expect(screen.getByRole('alert').textContent).toContain('refresh failed')
    expect(screen.getAllByRole('row')).toHaveLength(4)
    expect(status().textContent).toContain('not refreshed')
  })

  it('exposes the window description in the status region', () => {
    setup({ windowDescription: 'Showing events from 2026-09-07 10:00 UTC (inclusive).' })
    expect(status().textContent).toBe('Page 1, 3 events. Showing events from 2026-09-07 10:00 UTC (inclusive).')
  })
})

describe('AuditHistoryView pending retry with a retained error', () => {
  it.each([
    ['network', { kind: 'network' as const, message: 'refresh failed' }, true],
    ['unavailable', { kind: 'unavailable' as const }, true],
    ['invalid-response', { kind: 'invalid-response' as const }, false],
  ])('%s: every pager control is disabled while the retry is pending; error copy stays', (_name, error, cached) => {
    setup({ page: 2, rows: cached ? rows(3) : undefined, error, pending: true })
    expect(button('Previous page').disabled).toBe(true)
    expect(button('Next page').disabled).toBe(true)
    expect(button('Back to newest').disabled).toBe(true)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('table') !== null).toBe(cached)
  })
})

describe('AuditHistoryView focus', () => {
  it('keeps focus on the activated pager button while it stays enabled', () => {
    const { update } = setup({ page: 2 })
    button('Next page').focus()
    fireEvent.click(button('Next page'))
    update({ page: 3 })
    expect(document.activeElement).toBe(button('Next page'))
  })

  it('moves focus to the status region while pending, then back to the activated button', () => {
    const { update } = setup({ page: 2 })
    button('Next page').focus()
    fireEvent.click(button('Next page'))
    update({ page: 3, rows: undefined, pending: true })
    expect(document.activeElement).toBe(status())
    update({ page: 3, rows: rows(3), pending: false })
    expect(document.activeElement).toBe(button('Next page'))
  })

  it('moves focus to the other pager button when the activated one becomes disabled', () => {
    const { update } = setup({ page: 2 })
    button('Next page').focus()
    fireEvent.click(button('Next page'))
    update({ page: 3, nextCursor: null })
    expect(button('Next page').disabled).toBe(true)
    expect(document.activeElement).toBe(button('Previous page'))
  })

  it('Previous on page 2 lands on page 1: Previous is disabled, focus moves to Next', () => {
    const { update } = setup({ page: 2 })
    button('Previous page').focus()
    fireEvent.click(button('Previous page'))
    update({ page: 1 })
    expect(document.activeElement).toBe(button('Next page'))
  })

  it('moves focus to the status region when no pager button is left enabled', () => {
    const { update } = setup({ page: 2 })
    button('Previous page').focus()
    fireEvent.click(button('Previous page'))
    update({ page: 1, nextCursor: null })
    expect(document.activeElement).toBe(status())
    expect(document.activeElement).not.toBe(document.body)
  })

  it('Back to newest disappears: focus moves to Next, never to the body', () => {
    const { update } = setup({ page: 3 })
    button('Back to newest').focus()
    fireEvent.click(button('Back to newest'))
    update({ page: 1 })
    expect(document.activeElement).toBe(button('Next page'))
  })

  it('does not steal focus from an element the user moved to elsewhere', () => {
    const { update } = setup({ page: 2 }, { pageSizeControl: <select aria-label="Size" /> })
    button('Next page').focus()
    fireEvent.click(button('Next page'))
    const other = screen.getByLabelText('Size')
    other.focus()
    update({ page: 3, rows: undefined, pending: true })
    expect(document.activeElement).toBe(other)
  })

  it('does not move focus on first render or without a pager interaction', () => {
    const { update } = setup({ page: 2 })
    expect(document.activeElement).toBe(document.body)
    update({ page: 2, rows: undefined, pending: true })
    expect(document.activeElement).toBe(document.body)
  })

  it('is fully keyboard operable: every action is a native button in the pager', () => {
    setup({ page: 2 })
    const nav = screen.getByRole('navigation', { name: 'Audit pages' })
    expect(Array.from(nav.querySelectorAll('button')).map(item => item.getAttribute('aria-label') ?? item.textContent)).toEqual(['Previous page', 'Next page', 'Back to newest'])
    expect(Array.from(nav.querySelectorAll('button')).every(item => item.tabIndex === 0)).toBe(true)
  })
})
