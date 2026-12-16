import { useId, useImperativeHandle, useState, type Ref } from 'react'
import { Search } from 'lucide-react'
import { ErrorBanner } from '../../components/control'
import { useExactLookup, type ExactLookupOptions, type ExactLookupState } from './use-exact-lookup'
import './find.css'

export type ExactFinderProps<Item> = ExactLookupOptions<Item> & {
  /** Visible label, for example "Find policy by exact name". */
  label: string
  /** The declared pattern for the native `pattern` attribute (HTML anchors it). Omitted when the contract declares none. */
  pattern?: string
  maxLength: number
  /** The rule in words, always shown under the field. */
  rule: string
  /** Status text when the value fails the rule; nothing is sent. */
  invalidText: string
  /** Status text when the lookup answers "not found" (HTTP 404). */
  notFoundText: (value: string) => string
  className?: string
  /**
   * Set when the finder sits inside another form (a dialog form): it then renders no `<form>` of its own (forms
   * must not nest) and Enter in the field submits the lookup instead of the outer form.
   */
  inForm?: boolean
  /** Lets the consumer cancel an in-flight lookup and drop its result. */
  controlRef?: Ref<ExactFinderControl>
}

export type ExactFinderControl = { cancel: () => void }

function statusText(state: ExactLookupState, invalidText: string, notFoundText: (value: string) => string) {
  switch (state.status) {
    case 'pending': return `Looking up "${state.value}"...`
    case 'found': return state.message
    case 'not-found': return notFoundText(state.value)
    case 'invalid': return invalidText
    default: return ''
  }
}

/**
 * Exact finder (009 B1): label, input with the declared pattern, submit by button or Enter, one polite
 * status region that stays in the DOM, and an error shown for this finder only (with retry).
 * It never requests a list page; the consumer decides what "found" opens or selects.
 */
export function ExactFinder<Item>({ label, pattern, maxLength, rule, invalidText, notFoundText, validate, lookup, onFound, className, inForm, controlRef }: ExactFinderProps<Item>) {
  const [value, setValue] = useState('')
  const { state, submit, cancel } = useExactLookup({ validate, lookup, onFound })
  useImperativeHandle(controlRef, () => ({ cancel }), [cancel])
  const inputId = useId()
  const ruleId = useId()
  const statusId = useId()
  const invalid = state.status === 'invalid'
  const input = <input id={inputId} type="text" value={value} onChange={event => setValue(event.target.value)} onKeyDown={inForm ? event => { if (event.key === 'Enter') { event.preventDefault(); void submit(value) } } : undefined} pattern={pattern} maxLength={maxLength} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={invalid || undefined} aria-describedby={`${ruleId} ${statusId}`} />
  // The error banner's retry button sits outside the form so that it never submits it a second time.
  return <div className={['exact-finder', className].filter(Boolean).join(' ')}>
    {inForm ? <>
      <label htmlFor={inputId}>{label}</label>
      <div className="exact-finder-row">
        {input}
        <button type="button" onClick={() => { void submit(value) }}><Search size={16} aria-hidden="true" />Find</button>
      </div>
    </> : <form noValidate onSubmit={event => { event.preventDefault(); void submit(value) }}>
      <label htmlFor={inputId}>{label}</label>
      <div className="exact-finder-row">
        {input}
        <button type="submit"><Search size={16} aria-hidden="true" />Find</button>
      </div>
    </form>}
    <p id={ruleId} className={invalid ? 'exact-finder-rule invalid' : 'exact-finder-rule'}>{rule}</p>
    <div id={statusId} className="exact-finder-status" aria-live="polite" aria-atomic="true">{statusText(state, invalidText, notFoundText)}</div>
    {state.status === 'failed' && <ErrorBanner error={state.error} retry={() => { void submit(state.value) }} retryLabel="Retry lookup" />}
  </div>
}
