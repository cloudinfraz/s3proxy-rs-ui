import { useId, useRef, type KeyboardEvent, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import { mappingSearchLabel, mappingSearchMaxLength, mappingSearchRule } from './mapping-search'
import '../find/find.css'

type Props = {
  value: string
  /** The field, so a dialog whose opener row disappeared can return focus here. */
  inputRef?: RefObject<HTMLInputElement | null>
  onChange: (value: string) => void
  /** Enter: commit the term now. */
  onSubmit: () => void
  onClear: () => void
  invalid: boolean
  /** Polite announcement of the committed search (listed, none, searching, not searched). The region stays in the DOM. */
  status: string
}

/**
 * The search field of Bucket routing. Presentation only: the term state is `useCommittedTerm` and the
 * request is the page's own query. Enter commits at once (IME composition keeps its Enter); Escape clears.
 */
export function MappingSearch({ inputRef, value, onChange, onSubmit, onClear, invalid, status }: Props) {
  const inputId = useId()
  const ruleId = useId()
  const own = useRef<HTMLInputElement>(null)
  const input = inputRef ?? own
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') { event.preventDefault(); onSubmit() }
    else if (event.key === 'Escape' && value) { event.preventDefault(); onClear() }
  }
  return <div className="exact-finder mapping-search" role="search" aria-label="Virtual bucket name prefix search">
    <label htmlFor={inputId}>{mappingSearchLabel}</label>
    <div className="exact-finder-row">
      <input ref={input} id={inputId} type="text" value={value} maxLength={mappingSearchMaxLength} autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-invalid={invalid || undefined} aria-describedby={ruleId} onChange={event => onChange(event.target.value)} onKeyDown={onKeyDown} />
      <button type="button" onClick={onSubmit}><Search size={16} aria-hidden="true" />Search</button>
      <button type="button" disabled={value === ''} onClick={() => { onClear(); input.current?.focus() }}><X size={16} aria-hidden="true" />Clear search</button>
    </div>
    <p id={ruleId} className={invalid ? 'exact-finder-rule invalid' : 'exact-finder-rule'}>{mappingSearchRule}</p>
    <div className="exact-finder-status" aria-live="polite" aria-atomic="true">{status}</div>
  </div>
}
