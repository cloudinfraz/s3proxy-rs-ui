import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { isLookupKey, lookupKeyFinderProps } from '../find/lookup-key'

type Identity = Schema['IdentityProjection']
/** `identity` is null when the access key exists but has no identity that can be shown (`credential_id: null`). */
export type FoundIdentity = { accessKey: string; identity: Identity | null }

export const identityNotFoundText = (accessKey: string) => `No identity has the access key "${accessKey}". The match is exact.`
export const noIdentityText = 'This access key has no identity that can be shown here.'

function invalidResponse() {
  return new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')
}

/**
 * Finds one identity by exact access key with reads the pinned contract declares: `getCredential(access_key)`
 * for the nullable `credential_id`, then the existing detail read `getIdentityProjection(credential_id)`.
 * Two bounded reads per explicit operator action; never a list page.
 */
export async function findIdentityByAccessKey(accessKey: string, signal: AbortSignal): Promise<FoundIdentity> {
  if (!isLookupKey(accessKey)) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
  const credential = await invokeOperation('getCredential', { parameters: { path: { access_key: accessKey } }, signal })
  signal.throwIfAborted()
  if (credential?.s3_access_key !== accessKey) throw invalidResponse()
  if (credential.credential_id === null) return { accessKey, identity: null }
  if (typeof credential.credential_id !== 'string') throw invalidResponse()
  const identity = await invokeOperation('getIdentityProjection', { parameters: { path: { credential_id: credential.credential_id } }, signal })
  if (identity?.credential_id !== credential.credential_id || identity.s3_access_key !== accessKey) throw invalidResponse()
  return { accessKey, identity }
}

export const identityFinderProps = {
  ...lookupKeyFinderProps,
  label: 'Find identity by exact access key',
  notFoundText: identityNotFoundText,
  lookup: findIdentityByAccessKey,
} as const
