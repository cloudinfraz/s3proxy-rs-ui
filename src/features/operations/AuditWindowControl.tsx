import { useId, useRef, useState, type FormEvent } from 'react'
import {
  auditPageSizes, describeWindow, formatUtcInput, parseAuditPageSize, parseCustomWindow, resolvePreset,
  type AuditWindow, type AuditWindowError, type AuditWindowPreset,
} from './audit-window'

type Preset = AuditWindowPreset | 'custom'

const presetLabels: ReadonlyArray<readonly [Preset, string]> = [
  ['all', 'All time'], ['last-hour', 'Last hour'], ['last-24-hours', 'Last 24 hours'], ['last-7-days', 'Last 7 days'], ['custom', 'Custom range'],
]

const messages: Record<Exclude<AuditWindowError, 'link-invalid'>, string> = {
  'from-invalid': 'From must be a UTC date and time as YYYY-MM-DD HH:MM.',
  'before-invalid': 'Before must be a UTC date and time as YYYY-MM-DD HH:MM.',
  order: 'From must be earlier than Before.',
}

interface Draft { key: string; preset: Preset; from: string; before: string; errors: AuditWindowError[] }

function draftFor(window: AuditWindow): Draft {
  return { key: JSON.stringify(window), preset: window.from || window.before ? 'custom' : 'all', from: window.from ? formatUtcInput(window.from) : '', before: window.before ? formatUtcInput(window.before) : '', errors: [] }
}

/**
 * Time window and page size inputs. Presets are resolved to an absolute
 * window only when applied. An invalid draft is never applied: the applied
 * window (`window`) stays as it was and the errors are announced and linked
 * to the fields. All times are UTC.
 */
export default function AuditWindowControl({ window, pageSize, onApply, onPageSizeChange, now = () => new Date(), disabled = false }: {
  window: AuditWindow
  pageSize: number
  onApply: (window: AuditWindow) => void
  onPageSizeChange: (size: number) => void
  now?: () => Date
  disabled?: boolean
}) {
  const id = useId()
  const [draft, setDraft] = useState(() => draftFor(window))
  // The applied window is the source of truth: a change from outside (Back/Forward, Clear) resets the draft.
  const key = JSON.stringify(window)
  const current = draft.key === key ? draft : draftFor(window)
  if (draft.key !== key) setDraft(current)
  const fromInput = useRef<HTMLInputElement>(null)
  const beforeInput = useRef<HTMLInputElement>(null)

  const ids = { hint: `${id}-hint`, from: `${id}-from-error`, before: `${id}-before-error`, order: `${id}-order-error` }
  const has = (error: AuditWindowError) => current.errors.includes(error)
  const fromInvalid = has('from-invalid') || has('order')
  const beforeInvalid = has('before-invalid') || has('order')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (current.preset !== 'custom') {
      setDraft({ ...current, errors: [] })
      onApply(resolvePreset(current.preset, now()))
      return
    }
    const result = parseCustomWindow({ from: current.from, before: current.before })
    if (result.ok) {
      setDraft({ ...current, errors: [] })
      onApply(result.window)
      return
    }
    setDraft({ ...current, errors: result.errors })
    const first = result.errors.includes('before-invalid') && !result.errors.includes('from-invalid') && !result.errors.includes('order') ? beforeInput : fromInput
    first.current?.focus()
  }

  return <div className="audit-window-control">
    <form onSubmit={submit} noValidate>
      <label htmlFor={`${id}-preset`}>Time window</label>
      <select id={`${id}-preset`} disabled={disabled} value={current.preset} onChange={event => setDraft({ ...current, preset: event.target.value as Preset, errors: [] })}>
        {presetLabels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {current.preset === 'custom' && <>
        <label htmlFor={`${id}-from`}>From (UTC, inclusive)</label>
        <input id={`${id}-from`} ref={fromInput} type="text" autoComplete="off" placeholder="YYYY-MM-DD HH:MM" disabled={disabled} value={current.from}
          aria-invalid={fromInvalid ? true : undefined} aria-describedby={`${ids.hint} ${ids.from} ${ids.order}`}
          onChange={event => setDraft({ ...current, from: event.target.value })} />
        <label htmlFor={`${id}-before`}>Before (UTC, exclusive)</label>
        <input id={`${id}-before`} ref={beforeInput} type="text" autoComplete="off" placeholder="YYYY-MM-DD HH:MM" disabled={disabled} value={current.before}
          aria-invalid={beforeInvalid ? true : undefined} aria-describedby={`${ids.hint} ${ids.before} ${ids.order}`}
          onChange={event => setDraft({ ...current, before: event.target.value })} />
      </>}
      <button type="submit" disabled={disabled}>Apply</button>
      {/* The message targets stay in the document in every state so aria-describedby never dangles. */}
      <span id={ids.hint} className="audit-window-hint">Times are UTC. Format YYYY-MM-DD HH:MM.</span>
      <div role="alert" className="audit-window-errors">
        <span id={ids.from}>{has('from-invalid') ? messages['from-invalid'] : ''}</span>
        <span id={ids.before}>{has('before-invalid') ? messages['before-invalid'] : ''}</span>
        <span id={ids.order}>{has('order') ? messages.order : ''}</span>
      </div>
    </form>
    <p className="audit-window-description">{describeWindow(window)}</p>
    <label>Page size
      <select disabled={disabled} value={pageSize} onChange={event => onPageSizeChange(parseAuditPageSize(event.target.value))}>
        {auditPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
      </select>
    </label>
  </div>
}
