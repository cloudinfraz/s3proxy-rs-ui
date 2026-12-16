import { ApiError } from '../../api/client'
import type { Schema } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { isLookupKey, lookupKeyFinderProps } from '../find/lookup-key'

type BackendProjection = Schema['StorageBackendProjection']

export const backendNotFoundText = (name: string) => `No backend is named "${name}". The match is exact.`

/**
 * Finds one backend by exact name with the read the pinned contract declares for it:
 * `getBackendProjection(name)`. Its `id` is then used by the existing retained choice (`getBackendOption`);
 * the projection itself is never stored. One bounded read per explicit operator action; never a list page.
 */
export async function findBackendByName(name: string, signal: AbortSignal): Promise<BackendProjection> {
  if (!isLookupKey(name)) throw new ApiError(400, 'The request is invalid. Review the entered values and try again.')
  const found = await invokeOperation('getBackendProjection', { parameters: { path: { name } }, signal })
  if (typeof found?.id !== 'string' || found.name !== name) throw new ApiError(502, 'The control service returned an invalid response.', null, 'invalid-response')
  return found
}

export const backendFinderProps = {
  ...lookupKeyFinderProps,
  label: 'Find backend by exact name',
  notFoundText: backendNotFoundText,
  lookup: findBackendByName,
} as const
