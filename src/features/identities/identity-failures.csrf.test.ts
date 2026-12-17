import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { markStaleCsrf, STALE_CSRF_MESSAGE } from '../../api/stale-csrf'
import { identityDeleteFailure, identityFailure } from './identity-failures'

const refusal = () => markStaleCsrf(new ApiError(403, STALE_CSRF_MESSAGE, 'AccessDenied'))

describe('identity failure mapping with the stale CSRF refusal (shared entry)', () => {
  it('shows the one shared message for every identity write', () => {
    expect(identityFailure(refusal(), 'Identity creation', 'create').message).toBe(STALE_CSRF_MESSAGE)
    expect(identityFailure(refusal(), 'Secret rotation', 'rotate').message).toBe(STALE_CSRF_MESSAGE)
    expect(identityDeleteFailure(refusal()).message).toBe(STALE_CSRF_MESSAGE)
  })
  it('keeps the old text for another 403', () => {
    expect(identityFailure(new ApiError(403, 'denied', 'AccessDenied'), 'Identity update').message).toBe('Identity update failed (HTTP 403)')
  })
})
