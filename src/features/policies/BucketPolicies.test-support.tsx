// Shared synthetic setup of the Bucket policies page tests (009 T006). Real React Query, mocked requests.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { vi, type Mock } from 'vitest'
import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import type { Schema } from '../../api/control'
import BucketPolicies from './BucketPolicies'

export type Input = { parameters?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown; signal?: AbortSignal }
export const api = invokeOperation as unknown as Mock<(operationId: string, input?: Input) => Promise<unknown>>
export type Override = (operationId: string, input?: Input) => Promise<unknown> | undefined

const pad = (value: number) => String(value).padStart(4, '0')
export const wantedBucket = 'smoke-direct-bucket'
export const bucketName = (index: number) => `bucket-${pad(index)}`
const summaryOf = (bucket: string, revision = 1): Schema['AdminBucketPolicySummary'] => ({ review_token: 't'.repeat(8), revision, scope: { kind: 'direct', bucket }, updated_at: '2026-01-01T00:00:00Z' })
/** Direct policy pages: page 1 holds bucket-0001..0100, page 2 bucket-0101..0140 (after_key is the last key of the previous page). */
export function bucketPage(kind: string | undefined, afterKey: string | undefined) {
  if (kind === 'virtual') return { items: [], next_after_key: null, default_page_size: 100, max_page_size: 200 }
  const second = afterKey !== undefined
  const items = Array.from({ length: second ? 40 : 100 }, (_, offset) => summaryOf(bucketName((second ? 100 : 0) + offset + 1)))
  return { items, next_after_key: second ? null : bucketName(100), default_page_size: 100, max_page_size: 200 }
}
export const directDetail = (bucket: string, revision = 3): Schema['AdminBucketPolicyDetail'] => ({ policy: summaryOf(bucket, revision), document: { Version: '2012-10-17', Statement: [] } })

export function setup(override?: Override) {
  api.mockImplementation(async (operationId, input) => {
    const custom = override?.(operationId, input)
    if (custom) return custom
    const query = input?.parameters?.query ?? {}
    if (operationId === 'listAdminBucketPolicies') return bucketPage(query.scope_kind as string, query.after_key as string | undefined)
    if (operationId === 'getAdminDirectBucketPolicy') {
      const bucket = input?.parameters?.path?.bucket ?? ''
      if (bucket === wantedBucket || bucket === bucketName(5)) return directDetail(bucket)
      throw new ApiError(404, 'The requested resource no longer exists. Refresh and try again.')
    }
    throw new Error(`unexpected request ${operationId}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}><BucketPolicies /></QueryClientProvider>)
}
