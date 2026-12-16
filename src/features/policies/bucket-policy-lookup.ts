import { ApiError } from '../../api/client'
import { invokeOperation } from '../../api/operations'
import { isLookupKey, lookupKeyFinderProps } from '../find/lookup-key'
import type { BucketPolicyDetail } from './policy-state'

export const bucketPolicyNotFoundText = (bucket: string) => `No direct bucket policy exists for the bucket "${bucket}". The match is exact.`

/**
 * Finds the direct policy of one bucket by exact bucket name with the read the pinned contract declares:
 * `getAdminDirectBucketPolicy(bucket)`, which is also the existing detail read, so its answer is the detail.
 * One bounded read per explicit operator action; never a list page.
 */
export async function findDirectBucketPolicy(bucket: string, signal: AbortSignal): Promise<BucketPolicyDetail> {
  if (!isLookupKey(bucket)) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
  const detail = await invokeOperation('getAdminDirectBucketPolicy', { parameters: { path: { bucket } }, signal })
  if (detail?.policy?.scope.kind !== 'direct' || detail.policy.scope.bucket !== bucket) throw new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')
  return detail
}

export const bucketPolicyFinderProps = {
  ...lookupKeyFinderProps,
  label: 'Find by exact bucket name',
  notFoundText: bucketPolicyNotFoundText,
  lookup: findDirectBucketPolicy,
} as const
