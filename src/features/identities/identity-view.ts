import type { Schema } from '../../api/control'

export type Identity = Schema['IdentityProjection']
export type IdentityAction = { identity: Identity; kind: 'edit' | 'replace' | 'rotate' | 'delete' }

/** Dependency summary shown in the table and the delete confirmation. */
export const dependencyCounts = (identity: Identity) => identity.virtual_bucket_count === null || identity.policy_attachment_count === null
  ? 'Unavailable'
  : `${identity.virtual_bucket_count} routes / ${identity.policy_attachment_count} policies`
