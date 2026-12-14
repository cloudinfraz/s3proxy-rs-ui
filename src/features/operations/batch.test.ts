import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { batchOperationLimit, runBoundedBatch } from './batch'

describe('bounded batch operations', () => {
  it('executes sequentially and classifies every result without retries', async () => {
    const active: string[] = []
    const maximum: number[] = []
    const execute = vi.fn(async (key: string) => {
      active.push(key)
      maximum.push(active.length)
      await Promise.resolve()
      active.pop()
      if (key === 'failed') throw new ApiError(409, 'changed')
      if (key === 'unknown') throw new ApiError(408, 'timed out', null, 'timeout')
    })

    const result = await runBoundedBatch(['first', 'failed', 'unknown', 'last'], execute)

    expect(Math.max(...maximum)).toBe(1)
    expect(execute).toHaveBeenCalledTimes(4)
    expect(result.succeeded).toEqual(['first', 'last'])
    expect(result.failed.map(item => item.key)).toEqual(['failed'])
    expect(result.indeterminate.map(item => item.key)).toEqual(['unknown'])
  })

  it('rejects a batch above the fixed limit before executing', async () => {
    const execute = vi.fn()
    await expect(runBoundedBatch(Array.from({ length: batchOperationLimit + 1 }, (_, index) => index), execute)).rejects.toThrow('limited to 20')
    expect(execute).not.toHaveBeenCalled()
  })

  describe('progress callback (US3-1, FR-035)', () => {
    it('reports (k, total) once per item, 1-based, immediately before that item executes', async () => {
      const log: string[] = []
      await runBoundedBatch(['a', 'b', 'c'], async key => { log.push(`run ${key}`) }, (index, total) => { log.push(`progress ${index}/${total}`) })
      expect(log).toEqual(['progress 1/3', 'run a', 'progress 2/3', 'run b', 'progress 3/3', 'run c'])
    })

    it('keeps reporting after a failed or indeterminate item and returns the same classification', async () => {
      const progress: Array<[number, number]> = []
      const result = await runBoundedBatch(['ok', 'failed', 'unknown', 'last'], async key => {
        if (key === 'failed') throw new ApiError(409, 'changed')
        if (key === 'unknown') throw new ApiError(408, 'timed out', null, 'timeout')
      }, (index, total) => { progress.push([index, total]) })
      expect(progress).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]])
      expect(result.succeeded).toEqual(['ok', 'last'])
      expect(result.failed.map(item => item.key)).toEqual(['failed'])
      expect(result.indeterminate.map(item => item.key)).toEqual(['unknown'])
    })

    it('reports nothing for an empty batch and nothing when the batch is over the limit', async () => {
      const onProgress = vi.fn()
      await runBoundedBatch([], vi.fn(), onProgress)
      await expect(runBoundedBatch(Array.from({ length: batchOperationLimit + 1 }, (_, index) => index), vi.fn(), onProgress)).rejects.toThrow('limited to 20')
      expect(onProgress).not.toHaveBeenCalled()
    })

    it('behaves exactly as before when no callback is passed', async () => {
      const execute = vi.fn(async () => undefined)
      const result = await runBoundedBatch(['x', 'y'], execute)
      expect(execute).toHaveBeenCalledTimes(2)
      expect(result).toEqual({ succeeded: ['x', 'y'], failed: [], indeterminate: [] })
    })
  })
})
