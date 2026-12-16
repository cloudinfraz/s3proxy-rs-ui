// @vitest-environment jsdom
// T010 (009 US4, FR-140..FR-144): the pure selection model and the hook around it.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { addFromPage, clearSelection, emptySelection, pruneSelection, removeItem, retainOnly, selectedValues, toggleItem, useCrossPageSelection } from './use-cross-page-selection'

type Row = { id: string; name: string }
const row = (id: string): Row => ({ id, name: `Name ${id}` })
const withIds = (...ids: string[]) => ids.reduce((selection, id) => toggleItem(selection, id, row(id), 20).selection, emptySelection<Row>())
const ids = (selection: ReturnType<typeof withIds>) => selectedValues(selection).map(value => value.id)

describe('selection model', () => {
  it('keeps selection order, not the order of any page', () => {
    expect(ids(withIds('c', 'a', 'b'))).toEqual(['c', 'a', 'b'])
  })

  it('toggling a selected id removes it and keeps the order of the rest', () => {
    expect(ids(toggleItem(withIds('c', 'a', 'b'), 'a', row('a'), 20).selection)).toEqual(['c', 'b'])
  })

  it('keeps the values shown when each item was selected', () => {
    const selection = toggleItem(emptySelection<Row>(), 'x', { id: 'x', name: 'Shown name' }, 20).selection
    expect(selectedValues(selection)).toEqual([{ id: 'x', name: 'Shown name' }])
  })

  it('refuses a selection beyond the cap and reports it without changing anything', () => {
    const full = Array.from({ length: 20 }, (_, index) => `id${index}`)
    const selection = withIds(...full)
    const result = toggleItem(selection, 'extra', row('extra'), 20)
    expect(result.refused).toBe(true)
    expect(result.selection).toBe(selection)
    // Unchecking is never refused at the cap.
    expect(toggleItem(selection, 'id3', row('id3'), 20).refused).toBe(false)
  })

  it('adds from the page in page order up to the remaining capacity and reports added and remaining on the page', () => {
    const selection = withIds(...Array.from({ length: 18 }, (_, index) => `old${index}`))
    const page = ['p1', 'old0', 'p2', 'p3', 'p4', 'p5'].map(row)
    const result = addFromPage(selection, page, 20)
    expect(ids(result.selection).slice(18)).toEqual(['p1', 'p2'])
    expect(result.added).toBe(2)
    // old0 was already selected; p3, p4 and p5 could not be added.
    expect(result.remainingOnPage).toBe(3)
  })

  it('adding when nothing fits adds nothing and keeps the same selection', () => {
    const selection = withIds(...Array.from({ length: 20 }, (_, index) => `old${index}`))
    const result = addFromPage(selection, [row('p1')], 20)
    expect(result.added).toBe(0)
    expect(result.remainingOnPage).toBe(1)
    expect(result.selection).toBe(selection)
  })

  it('removes one item everywhere and clears all', () => {
    expect(ids(removeItem(withIds('a', 'b', 'c'), 'b'))).toEqual(['a', 'c'])
    expect(ids(clearSelection())).toEqual([])
  })

  it('prunes only the ids the caller names and returns them in selection order', () => {
    const result = pruneSelection(withIds('c', 'a', 'b', 'd'), id => id === 'a' || id === 'c')
    expect(ids(result.selection)).toEqual(['b', 'd'])
    expect(result.removed.map(value => value.id)).toEqual(['c', 'a'])
  })

  it('prune with nothing to remove returns the same selection', () => {
    const selection = withIds('a')
    expect(pruneSelection(selection, () => false).selection).toBe(selection)
  })

  it('retains only the named ids, in selection order', () => {
    expect(ids(retainOnly(withIds('a', 'b', 'c', 'd'), new Set(['d', 'b'])))).toEqual(['b', 'd'])
  })
})

describe('useCrossPageSelection', () => {
  const setup = (scope: string) => renderHook(({ scopeKey }) => useCrossPageSelection<Row>({ keyOf: value => value.id, scopeKey, cap: 20 }), { initialProps: { scopeKey: scope } })

  it('survives re-renders and clears when the scope key changes (view change), and not before', () => {
    const view = setup('all')
    act(() => { view.result.current.toggle(row('a')) })
    act(() => { view.result.current.toggle(row('b')) })
    view.rerender({ scopeKey: 'all' })
    expect(view.result.current.values.map(value => value.id)).toEqual(['a', 'b'])
    view.rerender({ scopeKey: 'unattached' })
    expect(view.result.current.values).toEqual([])
    view.rerender({ scopeKey: 'all' })
    expect(view.result.current.values).toEqual([])
  })

  it('toggle reports a refusal at the cap and has() answers by id', () => {
    const view = setup('all')
    for (let index = 0; index < 20; index += 1) act(() => { view.result.current.toggle(row(`id${index}`)) })
    let refused = false
    act(() => { refused = view.result.current.toggle(row('extra')) })
    expect(refused).toBe(true)
    expect(view.result.current.has('extra')).toBe(false)
    expect(view.result.current.has('id0')).toBe(true)
  })

  it('addFromPage returns the counts for the announcement', () => {
    const view = setup('all')
    let outcome = { added: 0, remainingOnPage: 0 }
    act(() => { outcome = view.result.current.addFromPage(Array.from({ length: 25 }, (_, index) => row(`p${index}`))) })
    expect(outcome).toEqual({ added: 20, remainingOnPage: 5 })
    expect(view.result.current.values).toHaveLength(20)
  })
})
