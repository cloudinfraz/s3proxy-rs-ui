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
    expect(operation).toHaveBeenCalledWith(review, expect.any(Function))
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
  describe('prepare (request that produces the review)', () => {
    it('stores a frozen snapshot of the result as the review and reports it before it becomes visible', async () => {
      const { result } = setup()
      const live: Review = { name: 'a', nested: { token: 't1' } }
      const onPrepared = vi.fn()
      await act(() => result.current.prepare(async () => live, { onPrepared, toError }))
      live.nested.token = 'changed'
      expect(result.current.state.status).toBe('reviewed')
      expect(result.current.review).toEqual(review)
      expect(Object.isFrozen(result.current.review?.nested)).toBe(true)
      expect(onPrepared).toHaveBeenCalledWith(review)
    })

    it('is pending without a review while running, and a rejection leaves no review', async () => {
      const { result } = setup()
      const slow = deferred<Review>()
      let running!: Promise<boolean>
      act(() => { running = result.current.prepare(() => slow.promise, { toError }) })
      expect(result.current).toMatchObject({ pending: true, review: null })
      await act(async () => { slow.reject(new Error('read failed')); await running })
      expect(result.current).toMatchObject({ pending: false, review: null })
      expect(result.current.error?.message).toBe('read failed')
    })

    it('fails synchronously for a synchronous throw without an intermediate pending render', async () => {
      const { result } = setup()
      const seen: string[] = []
      const { result: probe } = renderHook(() => { const mutation = useReviewedMutation<Review>(); seen.push(mutation.state.status); return mutation })
      await act(() => probe.current.prepare(() => { throw new Error('invalid') }, { toError }))
      expect(seen).not.toContain('pending')
      expect(probe.current.error?.message).toBe('invalid')
      expect(result.current.state.status).toBe('idle')
    })

    it('refuses to prepare while pending or stale, and moves to stale on a conflict', async () => {
      const { result } = setup()
      const slow = deferred<Review>()
      let running!: Promise<boolean>
      act(() => { running = result.current.prepare(() => slow.promise, { toError, isConflict }) })
      const second = vi.fn()
      let accepted = true
      await act(async () => { accepted = await result.current.prepare(second, { toError }) })
      expect(accepted).toBe(false)
      expect(second).not.toHaveBeenCalled()
      await act(async () => { slow.reject(new Conflict('changed')); await running })
      expect(result.current.stale).toBe(true)
      await act(async () => { accepted = await result.current.prepare(second, { toError }) })
      expect(accepted).toBe(false)
    })

    it('drops a late preparation after reset, input change (A -> B -> A) and unmount', async () => {
      const { result, rerender, unmount } = setup({ inputKey: 'a' })
      const late = deferred<Review>()
      const onPrepared = vi.fn()
      let running!: Promise<boolean>
      act(() => { running = result.current.prepare(() => late.promise, { onPrepared, toError }) })
      rerender({ inputKey: 'b' })
      rerender({ inputKey: 'a' })
      await act(async () => { late.resolve(review); await running })
      expect(onPrepared).not.toHaveBeenCalled()
      expect(result.current.state.status).toBe('idle')
      const lateAfterReset = deferred<Review>()
      act(() => { running = result.current.prepare(() => lateAfterReset.promise, { onPrepared, toError }) })
      act(() => result.current.reset())
      await act(async () => { lateAfterReset.resolve(review); await running })
      expect(onPrepared).not.toHaveBeenCalled()
      const lateAfterUnmount = deferred<Review>()
      act(() => { running = result.current.prepare(() => lateAfterUnmount.promise, { onPrepared, toError }) })
      unmount()
      lateAfterUnmount.resolve(review)
      await running
      expect(onPrepared).not.toHaveBeenCalled()
    })

    it('does not let a superseded preparation overwrite the newer one', async () => {
      const { result } = setup()
      const first = deferred<Review>()
      const second = deferred<Review>()
      let one!: Promise<boolean>
      let two!: Promise<boolean>
      act(() => { one = result.current.prepare(() => first.promise, { toError }) })
      act(() => result.current.reset())
      act(() => { two = result.current.prepare(() => second.promise, { toError }) })
      await act(async () => { first.resolve({ name: 'old', nested: { token: 'x' } }); await one })
      expect(result.current.pending).toBe(true)
      await act(async () => { second.resolve(review); await two })
      expect(result.current.review).toEqual(review)
    })
  })

  describe('dropReviewOnFailure and onFailed', () => {
    it('drops the review on an ordinary failure when asked, so a new review is required', async () => {
      const { result } = setup()
      act(() => result.current.setReview(review))
      const onFailed = vi.fn()
      await act(() => result.current.submit(async () => { throw new Error('nope') }, { onSuccess: vi.fn(), toError, isConflict, dropReviewOnFailure: true, onFailed }))
      expect(result.current).toMatchObject({ review: null, pending: false })
      expect(result.current.error?.message).toBe('nope')
      expect(onFailed).toHaveBeenCalledTimes(1)
      act(() => result.current.setReview(review))
      expect(result.current.review).toEqual(review)
      expect(result.current.error).toBeNull()
    })

    it('does not run onFailed for a superseded request', async () => {
      const { result } = setup()
      const late = deferred()
      const onFailed = vi.fn()
      let running!: Promise<boolean>
      act(() => { running = result.current.submit(() => late.promise, { onSuccess: vi.fn(), toError, isConflict, onFailed }) })
      act(() => result.current.reset())
      await act(async () => { late.reject(new Error('late')); await running })
      expect(onFailed).not.toHaveBeenCalled()
    })
  })
  describe('isCurrent (stop multi-step operations once superseded)', () => {
    it('turns false for prepare and submit after a reset, input change or unmount', async () => {
      const { result, rerender, unmount } = setup({ inputKey: 'a' })
      const gate = deferred<void>()
      const seen: boolean[] = []
      let running!: Promise<boolean>
      act(() => { running = result.current.prepare(async isCurrent => { seen.push(isCurrent()); await gate.promise; seen.push(isCurrent()); return review }, { toError }) })
      act(() => result.current.reset())
      await act(async () => { gate.resolve(); await running })
      expect(seen).toEqual([true, false])

      const second = deferred<void>()
      const submitted: boolean[] = []
      act(() => { running = result.current.submit(async (_review, isCurrent) => { submitted.push(isCurrent()); await second.promise; submitted.push(isCurrent()) }, { onSuccess: vi.fn(), toError, isConflict }) })
      rerender({ inputKey: 'b' })
      await act(async () => { second.resolve(); await running })
      expect(submitted).toEqual([true, false])

      const third = deferred<void>()
      const afterUnmount: boolean[] = []
      act(() => { running = result.current.submit(async (_review, isCurrent) => { await third.promise; afterUnmount.push(isCurrent()) }, { onSuccess: vi.fn(), toError, isConflict }) })
      unmount()
      third.resolve()
      await running
      expect(afterUnmount).toEqual([false])
    })

    it('stays true while the request is the latest', async () => {
      const { result } = setup()
      const seen: boolean[] = []
      await act(() => result.current.prepare(async isCurrent => { await Promise.resolve(); seen.push(isCurrent()); return review }, { toError }))
      expect(seen).toEqual([true])
    })
  })
})
