// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchCombobox, type SearchOption } from './search-combobox'
import { useSearchTerm } from './use-search-term'

const CATALOG = ['alpha-one', 'alpha-two', 'beta-one']
function Harness({ search, onSelect }: { search: (term: string, signal: AbortSignal) => Promise<SearchOption[]>; onSelect: (o: SearchOption) => void }) {
  const { input, setInput, submit, clear, state } = useSearchTerm({ search })
  const options = state.status === 'done' ? state.result : []
  const status = state.status === 'pending' ? `Searching for "${state.term}"...` : state.status === 'failed' ? 'Search failed.' : state.status === 'done' ? `${options.length} matches.` : ''
  return <SearchCombobox label="Search synthetic" value={input} options={options} onChange={setInput} onCommit={submit} onSelect={onSelect} onClear={clear} status={status} />
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('search primitive, hook plus combobox with synthetic options', () => {
  it('types, waits 300 ms, announces, arrows to an option, selects with Enter', async () => {
    const search = vi.fn(async (term: string) => CATALOG.filter(n => n.startsWith(term)).map(n => ({ id: n, label: n })))
    const onSelect = vi.fn()
    render(<Harness search={search} onSelect={onSelect} />)
    const input = screen.getByRole('combobox', { name: 'Search synthetic' })
    input.focus()
    fireEvent.change(input, { target: { value: 'alpha' } })
    await tick(299)
    expect(search).not.toHaveBeenCalled()
    await tick(1)
    expect(search).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[aria-live]')!.textContent).toBe('2 matches.')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith({ id: 'alpha-two', label: 'alpha-two' })
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('Escape twice clears the field and sends nothing further', async () => {
    const search = vi.fn(async () => [{ id: 'a', label: 'a' }])
    render(<Harness search={search} onSelect={vi.fn()} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    input.focus()
    fireEvent.change(input, { target: { value: 'a' } })
    await tick(300)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input.value).toBe('')
    await tick(1000)
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('the primitive imports nothing from the API layer and touches no storage or location', () => {
    for (const file of ['use-search-term.ts', 'search-combobox.tsx']) {
      const source = readFileSync(`src/features/find/${file}`, 'utf8')
      expect(source).not.toMatch(/from ['"][./]*\/api|localStorage|sessionStorage|location|history\./)
    }
  })
})
