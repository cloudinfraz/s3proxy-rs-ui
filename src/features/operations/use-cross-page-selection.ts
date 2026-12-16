import { useCallback, useRef, useState } from 'react'
import { batchOperationLimit } from './batch'

/**
 * Cleanup selection that survives page changes (009 FR-140). Items are keyed by id and kept with the values shown
 * when they were selected, in the order they were selected, at most `cap`. The model is pure; the hook owns it.
 * Memory only: nothing here reads or writes a URL, storage or log (FR-145).
 */
export type Selection<T> = { readonly order: readonly string[]; readonly values: ReadonlyMap<string, T> }

export const emptySelection = <T,>(): Selection<T> => ({ order: [], values: new Map() })
export const selectedValues = <T,>(selection: Selection<T>): T[] => selection.order.map(id => selection.values.get(id)!)

/** Selects an unselected item (refused beyond `cap`, nothing changes) or unselects a selected one. */
export function toggleItem<T>(selection: Selection<T>, id: string, value: T, cap: number): { selection: Selection<T>; refused: boolean } {
  if (selection.values.has(id)) return { selection: removeItem(selection, id), refused: false }
  if (selection.order.length >= cap) return { selection, refused: true }
  return { selection: { order: [...selection.order, id], values: new Map(selection.values).set(id, value) }, refused: false }
}

/** Adds the not-yet-selected rows of the displayed page in page order up to the remaining capacity (FR-142). `rows` are the page's candidates in page order. */
export function addFromPage<T>(selection: Selection<T>, rows: readonly T[], cap: number, keyOf: (value: T) => string = value => (value as { id: string }).id): { selection: Selection<T>; added: number; remainingOnPage: number } {
  const fresh = rows.filter(value => !selection.values.has(keyOf(value)))
  const taken = fresh.slice(0, Math.max(0, cap - selection.order.length))
  if (taken.length === 0) return { selection, added: 0, remainingOnPage: fresh.length }
  const values = new Map(selection.values)
  for (const value of taken) values.set(keyOf(value), value)
  return { selection: { order: [...selection.order, ...taken.map(keyOf)], values }, added: taken.length, remainingOnPage: fresh.length - taken.length }
}

export function removeItem<T>(selection: Selection<T>, id: string): Selection<T> {
  if (!selection.values.has(id)) return selection
  const values = new Map(selection.values)
  values.delete(id)
  return { order: selection.order.filter(other => other !== id), values }
}

export const clearSelection = <T,>(): Selection<T> => emptySelection<T>()

/** Removes the ids `shouldRemove` names (the caller names only items it can see on the displayed page); returns them in selection order for the announcement (FR-144). */
export function pruneSelection<T>(selection: Selection<T>, shouldRemove: (id: string) => boolean): { selection: Selection<T>; removed: T[] } {
  const removedIds = selection.order.filter(shouldRemove)
  if (removedIds.length === 0) return { selection, removed: [] }
  const gone = new Set(removedIds)
  return { selection: { order: selection.order.filter(id => !gone.has(id)), values: new Map([...selection.values].filter(([id]) => !gone.has(id))) }, removed: removedIds.map(id => selection.values.get(id)!) }
}

/** After a run: only the named ids stay (failed and needs-verification items), in their selection order. */
export function retainOnly<T>(selection: Selection<T>, keep: ReadonlySet<string>): Selection<T> {
  return pruneSelection(selection, id => !keep.has(id)).selection
}

/**
 * The selection of one cleanup page. A changed `scopeKey` (view, filter or readiness link) clears it; leaving the page
 * unmounts the hook and drops it. Page changes do not touch it.
 */
export function useCrossPageSelection<T,>({ keyOf, scopeKey, cap = batchOperationLimit }: { keyOf: (value: T) => string; scopeKey: string; cap?: number }) {
  const [held, setHeld] = useState<{ scopeKey: string; selection: Selection<T> }>({ scopeKey, selection: emptySelection<T>() })
  // Adjusted during render so a returning scope key (A -> B -> A) never revives the old selection.
  const selection = held.scopeKey === scopeKey ? held.selection : emptySelection<T>()
  if (held.scopeKey !== scopeKey) setHeld({ scopeKey, selection })
  const latest = useRef(selection)
  latest.current = selection
  const update = useCallback((next: Selection<T>) => { latest.current = next; setHeld(current => ({ scopeKey: current.scopeKey, selection: next })) }, [])

  return {
    selection,
    values: selectedValues(selection),
    count: selection.order.length,
    has: (id: string) => selection.values.has(id),
    /** Returns true when the selection was refused because it is full. */
    toggle: (value: T) => {
      const result = toggleItem(latest.current, keyOf(value), value, cap)
      if (result.selection !== latest.current) update(result.selection)
      return result.refused
    },
    addFromPage: (rows: readonly T[]) => {
      const result = addFromPage(latest.current, rows, cap, keyOf)
      if (result.selection !== latest.current) update(result.selection)
      return { added: result.added, remainingOnPage: result.remainingOnPage }
    },
    remove: (id: string) => update(removeItem(latest.current, id)),
    clear: () => update(emptySelection<T>()),
    prune: (shouldRemove: (id: string) => boolean) => {
      const result = pruneSelection(latest.current, shouldRemove)
      if (result.selection !== latest.current) update(result.selection)
      return result.removed
    },
    retain: (keep: ReadonlySet<string>) => update(retainOnly(latest.current, keep)),
  }
}
