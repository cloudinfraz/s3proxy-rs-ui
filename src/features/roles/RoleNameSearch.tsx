import { useId, useRef, type KeyboardEvent, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import { roleSearchLabel, roleSearchMaxLength, roleSearchRule } from './role-search'
import '../find/find.css'

type Props = {
  /** The page's stable focus target when a dialog closes and its opener row is gone. */
  inputRef?: RefObject<HTMLInputElement | null>
  value: string
  onChange: (value: string) => void
  /** Enter: commit the term now. */
  onSubmit: () => void
  onClear: () => void
  invalid: boolean
  /** Polite announcement of the committed search (listed, none, searching, not searched). The region stays in the DOM. */
  status: string
}

/** The search field of the IAM roles page. Presentation only: the term state is `useCommittedTerm` and the request is the page's own query. Enter commits at once (IME composition keeps its Enter); Escape clears. */
export function RoleNameSearch({ inputRef, value, onChange, onSubmit, onClear, invalid, status }: Props) {
  const inputId = useId()
  const ruleId = useId()
  const own = useRef<HTMLInputElement>(null)
  const input = inputRef ?? own
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') { event.preventDefault(); onSubmit() }
    else if (event.key === 'Escape' && value) { event.preventDefault(); onClear() }
  }
  return <div className="exact-finder role-search" role="search" aria-label="Role name prefix search">
    <label htmlFor={inputId}>{roleSearchLabel}</label>
    <div className="exact-finder-row">
      <input ref={input} id={inputId} type="text" value={value} maxLength={roleSearchMaxLength} autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-invalid={invalid || undefined} aria-describedby={ruleId} onChange={event => onChange(event.target.value)} onKeyDown={onKeyDown} />
      <button type="button" onClick={onSubmit}><Search size={16} aria-hidden="true" />Search</button>
      <button type="button" disabled={value === ''} onClick={() => { onClear(); input.current?.focus() }}><X size={16} aria-hidden="true" />Clear search</button>
    </div>
    <p id={ruleId} className={invalid ? 'exact-finder-rule invalid' : 'exact-finder-rule'}>{roleSearchRule}</p>
    <div className="exact-finder-status" aria-live="polite" aria-atomic="true">{status}</div>
  </div>
}
