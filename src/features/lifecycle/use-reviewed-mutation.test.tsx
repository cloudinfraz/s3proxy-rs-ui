// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useReviewedMutation } from './use-reviewed-mutation'

class Conflict extends Error {}
type Review = { name: string; nested: { token: string } }
const review: Review = { name: 'a', nested: { token: 't1' } }
const toError = (cause: unknown) => cause instanceof Error ? cause : new Error('failed')
const isConflict = (cause: unknown) => cause instanceof Conflict

function deferred<T = string>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setup(initial: { inputKey?: string } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook((props: { inputKey?: string }) => useReviewedMutation<Review>(props), { wrapper, initialProps: initial })
}

afterEach(cleanup)

describe('useReviewedMutation', () => {
  it('starts idle with no review, error or pending', () => {
    const { result } = setup()
    expect(result.current.state).toEqual({ status: 'idle' })
    expect(result.current).toMatchObject({ pending: false, error: null, review: null, stale: false })
  })

  it('stores a deeply frozen review snapshot that later input edits cannot change', () => {
    const { result } = setup()
    const live: Review = { name: 'a', nested: { token: 't1' } }
    act(() => result.current.setReview(live))
    live.name = 'changed'
    live.nested.token = 'changed'
    expect(result.current.review).toEqual({ name: 'a', nested: { token: 't1' } })
    expect(Object.isFrozen(result.current.review)).toBe(true)
    expect(Object.isFrozen(result.current.review?.nested)).toBe(true)
  })

  it('submits the reviewed snapshot, applies success once, then returns to idle', async () => {
    const { result } = setup()
    const onSuccess = vi.fn()
    act(() => result.current.setReview(review))
    const operation = vi.fn(async (input: Readonly<Review> | null) => input?.name ?? '')
    await act(() => result.current.submit(operation, { onSuccess, toError, isConflict }))
    expect(operation).toHaveBeenCalledWith(review)
    expect(onSuccess).toHaveBeenCalledWith('a', review)
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('exposes pending, rejects a concurrent submit, and clears the error on retry', async () => {
    const { result } = setup()
    const first = deferred()
    const operation = vi.fn(() => first.promise)
    let running!: Promise<boolean>
    act(() => { running = result.current.submit(operation, { onSuccess: vi.fn(), toError, isConflict }) })
    expect(result.current.pending).toBe(true)
    let second = true
    await act(async () => { second = await result.current.submit(operation, { onSuccess: vi.fn(), toError, isConflict }) })
    expect(second).toBe(false)
    expect(operation).toHaveBeenCalledTimes(1)
    await act(async () => { first.reject(new Error('down')); await running })
    expect(result.current.error?.message).toBe('down')
    expect(result.current.pending).toBe(false)
    const retry = deferred()
    act(() => { void result.current.submit(() => retry.promise, { onSuccess: vi.fn(), toError, isConflict }) })
    expect(result.current.error).toBeNull()
    await act(async () => { retry.resolve('ok') })
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('keeps the review after an ordinary rejection and allows retry', async () => {
    const { result } = setup()
    act(() => result.current.setReview(review))
    await act(() => result.current.submit(async () => { throw new Error('nope') }, { onSuccess: vi.fn(), toError, isConflict }))
    expect(result.current.review).toEqual(review)
    expect(result.current.error?.message).toBe('nope')
    act(() => result.current.discardReview())
    expect(result.current).toMatchObject({ review: null, error: null })
  })

  it('moves to stale on conflict: review dropped, submit inert, nothing actionable while pending', async () => {
    const { result } = setup()
    act(() => result.current.setReview(review))
    await act(() => result.current.submit(async () => { throw new Conflict('changed') }, { onSuccess: vi.fn(), toError, isConflict }))
    expect(result.current).toMatchObject({ stale: true, review: null, pending: false })
    expect(result.current.error?.message).toBe('changed')
    const operation = vi.fn()
    let accepted = true
    await act(async () => { accepted = await result.current.submit(operation, { onSuccess: vi.fn(), toError, isConflict }) })
    expect(accepted).toBe(false)
    expect(operation).not.toHaveBeenCalled()

    const reload = deferred()
    act(() => { void result.current.recover(() => reload.promise, { onRecovered: vi.fn(), toError }) })
    expect(result.current).toMatchObject({ pending: true, stale: false, recovering: true })
    expect(result.current.error?.message).toBe('changed')
    await act(async () => { reload.resolve('fresh') })
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('stays stale with the new error when recovery fails', async () => {
    const { result } = setup()
    act(() => result.current.setReview(review))
    await act(() => result.current.submit(async () => { throw new Conflict('changed') }, { onSuccess: vi.fn(), toError, isConflict }))
    await act(() => result.current.recover(async () => { throw new Error('reload failed') }, { onRecovered: vi.fn(), toError }))
    expect(result.current.stale).toBe(true)
    expect(result.current.error?.message).toBe('reload failed')
  })

  it('refuses to recover when not stale', async () => {
    const { result } = setup()
    const operation = vi.fn()
    let ran = true
    await act(async () => { ran = await result.current.recover(operation, { onRecovered: vi.fn(), toError }) })
    expect(ran).toBe(false)
    expect(operation).not.toHaveBeenCalled()
  })

  it('drops a late success after reset (cancellation) without applying it', async () => {
    const { result } = setup()
    const late = deferred()
    const onSuccess = vi.fn()
    let running!: Promise<boolean>
    act(() => { running = result.current.submit(() => late.promise, { onSuccess, toError, isConflict }) })
    act(() => result.current.reset())
    expect(result.current.state).toEqual({ status: 'idle' })
    await act(async () => { late.resolve('late'); await running })
    expect(onSuccess).not.toHaveBeenCalled()
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('drops a late rejection and late conflict after reset', async () => {
    const { result } = setup()
    const late = deferred()
    let running!: Promise<boolean>
    act(() => { running = result.current.submit(() => late.promise, { onSuccess: vi.fn(), toError, isConflict }) })
    act(() => result.current.reset())
    await act(async () => { late.reject(new Conflict('late')); await running })
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('does not let an old request complete a new one (A -> B -> A superseding)', async () => {
    const { result } = setup()
    const a1 = deferred()
    const onFirst = vi.fn()
    let first!: Promise<boolean>
    act(() => { first = result.current.submit(() => a1.promise, { onSuccess: onFirst, toError, isConflict }) })
    act(() => result.current.reset())
    const a2 = deferred()
    const onSecond = vi.fn()
    let second!: Promise<boolean>
    act(() => { second = result.current.submit(() => a2.promise, { onSuccess: onSecond, toError, isConflict }) })
    await act(async () => { a1.resolve('first'); await first })
    expect(onFirst).not.toHaveBeenCalled()
    expect(result.current.pending).toBe(true)
    await act(async () => { a2.resolve('second'); await second })
    expect(onSecond).toHaveBeenCalledWith('second', null)
  })

  it('cancels and resets when the input key changes, including A -> B -> A', async () => {
    const { result, rerender } = setup({ inputKey: 'a' })
    act(() => result.current.setReview(review))
    const late = deferred()
    const onSuccess = vi.fn()
    let running!: Promise<boolean>
    act(() => { running = result.current.submit(() => late.promise, { onSuccess, toError, isConflict }) })
    rerender({ inputKey: 'b' })
    expect(result.current.state).toEqual({ status: 'idle' })
    rerender({ inputKey: 'a' })
    expect(result.current.state).toEqual({ status: 'idle' })
    await act(async () => { late.resolve('late'); await running })
    expect(onSuccess).not.toHaveBeenCalled()
    expect(result.current.state).toEqual({ status: 'idle' })
  })

  it('keeps state when the input key is unchanged across rerenders', () => {
    const { result, rerender } = setup({ inputKey: 'a' })
    act(() => result.current.setReview(review))
    rerender({ inputKey: 'a' })
    expect(result.current.review).toEqual(review)
  })

  it('drops a late completion after unmount without throwing', async () => {
    const { result, unmount } = setup()
    const late = deferred()
    const onSuccess = vi.fn()
    let running!: Promise<boolean>
    act(() => { running = result.current.submit(() => late.promise, { onSuccess, toError, isConflict }) })
    unmount()
    late.resolve('late')
    await running
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
