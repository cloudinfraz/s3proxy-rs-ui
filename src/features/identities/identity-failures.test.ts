import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { IndeterminateIdentityError, identityFailure } from './identity-failures'

describe('identityFailure', () => {
  it('reports lost create and rotate responses as indeterminate outcomes', () => {
    const lost = new ApiError(408, 'raw detail with synthetic-secret', null, 'timeout')
    const create = identityFailure(lost, 'Identity creation', 'create')
    const rotate = identityFailure(lost, 'Secret rotation', 'rotate')
    expect(create).toBeInstanceOf(IndeterminateIdentityError)
    expect(create).toHaveProperty('recovery', 'create')
    expect(rotate).toHaveProperty('recovery', 'rotate')
    expect(create.message).toContain('Refresh the identity list')
    expect(rotate.message).toContain('Rotate again')
    expect(create.message + rotate.message).not.toContain('synthetic-secret')
  })

  it('uses only the status code for HTTP failures and a fixed text otherwise', () => {
    expect(identityFailure(new ApiError(503, 'synthetic-secret'), 'Identity update').message).toBe('Identity update failed (HTTP 503)')
    expect(identityFailure(new Error('synthetic-secret'), 'Identity update').message).toBe('Identity update failed')
  })

  it('treats a lost response as an ordinary failure when the operation has no recovery', () => {
    const error = identityFailure(new ApiError(408, 'timed out', null, 'timeout'), 'Identity update')
    expect(error).not.toBeInstanceOf(IndeterminateIdentityError)
    expect(error.message).toBe('Identity update failed (HTTP 408)')
  })
})
