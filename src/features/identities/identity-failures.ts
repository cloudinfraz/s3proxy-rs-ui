import { ApiError, isIndeterminateMutationError } from '../../api/client'
import { isStaleCsrf, STALE_CSRF_MESSAGE } from '../../api/stale-csrf'

export type IndeterminateRecovery = 'create' | 'rotate'

/**
 * A create or rotate request whose response was lost: the one-time secret may
 * have been issued but was never received. Carrying the recovery kind in the
 * error keeps "failed" and "outcome unknown" in the one mutation state instead
 * of a parallel flag. The message is a fixed string and never includes
 * response or credential material.
 */
export class IndeterminateIdentityError extends Error {
  readonly recovery: IndeterminateRecovery

  constructor(recovery: IndeterminateRecovery) {
    super(recovery === 'rotate'
      ? 'Secret rotation may have completed, so the previous secret may no longer work. Rotate again to issue another secret for the same access key.'
      : 'Identity creation may have completed, but its one-time credentials were not received. Refresh the identity list and remove any unusable identity before creating another.')
    this.recovery = recovery
  }
}

/** Maps a failed identity operation to a user-facing error with fixed text only. */
export function identityFailure(cause: unknown, operation: string, recovery?: IndeterminateRecovery): Error {
  if (recovery && isIndeterminateMutationError(cause)) return new IndeterminateIdentityError(recovery)
  if (isStaleCsrf(cause)) return new Error(STALE_CSRF_MESSAGE)
  return new Error(cause instanceof ApiError ? `${operation} failed (HTTP ${cause.status})` : `${operation} failed`)
}

/** Fixed client-owned wording for the declared 409 of deleteCredential; never echoes the response body, role names or access keys. */
export const IDENTITY_IN_USE_MESSAGE = 'This identity is still in use and cannot be deleted.'

/** Single legacy identity delete: the declared 409 (still referenced) gets its own wording; everything else is the generic failure. */
export function identityDeleteFailure(cause: unknown): Error {
  if (cause instanceof ApiError && cause.status === 409) return new Error(IDENTITY_IN_USE_MESSAGE)
  return identityFailure(cause, 'Identity delete')
}
