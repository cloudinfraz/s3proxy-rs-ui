// Synthetic data only. Three backend option pages in ascending id order (100, 100, 40).
// The wanted backend "archive-eu-west" sits on page 3, so it is not on the first page an operator sees.
import type { Schema } from '../../api/control'

export const wantedBackendName = 'archive-eu-west'
const pad = (value: number) => String(value).padStart(12, '0')
export const backendId = (index: number) => `00000000-0000-4000-8000-${pad(index)}`
export const wantedBackendIndex = 217

export function backendOption(index: number, overrides: Partial<Schema['StorageBackendOption']> = {}): Schema['StorageBackendOption'] {
  return { id: backendId(index), name: index === wantedBackendIndex ? wantedBackendName : `backend-${String(index).padStart(3, '0')}`, azure_account: `account${index}`, auth_mode: 'managed_identity', enabled: true, ...overrides }
}

export const wantedBackend = backendOption(wantedBackendIndex)

/** `listBackendOptions` page for an `after_id` cursor (undefined = page 1). */
export function backendOptionPage(afterId: string | undefined) {
  const page = afterId === undefined ? 1 : Number(afterId.slice(-12)) / 100 + 1
  if (!Number.isInteger(page) || page < 1 || page > 3) throw new Error(`unexpected cursor ${afterId}`)
  const size = page === 3 ? 40 : 100
  const items = Array.from({ length: size }, (_, offset) => backendOption((page - 1) * 100 + offset + 1))
  return { items, next_after_id: page < 3 ? backendId(page * 100) : null, default_page_size: 100, max_page_size: 200 }
}

/** `getBackendProjection` body for an option (carries the secret-free metadata and the impact token). */
export function backendProjection(option: Schema['StorageBackendOption'] = wantedBackend): Schema['StorageBackendProjection'] {
  return { ...option, credential_default_count: 0, has_secret_ref: false, impact_token: 'a'.repeat(64), managed_identity_client_id: null, region_label: null, user_delegation_sas_enabled: false, virtual_bucket_count: 0 }
}
