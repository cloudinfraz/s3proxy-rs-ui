import { useId, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import './find.css'

export type CompleteListFilterProps<Row> = {
  /** The complete list, already loaded. Only for lists whose operation returns the whole set in one response (FR-125). */
  rows: readonly Row[]
  /** Plural noun for the messages, for example "backends". */
  noun: string
  /** Visible label, for example "Filter backends". */
  label: string
  /** The texts a row is matched on. */
  fields: (row: Row) => readonly (string | null | undefined)[]
  /** Renders the visible rows. Called with every row while no filter is typed, and not at all when nothing matches. */
  children: (visible: readonly Row[]) => ReactNode
}

/**
 * Complete-list filter (009 B5): case-insensitive contains over the loaded rows, "x of y shown", a no-match
 * message, a clear button. It sends no request and keeps the term in memory only. If the list operation ever gains
 * a cursor this component must go (see `src/api/complete-lists-contract.test.ts`).
 */
export function CompleteListFilter<Row>({ rows, noun, label, fields, children }: CompleteListFilterProps<Row>) {
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const statusId = useId()
  const term = value.trim()
  const needle = term.toLowerCase()
  const visible = needle ? rows.filter(row => fields(row).some(field => field?.toLowerCase().includes(needle))) : rows
  const filtering = needle !== ''
  const message = !filtering ? '' : visible.length === 0 ? `No ${noun} match "${term}"` : `${visible.length} of ${rows.length} ${noun} shown`

  function clear() {
    setValue('')
    input.current?.focus()
  }

  // No filter while there is nothing to filter (loading, empty list): the page's own state shows instead.
  if (rows.length === 0) return <>{children(rows)}</>
  return <>
    <div className="complete-list-filter">
      <label>{label}
        <span className="complete-list-filter-row">
          <input ref={input} type="search" value={value} onChange={event => setValue(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && value) { event.preventDefault(); clear() } }} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={statusId} />
          {value && <button type="button" onClick={clear}><X size={16} aria-hidden="true" />Clear filter</button>}
        </span>
      </label>
      <div id={statusId} className="complete-list-filter-status" role="status" aria-live="polite" aria-atomic="true">{message}</div>
    </div>
    {(!filtering || visible.length > 0) && children(visible)}
  </>
}
