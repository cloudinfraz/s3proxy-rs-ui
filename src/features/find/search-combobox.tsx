import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import './find.css'

export type SearchOption = { id: string; label: string }

export type SearchComboboxProps = {
  /** Visible label; also names the listbox. */
  label: string
  value: string
  options: readonly SearchOption[]
  onChange: (value: string) => void
  /** Enter with no active option. */
  onCommit: () => void
  onSelect: (option: SearchOption) => void
  /** Escape with the popup already closed. */
  onClear: () => void
  /** Polite announcement (results, none, error, limit). The region stays in the DOM. */
  status: string
  /** Shown inside the popup after the options, for example "Type more characters." Not an option. */
  note?: string
  disabled?: boolean
  maxLength?: number
  className?: string
}

/**
 * Editable combobox with a listbox popup (WAI-ARIA APG, list autocomplete, manual selection). DOM focus
 * stays on the input; the active option is exposed through `aria-activedescendant`. It owns no data and
 * sends no request: the consumer supplies options and reacts to the callbacks.
 */
export function SearchCombobox({ label, value, options, onChange, onCommit, onSelect, onClear, status, note, disabled, maxLength, className }: SearchComboboxProps) {
  const base = useId()
  const inputId = `${base}-input`
  const listId = `${base}-list`
  const statusId = `${base}-status`
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [seen, setSeen] = useState(options)
  if (seen !== options) { setSeen(options); setActive(-1) }
  const hasPopup = options.length > 0 || Boolean(note)
  const expanded = open && hasPopup
  const optionId = (index: number) => `${base}-option-${index}`
  const activeOption = expanded && active >= 0 && active < options.length ? active : -1

  const composing = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  // Keyboard navigation must keep the active option visible in a long, scrolling popup.
  useEffect(() => {
    if (activeOption < 0) return
    const element = list.current?.children[activeOption] as HTMLElement | undefined
    element?.scrollIntoView?.({ block: 'nearest' })
  }, [activeOption])

  function choose(index: number) {
    setOpen(false)
    setActive(-1)
    onSelect(options[index])
  }
  function move(delta: 1 | -1) {
    if (options.length === 0) return
    if (!expanded) { setOpen(true); setActive(delta === 1 ? 0 : options.length - 1); return }
    setActive(current => (current < 0 ? (delta === 1 ? 0 : options.length - 1) : (current + delta + options.length) % options.length))
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // IME composition owns Enter, arrows and Escape (keyCode 229 covers Safari, which ends composition first).
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    switch (event.key) {
      case 'ArrowDown': event.preventDefault(); move(1); break
      case 'ArrowUp': event.preventDefault(); move(-1); break
      case 'Enter':
        event.preventDefault()
        if (activeOption >= 0) choose(activeOption)
        else onCommit()
        break
      case 'Escape':
        if (expanded) { event.preventDefault(); setOpen(false); setActive(-1) }
        else if (value) { event.preventDefault(); onClear() }
        break
      // Native text editing: drop the virtual focus so a later Enter cannot choose a stale option.
      case 'Home': case 'End': case 'ArrowLeft': case 'ArrowRight': setActive(-1); break
      default:
    }
  }

  return <div className={['search-combobox', className].filter(Boolean).join(' ')}>
    <label htmlFor={inputId}>{label}</label>
    <input id={inputId} type="text" role="combobox" value={value} disabled={disabled} maxLength={maxLength}
      data-keeps-escape={expanded || value !== '' ? 'true' : undefined} aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={expanded} aria-controls={expanded ? listId : undefined}
      aria-activedescendant={activeOption >= 0 ? optionId(activeOption) : undefined} aria-describedby={statusId}
      autoComplete="off" autoCapitalize="none" spellCheck={false}
      onChange={event => { setOpen(true); setActive(-1); onChange(event.target.value) }}
      onKeyDown={onKeyDown} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }} onBlur={() => { setOpen(false); setActive(-1) }} />
    {expanded && <div className="search-combobox-popup">
      <ul ref={list} id={listId} role="listbox" aria-label={label}>
        {options.map((option, index) => <li key={option.id} id={optionId(index)} role="option" aria-selected={index === activeOption ? true : undefined}
          className={index === activeOption ? 'active' : undefined} onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>{option.label}</li>)}
      </ul>
      {note && <p className="search-combobox-note">{note}</p>}
    </div>}
    <div id={statusId} className="search-combobox-status" aria-live="polite" aria-atomic="true">{status}</div>
  </div>
}
