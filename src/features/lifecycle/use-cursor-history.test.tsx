// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useCursorHistory } from './use-cursor-history'

function setup(initial: { resetKey?: string; maxPages?: number } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook((props: { resetKey?: string; maxPages?: number }) => useCursorHistory(props), { wrapper, initialProps: initial })
}

afterEach(cleanup)

describe('useCursorHistory', () => {
  it('starts on the first page with a null cursor', () => {
    const { result } = setup()
    expect(result.current).toMatchObject({ cursor: null, page: 1, canPrevious: false })
  })

  it('advances only to the server-supplied cursor and walks back one page at a time', () => {
    const { result } = setup()
    act(() => { expect(result.current.advance('c2')).toBe(true) })
    act(() => { expect(result.current.advance('c3')).toBe(true) })
    expect(result.current).toMatchObject({ cursor: 'c3', page: 3, canPrevious: true })
    act(() => result.current.previous())
    expect(result.current.cursor).toBe('c2')
    act(() => result.current.previous())
    act(() => result.current.previous())
    expect(result.current).toMatchObject({ cursor: null, page: 1 })
  })

  it.each([null, undefined, ''])('refuses an absent cursor %s (no guessing, no traversal)', absent => {
    const { result } = setup()
    act(() => { expect(result.current.advance(absent)).toBe(false) })
    expect(result.current.page).toBe(1)
  })

  it('refuses a cursor that repeats the current or an earlier page (loop)', () => {
    const { result } = setup()
    act(() => { result.current.advance('c2') })
    act(() => { expect(result.current.advance('c2')).toBe(false) })
    act(() => { result.current.advance('c3') })
    act(() => { expect(result.current.advance('c2')).toBe(false) })
    expect(result.current.page).toBe(3)
  })

  it('bounds history depth', () => {
    const { result } = setup({ maxPages: 2 })
    act(() => { expect(result.current.advance('c2')).toBe(true) })
    act(() => { expect(result.current.advance('c3')).toBe(false) })
    expect(result.current.page).toBe(2)
  })

  it('reset returns to the first page', () => {
    const { result } = setup()
    act(() => { result.current.advance('c2') })
    act(() => result.current.reset())
    expect(result.current).toMatchObject({ cursor: null, page: 1 })
  })

  it('resets when the filter key changes, including A -> B -> A, never reusing old cursors', () => {
    const { result, rerender } = setup({ resetKey: 'a' })
    act(() => { result.current.advance('c2') })
    rerender({ resetKey: 'b' })
    expect(result.current).toMatchObject({ cursor: null, page: 1 })
    rerender({ resetKey: 'a' })
    expect(result.current).toMatchObject({ cursor: null, page: 1 })
    act(() => { expect(result.current.advance('c2')).toBe(true) })
  })

  it('keeps history across rerenders with the same key', () => {
    const { result, rerender } = setup({ resetKey: 'a' })
    act(() => { result.current.advance('c2') })
    rerender({ resetKey: 'a' })
    expect(result.current.cursor).toBe('c2')
  })

  it('does not survive unmount: a remounted list starts on the first page', () => {
    const first = setup({ resetKey: 'a' })
    act(() => { first.result.current.advance('c2') })
    first.unmount()
    const second = setup({ resetKey: 'a' })
    expect(second.result.current).toMatchObject({ cursor: null, page: 1, canPrevious: false })
  })

  it('previous on the first page is a no-op', () => {
    const { result } = setup()
    act(() => result.current.previous())
    expect(result.current.page).toBe(1)
  })

  it('canAdvance mirrors exactly what advance would accept', () => {
    const { result } = setup({ maxPages: 2 })
    expect(result.current.canAdvance(null)).toBe(false)
    expect(result.current.canAdvance('')).toBe(false)
    expect(result.current.canAdvance('c2')).toBe(true)
    act(() => { result.current.advance('c2') })
    expect(result.current.canAdvance('c2')).toBe(false)
    expect(result.current.canAdvance('c3')).toBe(false)
  })
})
