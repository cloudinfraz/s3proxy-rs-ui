// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SearchCombobox, type SearchOption } from './search-combobox'

const OPTIONS: SearchOption[] = [
  { id: 'o1', label: 'alpha-one' },
  { id: 'o2', label: 'alpha-two' },
  { id: 'o3', label: 'alpha-three' },
]
type Props = Partial<Parameters<typeof SearchCombobox>[0]>
function setup(props: Props = {}) {
  const onChange = vi.fn()
  const onCommit = vi.fn()
  const onSelect = vi.fn()
  const onClear = vi.fn()
  const view = render(<SearchCombobox label="Search things" value="alp" options={OPTIONS} onChange={onChange} onCommit={onCommit} onSelect={onSelect} onClear={onClear} status="3 matches." {...props} />)
  const input = screen.getByRole('combobox', { name: 'Search things' }) as HTMLInputElement
  return { view, input, onChange, onCommit, onSelect, onClear }
}
const key = (input: HTMLElement, k: string) => fireEvent.keyDown(input, { key: k })
afterEach(cleanup)

describe('SearchCombobox (WAI-ARIA APG combobox with listbox popup)', () => {
  it('exposes combobox semantics and a closed popup until the operator interacts', () => {
    const { input } = setup()
    expect(input.getAttribute('aria-autocomplete')).toBe('list')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.getAttribute('aria-haspopup')).toBe('listbox')
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('opens on ArrowDown, focuses the first option via aria-activedescendant and keeps DOM focus on the input', () => {
    const { input } = setup()
    input.focus()
    key(input, 'ArrowDown')
    const listbox = screen.getByRole('listbox', { name: 'Search things' })
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(listbox.id)
    const options = screen.getAllByRole('option')
    expect(options.map(o => o.textContent)).toEqual(['alpha-one', 'alpha-two', 'alpha-three'])
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id)
    expect(options[0].getAttribute('aria-selected')).toBe('true')
    expect(options[1].getAttribute('aria-selected')).toBeNull()
    expect(document.activeElement).toBe(input)
  })

  it('moves with arrows, wraps at both ends, and ArrowUp opens on the last option', () => {
    const { input } = setup()
    input.focus()
    key(input, 'ArrowUp')
    const options = screen.getAllByRole('option')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[2].id)
    key(input, 'ArrowDown')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id)
    key(input, 'ArrowUp')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[2].id)
    key(input, 'ArrowUp')
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id)
  })

  it('Enter on an active option selects it and closes; Enter without one commits the term', () => {
    const { input, onSelect, onCommit } = setup()
    input.focus()
    key(input, 'Enter')
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
    key(input, 'ArrowDown')
    key(input, 'ArrowDown')
    key(input, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[1])
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(input)
  })

  it('Enter prevents the surrounding form from submitting', () => {
    const submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    render(<form onSubmit={submit}><SearchCombobox label="Inside" value="a" options={OPTIONS} onChange={vi.fn()} onCommit={vi.fn()} onSelect={vi.fn()} onClear={vi.fn()} status="" /></form>)
    const input = screen.getByRole('combobox', { name: 'Inside' })
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
  })

  it('Escape closes the popup first, then clears a non-empty field', () => {
    const { input, onClear } = setup()
    input.focus()
    key(input, 'ArrowDown')
    key(input, 'Escape')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(onClear).not.toHaveBeenCalled()
    key(input, 'Escape')
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('typing reports the value and opens the popup; Home and End stay with the text field', () => {
    const { input, onChange } = setup()
    input.focus()
    fireEvent.change(input, { target: { value: 'alph' } })
    expect(onChange).toHaveBeenCalledWith('alph')
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(fireEvent.keyDown(input, { key: 'Home' })).toBe(true)
    expect(fireEvent.keyDown(input, { key: 'End' })).toBe(true)
  })

  it('click selects an option without moving focus away first; blur closes the popup', () => {
    const { input, onSelect } = setup()
    input.focus()
    key(input, 'ArrowDown')
    const option = screen.getAllByRole('option')[2]
    expect(fireEvent.mouseDown(option)).toBe(false)
    fireEvent.click(option)
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[2])
    key(input, 'ArrowDown')
    fireEvent.blur(input)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('keeps one polite, atomic status region in the DOM and announces the status text; options are not announced', () => {
    const { input, view } = setup({ status: '' })
    const region = document.querySelector('[aria-live="polite"]') as HTMLElement
    expect(region.getAttribute('aria-atomic')).toBe('true')
    expect(region.textContent).toBe('')
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
    view.rerender(<SearchCombobox label="Search things" value="alp" options={OPTIONS} onChange={vi.fn()} onCommit={vi.fn()} onSelect={vi.fn()} onClear={vi.fn()} status="3 matches." />)
    expect(region.textContent).toBe('3 matches.')
    expect(input.getAttribute('aria-describedby')).toContain(region.id)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('with no options the popup stays closed and arrows do nothing', () => {
    const { input } = setup({ options: [] })
    input.focus()
    key(input, 'ArrowDown')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })

  it('resets the active option when the options change', () => {
    const { input, view } = setup()
    input.focus()
    key(input, 'ArrowDown')
    view.rerender(<SearchCombobox label="Search things" value="alph" options={[{ id: 'n1', label: 'new' }]} onChange={vi.fn()} onCommit={vi.fn()} onSelect={vi.fn()} onClear={vi.fn()} status="" />)
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
  })

  it('renders a footer note (for example "type more characters") inside the popup, not as an option', () => {
    const { input } = setup({ note: 'More than 3 things start with "alp". Type more characters.' })
    input.focus()
    key(input, 'ArrowDown')
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(screen.getByText('More than 3 things start with "alp". Type more characters.')).toBeTruthy()
  })

  it('marks the field disabled and read-only states through native attributes', () => {
    const { input } = setup({ disabled: true })
    expect(input.disabled).toBe(true)
  })

  it('P2-1: keeps the popup intent while options are briefly empty and reopens with the next results, but never after Escape or blur', () => {
    const props = { label: 'Search things', onChange: vi.fn(), onCommit: vi.fn(), onSelect: vi.fn(), onClear: vi.fn(), status: '' }
    const { view, input } = setup()
    input.focus()
    fireEvent.change(input, { target: { value: 'alph' } })
    expect(screen.getByRole('listbox')).toBeTruthy()
    view.rerender(<SearchCombobox {...props} value="alph" options={[]} />)
    expect(screen.queryByRole('listbox')).toBeNull()
    view.rerender(<SearchCombobox {...props} value="alph" options={[{ id: 'n1', label: 'new' }]} />)
    expect(screen.getByRole('listbox')).toBeTruthy()
    key(input, 'Escape')
    view.rerender(<SearchCombobox {...props} value="alph" options={[]} />)
    view.rerender(<SearchCombobox {...props} value="alph" options={[{ id: 'n2', label: 'newer' }]} />)
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.change(input, { target: { value: 'alphx' } })
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.blur(input)
    view.rerender(<SearchCombobox {...props} value="alphx" options={[]} />)
    view.rerender(<SearchCombobox {...props} value="alphx" options={[{ id: 'n3', label: 'again' }]} />)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('P2-2: Enter during IME composition neither selects nor commits (isComposing, keyCode 229, composition events)', () => {
    const { input, onSelect, onCommit } = setup()
    input.focus()
    key(input, 'ArrowDown')
    expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })).toBe(true)
    fireEvent.compositionStart(input)
    expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(true)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input)
    key(input, 'Enter')
    expect(onSelect).toHaveBeenCalledWith(OPTIONS[0])
  })

  it('P2-2: arrows and Escape are also ignored while composing', () => {
    const { input, onClear } = setup()
    input.focus()
    fireEvent.compositionStart(input)
    key(input, 'ArrowDown')
    expect(screen.queryByRole('listbox')).toBeNull()
    key(input, 'Escape')
    expect(onClear).not.toHaveBeenCalled()
  })

  it.each(['Home', 'End', 'ArrowLeft', 'ArrowRight'])('P2-3: %s with an active option edits text natively and clears the virtual focus so Enter cannot select it', k => {
    const { input, onSelect, onCommit } = setup()
    input.focus()
    key(input, 'ArrowDown')
    expect(input.getAttribute('aria-activedescendant')).not.toBeNull()
    expect(fireEvent.keyDown(input, { key: k })).toBe(true)
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(screen.getAllByRole('option').some(o => o.getAttribute('aria-selected') === 'true')).toBe(false)
    key(input, 'Enter')
    expect(onSelect).not.toHaveBeenCalled()
    expect(onCommit).toHaveBeenCalledTimes(1)
  })

  it('scrolls the active option into view (nearest) on arrow navigation', () => {
    const scroll = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
    try {
      const { input } = setup()
      input.focus()
      key(input, 'ArrowDown')
      key(input, 'ArrowDown')
      expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' })
      expect(scroll.mock.contexts.at(-1)).toBe(screen.getAllByRole('option')[1])
    } finally { delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView }
  })
})
