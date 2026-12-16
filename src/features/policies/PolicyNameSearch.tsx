import { useId, useRef, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import { policySearchLabel, policySearchMaxLength, policySearchRule } from './policy-search'
import '../find/find.css'

type Props = {
  value: string
  onChange: (value: string) => void
  /** Enter: commit the term now. */
  onSubmit: () => void
  onClear: () => void
  invalid: boolean
  /** Polite announcement of the committed search (listed, none, searching, not searched). The region stays in the DOM. */
  status: string
}

/**
 * The search field of Managed policies. Presentation only: the term state machine is `useSearchTerm` and the
 * request is the page's own query. Enter commits at once (IME composition keeps its Enter); Escape clears.
 */
export function PolicyNameSearch({ value, onChange, onSubmit, onClear, invalid, status }: Props) {
  const inputId = useId()
  const ruleId = useId()
  const input = useRef<HTMLInputElement>(null)
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') { event.preventDefault(); onSubmit() }
    else if (event.key === 'Escape' && value) { event.preventDefault(); onClear() }
  }
  return <div className="exact-finder policy-search" role="search" aria-label="Name prefix search">
    <label htmlFor={inputId}>{policySearchLabel}</label>
    <div className="exact-finder-row">
      <input ref={input} id={inputId} type="text" value={value} maxLength={policySearchMaxLength} autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-invalid={invalid || undefined} aria-describedby={ruleId} onChange={event => onChange(event.target.value)} onKeyDown={onKeyDown} />
      <button type="button" onClick={onSubmit}><Search size={16} aria-hidden="true" />Search</button>
      <button type="button" disabled={value === ''} onClick={() => { onClear(); input.current?.focus() }}><X size={16} aria-hidden="true" />Clear search</button>
    </div>
    <p id={ruleId} className={invalid ? 'exact-finder-rule invalid' : 'exact-finder-rule'}>{policySearchRule}</p>
    <div className="exact-finder-status" aria-live="polite" aria-atomic="true">{status}</div>
  </div>
}
