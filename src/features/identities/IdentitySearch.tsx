import { useId, useRef, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { identitySearchCoverage, identitySearchFields, type IdentitySearchField } from './identity-search'

/**
 * "Search identities": field choice plus a prefix field. The list under it is the result, so this is a plain labelled
 * field (not a combobox popup). It sends nothing itself: the page puts the committed term into the list query.
 * One polite status region stays in the DOM and carries the label, the no-result, invalid and error messages.
 */
export function IdentitySearchControl({ field, input, status, invalid, setField, setInput, submit, clear }: {
  field: IdentitySearchField
  input: string
  /** Label of the results, or the no-result, invalid, failed and restart message. */
  status: string
  invalid: boolean
  setField: (field: IdentitySearchField) => void
  setInput: (value: string) => void
  submit: () => void
  clear: () => void
}) {
  const base = useId()
  const statusId = `${base}-status`
  const ruleId = `${base}-rule`
  const spec = identitySearchFields[field]
  const inputRef = useRef<HTMLInputElement>(null)
  const empty = () => { clear(); inputRef.current?.focus() }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // IME composition owns Enter and Escape (keyCode 229 covers Safari, which ends composition first).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') { event.preventDefault(); submit() }
    else if (event.key === 'Escape' && input) { event.preventDefault(); clear() }
  }
  return <div className="identity-search" role="search" aria-label="Search identities">
    <div className="identity-search-field">
      <label htmlFor={`${base}-field`}>Search by</label>
      <select id={`${base}-field`} value={field} onChange={event => setField(event.target.value as IdentitySearchField)}>
        {Object.entries(identitySearchFields).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    <div className="identity-search-term">
      <label htmlFor={`${base}-input`}>Search identities</label>
      <div className="identity-search-input">
        <input ref={inputRef} id={`${base}-input`} type="text" value={input} maxLength={spec.maxLength} autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-invalid={invalid || undefined} aria-describedby={`${ruleId} ${statusId}`} onChange={event => setInput(event.target.value)} onKeyDown={onKeyDown} />
        {input !== '' && <button type="button" onClick={empty}><X size={16} aria-hidden="true" />Clear search</button>}
      </div>
    </div>
    <p id={ruleId} className="identity-search-rule">{identitySearchCoverage} {spec.rule}</p>
    <div id={statusId} className="identity-search-status" aria-live="polite" aria-atomic="true">{status}</div>
  </div>
}
