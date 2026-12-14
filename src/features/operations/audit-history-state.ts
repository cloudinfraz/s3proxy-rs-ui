// Pure derivation of what the audit history view shows. No request code: the
// caller passes what it received for the CURRENT parameters.

/** The fields of an audit record the history shows. `changes`, `changes_truncated` and `entity_id` are deliberately absent. */
export interface AuditHistoryRow { id: string; created_at: string; entity_type: string; action: string; changed_by: string | null }

export const auditNavigationLimit = 1000

export type AuditHistoryErrorInput = { kind: 'bad-request' | 'unavailable' | 'forbidden' | 'network' | 'invalid-response'; message?: string }

export interface AuditHistoryInput {
  /** 1-based page number of the displayed (or requested) page. */
  page: number
  /** Rows of that page as received; `undefined` while nothing has been received for it. */
  rows: readonly AuditHistoryRow[] | undefined
  /** `next_cursor` received with those rows (null or undefined: no older events). */
  nextCursor: string | null | undefined
  pending: boolean
  error: AuditHistoryErrorInput | null
  /** The request that failed carried a cursor (a 400 then means the cursor can no longer be used). */
  hasCursor?: boolean
  windowActive: boolean
  windowDescription?: string
  maxPages?: number
}

export type AuditHistoryKind =
  | 'loading-first' | 'loading-page' | 'refreshing' | 'rows' | 'end' | 'limit' | 'empty-log' | 'empty-window'
  | 'cursor-invalid' | 'invalid-request' | 'invalid-window' | 'unavailable' | 'forbidden' | 'network' | 'invalid-response'

export interface AuditHistoryState {
  kind: AuditHistoryKind
  /** Text of the single polite status region. */
  status: string
  /** Text of the alert, or null. */
  alert: string | null
  retry: boolean
  showRows: boolean
  canPrevious: boolean
  canNext: boolean
  showBackToNewest: boolean
  showClearWindow: boolean
}

const endText = 'No older events in this view when this page was loaded.'
const limitText = 'Navigation limit reached. Narrow the time window to see older events.'

function count(rows: number) {
  return `${rows} ${rows === 1 ? 'event' : 'events'}`
}

export function deriveAuditHistoryState(input: AuditHistoryInput): AuditHistoryState {
  const state = deriveUngated(input)
  // While any request is in flight no navigation is offered, whatever error or cached rows are still on screen.
  return input.pending ? { ...state, canPrevious: false, canNext: false } : state
}

function deriveUngated(input: AuditHistoryInput): AuditHistoryState {
  const { page, rows, pending, error, windowActive } = input
  const maxPages = input.maxPages ?? auditNavigationLimit
  const hasNext = Boolean(input.nextCursor)
  const limit = hasNext && page >= maxPages
  const later = page > 1
  const base: AuditHistoryState = { kind: 'rows', status: '', alert: null, retry: false, showRows: false, canPrevious: false, canNext: false, showBackToNewest: later, showClearWindow: false }
  const described = (text: string) => input.windowDescription ? `${text} ${input.windowDescription}` : text

  if (error) {
    // Rows are kept next to the alert only when the failure leaves them valid (a failed refresh), never for a rejected or invalid response.
    const keep = rows !== undefined && (error.kind === 'network' || error.kind === 'unavailable')
    const pager = { canPrevious: later && error.kind !== 'forbidden', canNext: keep && hasNext && !limit }
    const rowsStatus = keep ? `Page ${page}, ${count(rows.length)}. Showing the last loaded data; it was not refreshed.` : ''
    const shown = { ...base, ...pager, showRows: keep, status: rowsStatus }
    switch (error.kind) {
      case 'bad-request':
        if (input.hasCursor) return { ...base, kind: 'cursor-invalid', alert: 'This page can no longer be continued.', showBackToNewest: true }
        return windowActive
          ? { ...base, kind: 'invalid-window', alert: 'The server did not accept this time window. Change the window or clear it.', showClearWindow: true, showBackToNewest: false }
          : { ...base, kind: 'invalid-request', alert: 'The audit request was not valid.', showBackToNewest: false }
      case 'unavailable': return { ...shown, kind: 'unavailable', alert: 'Audit history is temporarily unavailable.', retry: true }
      case 'network': return { ...shown, kind: 'network', alert: error.message || 'Audit history could not be loaded.', retry: true }
      case 'forbidden': return { ...base, kind: 'forbidden', alert: 'Access to audit history was denied. Your session is being verified.', showBackToNewest: false }
      case 'invalid-response': return { ...base, kind: 'invalid-response', alert: 'The server response was not valid. No events are shown.', retry: true, canPrevious: later }
    }
  }

  if (rows === undefined) {
    return pending
      ? { ...base, kind: later ? 'loading-page' : 'loading-first', status: later ? `Loading page ${page}...` : 'Loading audit events...' }
      : { ...base, kind: 'loading-first', status: 'Loading audit events...' }
  }
  if (pending) return { ...base, kind: 'refreshing', status: `Refreshing page ${page}...`, showRows: true }

  const pager = { canPrevious: later, canNext: hasNext && !limit }
  if (!rows.length && !hasNext && !later) {
    return windowActive
      ? { ...base, kind: 'empty-window', status: 'No audit events in this time window.', showClearWindow: true }
      : { ...base, kind: 'empty-log', status: 'No audit events have been recorded.' }
  }
  const head = `Page ${page}, ${count(rows.length)}`
  if (limit) return { ...base, ...pager, kind: 'limit', showRows: true, showBackToNewest: true, status: described(`${head}. ${limitText}`) }
  if (!hasNext) return { ...base, ...pager, kind: 'end', showRows: true, status: described(`${head}. ${endText}`) }
  return { ...base, ...pager, kind: 'rows', showRows: true, status: input.windowDescription ? `${head}. ${input.windowDescription}` : head }
}
