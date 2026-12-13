import { describe, expect, it } from 'vitest'
import { idleMutation, transitionMutation, type MutationState } from './mutation-state'

const boom = new Error('boom')
type R = { id: string }
const review: R = { id: 'a' }

function apply(state: MutationState<R>, ...events: Parameters<typeof transitionMutation<R>>[1][]) {
  return events.reduce(transitionMutation<R>, state)
}

describe('mutation state model', () => {
  it('starts idle', () => expect(idleMutation).toEqual({ status: 'idle' }))

  it('moves idle -> reviewed -> pending -> idle on success', () => {
    const reviewed = apply(idleMutation, { type: 'review', review })
    expect(reviewed).toEqual({ status: 'reviewed', review })
    const pending = apply(reviewed, { type: 'begin' })
    expect(pending).toEqual({ status: 'pending', review, recovering: null })
    expect(apply(pending, { type: 'succeed' })).toBe(idleMutation)
  })

  it('keeps the review on an ordinary failure so retry is possible', () => {
    const failed = apply(idleMutation, { type: 'review', review }, { type: 'begin' }, { type: 'fail', error: boom })
    expect(failed).toEqual({ status: 'failed', error: boom, review })
    expect(apply(failed, { type: 'begin' }).status).toBe('pending')
  })

  it('discarding a review clears the error', () => {
    const failed = apply(idleMutation, { type: 'review', review }, { type: 'begin' }, { type: 'fail', error: boom })
    expect(apply(failed, { type: 'discard' })).toBe(idleMutation)
    expect(apply({ status: 'reviewed', review }, { type: 'discard' })).toBe(idleMutation)
  })

  it('conflict drops the review and carries no pending flag', () => {
    const stale = apply(idleMutation, { type: 'review', review }, { type: 'begin' }, { type: 'conflict', error: boom })
    expect(stale).toEqual({ status: 'stale', error: boom })
    expect('review' in stale).toBe(false)
  })

  it('refuses to begin or review while stale or pending (no incompatible states)', () => {
    const stale: MutationState<R> = { status: 'stale', error: boom }
    expect(apply(stale, { type: 'begin' })).toBe(stale)
    expect(apply(stale, { type: 'review', review })).toBe(stale)
    const pending = apply(idleMutation, { type: 'begin' })
    expect(apply(pending, { type: 'begin' })).toBe(pending)
    expect(apply(pending, { type: 'review', review })).toBe(pending)
    expect(apply(pending, { type: 'discard' })).toBe(pending)
  })

  it('recovers from stale: pending keeps the prior error and no review', () => {
    const stale: MutationState<R> = { status: 'stale', error: boom }
    const recovering = apply(stale, { type: 'recover' })
    expect(recovering).toEqual({ status: 'pending', review: null, recovering: { error: boom } })
    expect(apply(recovering, { type: 'succeed' })).toBe(idleMutation)
    expect(apply(recovering, { type: 'conflict', error: new Error('again') })).toEqual({ status: 'stale', error: new Error('again') })
  })

  it('only recovers from stale', () => {
    expect(apply(idleMutation, { type: 'recover' })).toBe(idleMutation)
  })

  it('ignores completions that arrive when not pending', () => {
    expect(apply(idleMutation, { type: 'succeed' })).toBe(idleMutation)
    expect(apply(idleMutation, { type: 'fail', error: boom })).toBe(idleMutation)
    expect(apply(idleMutation, { type: 'conflict', error: boom })).toBe(idleMutation)
  })

  it('reset always returns to idle', () => {
    expect(apply({ status: 'stale', error: boom }, { type: 'reset' })).toBe(idleMutation)
    expect(apply(apply(idleMutation, { type: 'begin' }), { type: 'reset' })).toBe(idleMutation)
  })
  it('ends a prepare request in reviewed when the success event carries a review', () => {
    const pending = apply(idleMutation, { type: 'begin' })
    expect(apply(pending, { type: 'succeed', review })).toEqual({ status: 'reviewed', review })
    expect(apply(idleMutation, { type: 'succeed', review })).toBe(idleMutation)
  })

  it('drops the review on failure only when asked', () => {
    const pending = apply(idleMutation, { type: 'review', review }, { type: 'begin' })
    expect(apply(pending, { type: 'fail', error: boom, dropReview: true })).toEqual({ status: 'failed', error: boom, review: null })
    expect(apply(pending, { type: 'fail', error: boom })).toEqual({ status: 'failed', error: boom, review })
  })
})
