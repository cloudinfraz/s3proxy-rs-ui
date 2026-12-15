import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// T013 (US5, FR-063/FR-064): the pinned contract must declare the reviewed identity deletion
// operations and the bounded-count fields before any UI code may call them.
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const contract = JSON.parse(readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url), 'utf8')) as Json
const REVIEW_PATH = '/admin/ui/identities/{credential_id}/deletion-review'
const DELETE_PATH = '/admin/ui/identities/{credential_id}'
const COUNTS = ['virtual_bucket_count', 'policy_attachment_count', 'scoped_bucket_policy_count', 'blocking_role_count', 'active_sts_session_count']

it('declares getAdminIdentityDeletionReview with 200, 400, 403, 404', () => {
  const operation = contract.paths[REVIEW_PATH]?.get
  expect(operation?.operationId).toBe('getAdminIdentityDeletionReview')
  expect(operation.responses['200'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/AdminIdentityDeletionReview' })
  for (const status of ['400', '403', '404']) expect(operation.responses).toHaveProperty(status)
})

it('declares AdminIdentityDeletionReview with bounded counts, truncated, count_limit and a lowercase token', () => {
  const schema = contract.components.schemas.AdminIdentityDeletionReview
  expect(schema.additionalProperties).toBe(false)
  expect([...schema.required].sort()).toEqual([...COUNTS, 'credential_id', 'truncated', 'count_limit', 'deletable', 'evaluated_at', 'impact_token'].sort())
  for (const count of COUNTS) expect(schema.properties[count]).toMatchObject({ type: 'integer', format: 'int64', minimum: 0, maximum: 10000 })
  expect(schema.properties.truncated.type).toBe('boolean')
  expect(schema.properties.count_limit).toMatchObject({ type: 'integer', const: 10000 })
  expect(schema.properties.deletable.type).toBe('boolean')
  expect(schema.properties.impact_token.pattern).toBe('^[0-9a-f]{64}$')
})

it('declares deleteReviewedAdminIdentity with a token-only body and 204, 400, 403, 404, 409', () => {
  const operation = contract.paths[DELETE_PATH]?.delete
  expect(operation?.operationId).toBe('deleteReviewedAdminIdentity')
  expect(operation.requestBody.content['application/json'].schema).toEqual({ $ref: '#/components/schemas/ReviewIdentityDeleteRequest' })
  for (const status of ['204', '400', '403', '404', '409']) expect(operation.responses).toHaveProperty(status)
  expect(operation.responses['204'].content).toBeUndefined()
  const body = contract.components.schemas.ReviewIdentityDeleteRequest
  expect(body.additionalProperties).toBe(false)
  expect(body.required).toEqual(['expected_impact_token'])
  expect(Object.keys(body.properties)).toEqual(['expected_impact_token'])
  expect(body.properties.expected_impact_token.pattern).toBe('^[0-9a-f]{64}$')
})
