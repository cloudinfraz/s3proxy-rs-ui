import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { responseValidators } from './generated/validators'

// Spec 090 (PR #542) cleanup contract; the current pin is asserted in find-prefix-contract.test.ts.
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const raw = readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url))
const contract = JSON.parse(raw.toString('utf8')) as Json

it('declares mapping_state on listIdentityProjectionPage as the IdentityMappingState enum', () => {
  const operation = Object.values(contract.paths as Json).map(path => path.get).find(get => get?.operationId === 'listIdentityProjectionPage')
  const parameter = (operation.parameters as Json[]).find(item => item.name === 'mapping_state')
  expect(parameter).toMatchObject({ in: 'query', required: false })
  expect(parameter?.schema).toEqual({ $ref: '#/components/schemas/IdentityMappingState' })
  expect(contract.components.schemas.IdentityMappingState).toMatchObject({ type: 'string', enum: ['unmapped_virtual'] })
})

it('declares getAdminIdentityCleanupSummary with the AdminIdentityCleanupSummary 200 and 400 and 403', () => {
  const summary = contract.paths['/admin/ui/identities/cleanup-summary'].get
  expect(summary.operationId).toBe('getAdminIdentityCleanupSummary')
  expect(summary.parameters ?? []).toEqual([])
  expect(summary.responses['200'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/AdminIdentityCleanupSummary' })
  expect(Object.keys(summary.responses)).toEqual(expect.arrayContaining(['200', '400', '403']))
  const schema = contract.components.schemas.AdminIdentityCleanupSummary
  expect(schema.additionalProperties).toBe(false)
  expect([...schema.required].sort()).toEqual(['count_limit', 'evaluated_at', 'truncated', 'unmapped_virtual_count'])
  expect(schema.properties.count_limit).toMatchObject({ const: 10000 })
  const validate = responseValidators.getAdminIdentityCleanupSummary?.[200]
  const valid = { unmapped_virtual_count: 12, truncated: false, count_limit: 10000, evaluated_at: '2026-12-16T10:00:00Z' }
  expect(validate?.(valid)).toBe(true)
  expect(validate?.({ ...valid, extra: 1 })).toBe(false)
  const { truncated: _, ...missing } = valid
  expect(validate?.(missing)).toBe(false)
})
