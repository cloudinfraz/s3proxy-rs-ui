// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEARCH_DEBOUNCE_MS, useSearchTerm } from './use-search-term'

type Search = (term: string, signal: AbortSignal) => Promise<string[]>
function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<Value>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('useSearchTerm', () => {
  it('debounces 300 ms and searches once with the last term', async () => {
    const search = vi.fn<Search>(async term => [term])
    const { result } = renderHook(() => useSearchTerm({ search }))
    expect(SEARCH_DEBOUNCE_MS).toBe(300)
    act(() => result.current.setInput('a'))
    await tick(200)
    act(() => result.current.setInput('ab'))
    await tick(299)
    expect(search).not.toHaveBeenCalled()
    expect(result.current.state.status).toBe('idle')
    await tick(1)
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0]).toBe('ab')
    expect(result.current.state).toEqual({ status: 'done', term: 'ab', result: ['ab'] })
  })

  it('Enter commits at once, cancels the pending debounce and does not repeat the same term', async () => {
    const search = vi.fn<Search>(async term => [term])
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('abc'))
    await act(async () => { result.current.submit() })
    expect(search).toHaveBeenCalledTimes(1)
    await tick(1000)
    expect(search).toHaveBeenCalledTimes(1)
    await act(async () => { result.current.submit() })
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('an empty term sends no request, aborts the one in flight and returns to idle', async () => {
    const pending = deferred<string[]>()
    let signal!: AbortSignal
    const search = vi.fn<Search>((_term, s) => { signal = s; return pending.promise })
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('abc'))
    await tick(300)
    expect(result.current.state).toEqual({ status: 'pending', term: 'abc' })
    act(() => result.current.setInput(''))
    expect(signal.aborted).toBe(true)
    expect(result.current.state.status).toBe('idle')
    await tick(1000)
    await act(async () => { result.current.submit() })
    expect(search).toHaveBeenCalledTimes(1)
    await act(async () => { pending.resolve(['late']) })
    expect(result.current.state.status).toBe('idle')
  })

  it('a stale result never overwrites the newer term, in either arrival order', async () => {
    const first = deferred<string[]>()
    const second = deferred<string[]>()
    const signals: AbortSignal[] = []
    const search = vi.fn<Search>((term, s) => { signals.push(s); return term === 'a' ? first.promise : second.promise })
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('ab'))
    await tick(300)
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
    await act(async () => { second.resolve(['new']) })
    await act(async () => { first.resolve(['old']) })
    expect(result.current.state).toEqual({ status: 'done', term: 'ab', result: ['new'] })
  })

  it('a stale result arriving first is dropped while the newer term stays pending', async () => {
    const first = deferred<string[]>()
    const second = deferred<string[]>()
    const search = vi.fn<Search>(term => (term === 'a' ? first.promise : second.promise))
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('ab'))
    await tick(300)
    await act(async () => { first.resolve(['old']) })
    expect(result.current.state).toEqual({ status: 'pending', term: 'ab' })
  })

  it('a rejection becomes a failed state for the current term only; Enter retries it; aborts are ignored', async () => {
    const error = new Error('boom')
    const search = vi.fn<Search>().mockRejectedValueOnce(error).mockResolvedValueOnce(['ok'])
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('abc'))
    await tick(300)
    expect(result.current.state).toEqual({ status: 'failed', term: 'abc', error })
    await act(async () => { result.current.submit() })
    expect(search).toHaveBeenCalledTimes(2)
    expect(result.current.state).toEqual({ status: 'done', term: 'abc', result: ['ok'] })
  })

  it('ignores the rejection of a superseded request', async () => {
    const first = deferred<string[]>()
    const search = vi.fn<Search>(term => (term === 'a' ? first.promise : Promise.resolve(['b'])))
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('ab'))
    await tick(300)
    await act(async () => { first.reject(new Error('stale')) })
    expect(result.current.state).toEqual({ status: 'done', term: 'ab', result: ['b'] })
  })

  it('clear empties the input and state; unmount aborts and drops everything', async () => {
    const pending = deferred<string[]>()
    let signal!: AbortSignal
    const search = vi.fn<Search>((_t, s) => { signal = s; return pending.promise })
    const { result, unmount } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('abc'))
    await tick(300)
    act(() => result.current.clear())
    expect(result.current.input).toBe('')
    expect(signal.aborted).toBe(true)
    act(() => result.current.setInput('xyz'))
    unmount()
    await tick(1000)
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('uses the latest search callback without restarting the debounce', async () => {
    const one = vi.fn<Search>(async () => ['one'])
    const two = vi.fn<Search>(async () => ['two'])
    const { result, rerender } = renderHook(({ search }) => useSearchTerm({ search }), { initialProps: { search: one } })
    act(() => result.current.setInput('abc'))
    await tick(100)
    rerender({ search: two })
    await tick(200)
    expect(one).not.toHaveBeenCalled()
    expect(two).toHaveBeenCalledTimes(1)
  })

  it('keeps terms in memory only', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const search = vi.fn<Search>(async () => [])
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('secret'))
    await tick(300)
    expect(setItem).not.toHaveBeenCalled()
    expect(window.location.href).not.toContain('secret')
  })

  it('P2-4: a synchronous throw from search becomes a failed state, never a stuck pending, and the same term is retryable', async () => {
    const error = new Error('sync boom')
    const search = vi.fn<Search>().mockImplementationOnce(() => { throw error }).mockResolvedValueOnce(['ok'])
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('abc'))
    await tick(300)
    expect(result.current.state).toEqual({ status: 'failed', term: 'abc', error })
    await act(async () => { result.current.submit() })
    expect(result.current.state).toEqual({ status: 'done', term: 'abc', result: ['ok'] })
  })

  it('P2-4: a synchronous throw of a superseded term does not overwrite the newer one', async () => {
    const second = deferred<string[]>()
    const search = vi.fn<Search>(term => { if (term === 'a') throw new Error('x'); return second.promise })
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('ab'))
    await tick(300)
    expect(result.current.state).toEqual({ status: 'pending', term: 'ab' })
    await act(async () => { second.resolve(['b']) })
    expect(result.current.state).toEqual({ status: 'done', term: 'ab', result: ['b'] })
  })

  it('drops the committed term\'s result and error as soon as different input is typed (nothing stale is selectable during debounce)', async () => {
    const first = deferred<string[]>()
    const search = vi.fn<Search>(term => (term === 'a' ? first.promise : Promise.resolve(['b'])))
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('ab'))
    expect(result.current.state.status).toBe('idle')
    await act(async () => { first.resolve(['old']) })
    expect(result.current.state.status).toBe('idle')
    await tick(300)
    expect(result.current.state).toEqual({ status: 'done', term: 'ab', result: ['b'] })
    act(() => result.current.setInput('abc'))
    expect(result.current.state.status).toBe('idle')
  })

  it('typing back to the committed term keeps its result and does not search again', async () => {
    const search = vi.fn<Search>(async term => [term])
    const { result } = renderHook(() => useSearchTerm({ search }))
    act(() => result.current.setInput('a'))
    await tick(300)
    act(() => result.current.setInput('a'))
    expect(result.current.state).toEqual({ status: 'done', term: 'a', result: ['a'] })
    await tick(300)
    expect(search).toHaveBeenCalledTimes(1)
  })
})
