// Synthetic data only: 3 identity pages in ascending id order (100, 100, 40) for the exact access key finder (009 T004).
// The wanted identity sits on page 3, so it is not on the first page an operator sees.
import type { Schema } from '../../api/control'

export type Identity = Schema['IdentityProjection']
const pad = (value: number) => String(value).padStart(12, '0')
export const identityId = (index: number) => `00000000-0000-4000-8000-${pad(index)}`
export const wantedKey = 'AKIASMOKE1216'
export const wantedIndex = 217
export const directKey = 'AKIADIRECT0001'
export const disabledKey = 'AKIADISABLED01'
export const orphanKey = 'AKIANOIDENT001'
const special = new Map<number, Partial<Identity>>([
  [wantedIndex, { s3_access_key: wantedKey, access_mode: 'virtual' }],
  [218, { s3_access_key: directKey, access_mode: 'direct' }],
  [219, { s3_access_key: disabledKey, access_mode: 'virtual', enabled: false }],
])

export function identityRow(index: number): Identity {
  return {
    credential_id: identityId(index), s3_access_key: `KEY${String(index).padStart(4, '0')}`, azure_account: 'syntheticaccount',
    access_mode: 'virtual', use_managed_identity: true, versioning_enabled: false, default_backend_id: null,
    enabled: true, virtual_bucket_count: 0, policy_attachment_count: 0, ...special.get(index),
  }
}
export const allIdentities = Array.from({ length: 240 }, (_, offset) => identityRow(offset + 1))
export const byKey = (key: string) => allIdentities.find(identity => identity.s3_access_key === key)
export const wanted = identityRow(wantedIndex)

/** `listIdentityProjectionPage` for an `after_id` cursor (undefined = page 1); `mode` filters like the server. */
export function identityPage(afterId: string | undefined, mode?: string) {
  const page = afterId === undefined ? 1 : Number(afterId.slice(-12)) / 100 + 1
  if (!Number.isInteger(page) || page < 1 || page > 3) throw new Error(`unexpected cursor ${afterId}`)
  const rows = allIdentities.slice((page - 1) * 100, page * 100).filter(identity => !mode || identity.access_mode === mode)
  return { items: rows, next_after_id: page < 3 ? identityId(page * 100) : null, default_page_size: 100, max_page_size: 200 }
}

/** `getCredential` body for an identity (the key lookup answer). */
export function credentialDetail(identity: Identity): Schema['CredentialDetail'] {
  return { access_mode: identity.access_mode, azure_account: identity.azure_account, credential_id: identity.credential_id, credential_scope: null, default_backend_id: identity.default_backend_id, s3_access_key: identity.s3_access_key, use_managed_identity: identity.use_managed_identity, versioning_enabled: identity.versioning_enabled }
}
export const orphanDetail: Schema['CredentialDetail'] = { ...credentialDetail(identityRow(1)), credential_id: null, s3_access_key: orphanKey }
