import { describe, expect, it } from 'vitest'
import { deriveAuditHistoryState, type AuditHistoryInput } from './audit-history-state'

const row = (index: number) => ({ id: `id-${index}`, created_at: '2026-09-07T10:00:00Z', entity_type: 'policy', action: `a-${index}`, changed_by: null })
const rows = (count: number) => Array.from({ length: count }, (_, index) => row(index))
const base: AuditHistoryInput = { page: 1, rows: rows(50), nextCursor: 'c2', pending: false, error: null, windowActive: false }
const derive = (input: Partial<AuditHistoryInput>) => deriveAuditHistoryState({ ...base, ...input })

describe('deriveAuditHistoryState', () => {
  it('announces "Page n, k events" with no total, and enables Next only with a cursor', () => {
    expect(derive({})).toMatchObject({ kind: 'rows', status: 'Page 1, 50 events', showRows: true, canNext: true, canPrevious: false, showBackToNewest: false, alert: null })
    expect(derive({ page: 3, rows: rows(1) })).toMatchObject({ status: 'Page 3, 1 event', canPrevious: true, showBackToNewest: true })
    expect(derive({}).status).not.toMatch(/ of |total/i)
  })

  it('says plainly that there are no older events when the cursor is null (never a total)', () => {
    const state = derive({ page: 2, rows: rows(7), nextCursor: null })
    expect(state).toMatchObject({ kind: 'end', canNext: false, canPrevious: true, showRows: true })
    expect(state.status).toBe('Page 2, 7 events. No older events in this view when this page was loaded.')
  })

  it('treats a missing cursor the same as null', () => {
    expect(derive({ nextCursor: undefined }).kind).toBe('end')
  })

  it('reports the navigation limit, disables Next, never shows it as the end', () => {
    const state = derive({ page: 1000, nextCursor: 'c1001' })
    expect(state).toMatchObject({ kind: 'limit', canNext: false, canPrevious: true, showBackToNewest: true })
    expect(state.status).toBe('Page 1000, 50 events. Navigation limit reached. Narrow the time window to see older events.')
    expect(state.status).not.toContain('No older events')
    expect(derive({ page: 999, nextCursor: 'c' }).canNext).toBe(true)
    expect(derive({ page: 5, nextCursor: 'c', maxPages: 5 }).kind).toBe('limit')
    expect(derive({ page: 1000, nextCursor: null }).kind).toBe('end')
  })

  it('distinguishes the empty log from an empty window and never calls an empty page the end of a longer history', () => {
    expect(derive({ rows: [], nextCursor: null })).toMatchObject({ kind: 'empty-log', status: 'No audit events have been recorded.', showRows: false, showClearWindow: false })
    expect(derive({ rows: [], nextCursor: null, windowActive: true })).toMatchObject({ kind: 'empty-window', status: 'No audit events in this time window.', showClearWindow: true })
    expect(derive({ rows: [], nextCursor: 'c2' })).toMatchObject({ kind: 'rows', status: 'Page 1, 0 events', canNext: true })
    expect(derive({ page: 2, rows: [], nextCursor: null }).kind).toBe('end')
  })

  it('has distinct loading texts for the first page, a later page, and a refresh that keeps rows', () => {
    expect(derive({ rows: undefined, pending: true })).toMatchObject({ kind: 'loading-first', status: 'Loading audit events...', showRows: false, canNext: false, canPrevious: false })
    expect(derive({ page: 4, rows: undefined, pending: true })).toMatchObject({ kind: 'loading-page', status: 'Loading page 4...', showRows: false, canNext: false, canPrevious: false, showBackToNewest: true })
    expect(derive({ page: 2, pending: true })).toMatchObject({ kind: 'refreshing', status: 'Refreshing page 2...', showRows: true, canNext: false, canPrevious: false })
  })

  it('disables Previous on page 1 and Back to newest only appears after page 1', () => {
    expect(derive({ page: 1 })).toMatchObject({ canPrevious: false, showBackToNewest: false })
    expect(derive({ page: 2 })).toMatchObject({ canPrevious: true, showBackToNewest: true })
  })

  describe('errors', () => {
    it('400 with a cursor: cannot be continued, Back to newest, no rows, pager off, no automatic jump', () => {
      const state = derive({ page: 3, rows: undefined, error: { kind: 'bad-request' }, hasCursor: true })
      expect(state).toMatchObject({ kind: 'cursor-invalid', showRows: false, canNext: false, canPrevious: false, showBackToNewest: true, retry: false })
      expect(state.alert).toBe('This page can no longer be continued.')
    })
    it('400 without a cursor: invalid request; with an active window: invalid window (no silent fallback)', () => {
      expect(derive({ rows: undefined, error: { kind: 'bad-request' } })).toMatchObject({ kind: 'invalid-request', alert: 'The audit request was not valid.', showRows: false, retry: false, showBackToNewest: false })
      expect(derive({ rows: undefined, error: { kind: 'bad-request' }, windowActive: true })).toMatchObject({ kind: 'invalid-window', alert: 'The server did not accept this time window. Change the window or clear it.', showClearWindow: true })
    })
    it('503: temporarily unavailable with Retry', () => {
      expect(derive({ rows: undefined, error: { kind: 'unavailable' } })).toMatchObject({ kind: 'unavailable', alert: 'Audit history is temporarily unavailable.', retry: true, showRows: false })
    })
    it('network or timeout: the existing message is kept, with Retry', () => {
      expect(derive({ rows: undefined, error: { kind: 'network', message: 'Request timed out' } })).toMatchObject({ kind: 'network', alert: 'Request timed out', retry: true })
      expect(derive({ rows: undefined, error: { kind: 'network' } }).alert).toBe('Audit history could not be loaded.')
    })
    it('403: access denied, session verification takes over, no Retry, pager off', () => {
      expect(derive({ rows: undefined, error: { kind: 'forbidden' } })).toMatchObject({ kind: 'forbidden', alert: 'Access to audit history was denied. Your session is being verified.', retry: false, canNext: false, canPrevious: false })
    })
    it('invalid response: message and no rows, even when rows were passed', () => {
      expect(derive({ error: { kind: 'invalid-response' } })).toMatchObject({ kind: 'invalid-response', alert: 'The server response was not valid. No events are shown.', showRows: false, retry: true, canNext: false })
    })
    it('a failed refresh keeps the last rows, says they are not refreshed, and keeps the pager honest', () => {
      const state = derive({ page: 2, error: { kind: 'network', message: 'boom' } })
      expect(state).toMatchObject({ kind: 'network', showRows: true, alert: 'boom', canNext: true, canPrevious: true })
      expect(state.status).toBe('Page 2, 50 events. Showing the last loaded data; it was not refreshed.')
    })
    it('error states keep a non-empty status only when rows are shown, and Previous only on a later page', () => {
      expect(derive({ page: 2, rows: undefined, error: { kind: 'unavailable' } })).toMatchObject({ canPrevious: true, canNext: false, showBackToNewest: true, status: '' })
      expect(derive({ page: 1, rows: undefined, error: { kind: 'unavailable' } })).toMatchObject({ canPrevious: false })
    })
    it('never shows partial data as complete: error with no rows is not an empty log', () => {
      for (const kind of ['bad-request', 'unavailable', 'network', 'forbidden', 'invalid-response'] as const) {
        expect(derive({ rows: undefined, error: { kind } }).kind).not.toMatch(/^empty|^end$/)
      }
    })
  })

  it.each([
    ['network', { kind: 'network' as const, message: 'boom' }, 'rows'],
    ['unavailable', { kind: 'unavailable' as const }, 'rows'],
    ['network', { kind: 'network' as const }, 'none'],
    ['invalid-response', { kind: 'invalid-response' as const }, 'none'],
    ['unavailable', { kind: 'unavailable' as const }, 'none'],
    ['forbidden', { kind: 'forbidden' as const }, 'none'],
  ])('a retry in flight (%s error retained, cached rows: %s) disables the whole pager and keeps rows and error copy', (_name, error, cached) => {
    const idle = derive({ page: 2, rows: cached === 'rows' ? rows(50) : undefined, error })
    const state = derive({ page: 2, rows: cached === 'rows' ? rows(50) : undefined, error, pending: true })
    expect(state).toMatchObject({ canPrevious: false, canNext: false })
    expect({ kind: state.kind, alert: state.alert, showRows: state.showRows, status: state.status }).toEqual({ kind: idle.kind, alert: idle.alert, showRows: idle.showRows, status: idle.status })
  })

  it('appends the window description to row states so it is announced with the page', () => {
    expect(derive({ windowDescription: 'Showing events from 2026-09-07 10:00 UTC (inclusive).' }).status).toBe('Page 1, 50 events. Showing events from 2026-09-07 10:00 UTC (inclusive).')
    expect(derive({ nextCursor: null, windowDescription: 'Showing all events.' }).status).toBe('Page 1, 50 events. No older events in this view when this page was loaded. Showing all events.')
  })

  it('does not depend on field values beyond ids: counts come from the received rows', () => {
    expect(derive({ rows: rows(3) }).status).toBe('Page 1, 3 events')
  })
})
