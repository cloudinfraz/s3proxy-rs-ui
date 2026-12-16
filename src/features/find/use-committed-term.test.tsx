// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCommittedTerm } from './use-committed-term'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe('useCommittedTerm', () => {
  it('commits after 300 ms without typing, restarting the wait on every keystroke', async () => {
    const { result } = renderHook(() => useCommittedTerm())
    act(() => result.current.setInput('a'))
    await tick(200)
    act(() => result.current.setInput('ab'))
    await tick(299)
    expect(result.current.committed).toBe('')
    await tick(1)
    expect(result.current.committed).toBe('ab')
    expect(result.current.input).toBe('ab')
  })

  it('commits at once on submit and never again for the timer it replaced', async () => {
    const { result } = renderHook(() => useCommittedTerm())
    act(() => result.current.setInput('ab'))
    act(() => result.current.submit())
    expect(result.current.committed).toBe('ab')
    act(() => result.current.setInput('abc'))
    act(() => result.current.submit())
    await tick(1000)
    expect(result.current.committed).toBe('abc')
  })

  it('commits an empty text at once, cancels a pending term, and keeps the old term while new text waits', async () => {
    const { result } = renderHook(() => useCommittedTerm())
    act(() => result.current.setInput('ab'))
    await tick(300)
    act(() => result.current.setInput('abc'))
    expect(result.current.committed).toBe('ab')
    act(() => result.current.clear())
    expect(result.current.committed).toBe('')
    await tick(1000)
    expect(result.current.committed).toBe('')
  })
})
