import { useEffect, useId, useRef, useState } from 'react'
import './selected-list.css'

export type SelectedItem = { id: string; label: string; onPage: boolean }

/** "N selected, limit L per run" (FR-141). Shared by the policy and identity cleanup pages and their tests. */
export const selectedCountText = (count: number, limit: number) => `${count} selected, limit ${limit} per run`

/**
 * The cleanup selection (FR-141): a polite count, every selected item in selection order with a marker for the ones
 * not on the displayed page, one remove button per item and "Clear selection". It only displays and edits the selection;
 * it never sends a request and never reads an off-page item.
 */
export function SelectedList({ noun, items, limit, remove, clear, disabled }: {
  /** Singular noun of an item, for the button names ("Remove x from selection"). */
  noun: string
  items: readonly SelectedItem[]
  limit: number
  remove: (id: string) => void
  clear: () => void
  /** True while a run is in progress: the selection can no longer be edited. */
  disabled: boolean
}) {
  const headingId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const countRef = useRef<HTMLParagraphElement>(null)
  /** Index of the removed item: the activated button is gone after a removal, so focus moves to its neighbour (or the count). */
  const [focusAt, setFocusAt] = useState<number | null>(null)
  useEffect(() => {
    if (focusAt === null) return
    const buttons = listRef.current?.querySelectorAll('button:not(:disabled)')
    const target = buttons && buttons.length > 0 ? buttons[Math.min(focusAt, buttons.length - 1)] : countRef.current
    ;(target as HTMLElement | null)?.focus()
    setFocusAt(null)
  }, [focusAt, items.length])
  return <section className="selected-list" aria-labelledby={headingId}>
    <h3 id={headingId}>Selected</h3>
    <p ref={countRef} tabIndex={-1} className="selected-count" aria-live="polite" aria-atomic="true">{selectedCountText(items.length, limit)}</p>
    {items.length > 0 && <>
      <ul ref={listRef}>{items.map((item, index) => <li key={item.id}>
        <span className="selected-name">{item.label}</span>
        {!item.onPage && <span className="selected-off-page">not on this page</span>}
        <button type="button" disabled={disabled} aria-label={`Remove ${item.label} from selection`} title={`Remove this ${noun} from the selection`} onClick={() => { remove(item.id); setFocusAt(index) }}>Remove</button>
      </li>)}</ul>
      <button type="button" disabled={disabled} onClick={() => { clear(); setFocusAt(0) }}>Clear selection</button>
    </>}
  </section>
}
