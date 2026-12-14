import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { DataTable, ErrorBanner } from '../../components/control'
import { deriveAuditHistoryState, type AuditHistoryInput } from './audit-history-state'

type PagerButton = 'previous' | 'next' | 'back'

/**
 * Presentational audit history: toolbar slots, one stable polite status
 * region, an alert region, the records table and the pager. It sends no
 * request and renders only id, time, entity type, action and actor.
 */
export default function AuditHistoryView({ input, pageSizeControl, windowControl, onPrevious, onNext, onBackToNewest, onRetry, onClearWindow }: {
  input: AuditHistoryInput
  pageSizeControl?: ReactNode
  windowControl?: ReactNode
  onPrevious: () => void
  onNext: () => void
  onBackToNewest: () => void
  onRetry: () => void
  onClearWindow?: () => void
}) {
  const state = deriveAuditHistoryState(input)
  const statusRegion = useRef<HTMLDivElement>(null)
  const buttons = { previous: useRef<HTMLButtonElement>(null), next: useRef<HTMLButtonElement>(null), back: useRef<HTMLButtonElement>(null) }
  const activated = useRef<PagerButton | null>(null)
  const parked = useRef(false)

  // Focus rules: it stays on the activated pager button; when that button is disabled or gone it moves to the
  // other pager button, else the status region (and returns once the button is usable again). Never the body.
  useLayoutEffect(() => {
    const active = document.activeElement
    const focused = active instanceof HTMLElement ? active : null
    if (parked.current && focused !== statusRegion.current) parked.current = false
    const name = activated.current
    if (!name) return
    const usable = (target: PagerButton) => { const element = buttons[target].current; return Boolean(element && !element.disabled) }
    if (parked.current && usable(name)) {
      buttons[name].current?.focus()
      parked.current = false
      return
    }
    const lost = !focused || focused === document.body || (focused instanceof HTMLButtonElement && focused.disabled)
    if (!lost) return
    const order: PagerButton[] = [name, ...(['previous', 'next', 'back'] as const).filter(other => other !== name)]
    const target = order.find(usable)
    if (target) { buttons[target].current?.focus(); parked.current = false } else { statusRegion.current?.focus(); parked.current = true }
  })

  const press = (name: PagerButton, action: () => void) => () => { activated.current = name; action() }

  return <div className="audit-history">
    <div className="operations-toolbar">{windowControl}{pageSizeControl}</div>
    <div ref={statusRegion} role="status" aria-live="polite" aria-atomic="true" tabIndex={-1} className="audit-status">{state.status}</div>
    <div data-testid="audit-alerts">
      {state.alert && <ErrorBanner error={new Error(state.alert)} retry={state.retry ? onRetry : undefined} />}
      {state.showClearWindow && onClearWindow && <button type="button" onClick={onClearWindow}>Clear time window</button>}
    </div>
    {state.showRows && input.rows && input.rows.length > 0 && <DataTable rows={input.rows} rowKey={row => row.id} columns={[
      { label: 'Time', value: row => row.created_at }, { label: 'Entity', value: row => row.entity_type },
      { label: 'Action', value: row => row.action }, { label: 'Actor', value: row => row.changed_by ?? '-' },
    ]} />}
    <nav className="pagination" aria-label="Audit pages">
      <button ref={buttons.previous} type="button" className="icon-button" title="Previous page" aria-label="Previous page" disabled={!state.canPrevious} onClick={press('previous', onPrevious)}><ChevronLeft size={18} /></button>
      <span>Page {input.page}</span>
      <button ref={buttons.next} type="button" className="icon-button" title="Next page" aria-label="Next page" disabled={!state.canNext} onClick={press('next', onNext)}><ChevronRight size={18} /></button>
      {state.showBackToNewest && <button ref={buttons.back} type="button" disabled={input.pending} onClick={press('back', onBackToNewest)}>Back to newest</button>}
    </nav>
  </div>
}
