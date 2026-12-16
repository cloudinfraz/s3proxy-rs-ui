import type { Schema } from '../../api/control'

export type Identity = Schema['IdentityProjection']
/** Selection key: the credential id (an identity without one cannot be reviewed, but can still be listed and unselected by its access key). */
export const identityKey = (identity: Identity) => identity.credential_id ?? identity.s3_access_key
export type IdentityAction = { identity: Identity; kind: 'edit' | 'replace' | 'rotate' | 'delete' }

/** Dependency summary shown in the table and the delete confirmation. */
export const dependencyCounts = (identity: Identity) => identity.virtual_bucket_count === null || identity.policy_attachment_count === null
  ? 'Unavailable'
  : `${identity.virtual_bucket_count} routes / ${identity.policy_attachment_count} policies`
