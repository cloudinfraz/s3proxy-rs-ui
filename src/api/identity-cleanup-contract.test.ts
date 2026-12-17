import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { responseValidators } from './generated/validators'
import { identityCleanupCapability } from '../features/identities/identity-cleanup-capability'
import { identitySearchFields } from '../features/identities/identity-search'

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

// FR-065, FR-063: the page offers the view and the total only while the pinned contract declares them.
it('enables the identity cleanup view and total exactly when the pinned contract declares them', () => {
  const operation = Object.values(contract.paths as Json).map(path => path.get).find(get => get?.operationId === 'listIdentityProjectionPage')
  expect(identityCleanupCapability.unmappedFilter).toBe((operation.parameters as Json[]).some(item => item.name === 'mapping_state'))
  expect(identityCleanupCapability.serverCount).toBe(contract.paths['/admin/ui/identities/cleanup-summary']?.get?.operationId === 'getAdminIdentityCleanupSummary')
})

// 009 US5 (T015, FR-150): the search is offered only while the pinned contract declares both prefix parameters, with these exact rules.
it('offers the identity search exactly when the pinned contract declares its parameters, with the declared patterns', () => {
  const operation = Object.values(contract.paths as Json).map(path => path.get).find(get => get?.operationId === 'listIdentityProjectionPage')
  const parameter = (name: string) => (operation.parameters as Json[]).find(item => item.name === name)
  expect(identityCleanupCapability.search).toBe(Boolean(parameter('s3_access_key_prefix') && parameter('azure_account_prefix')))
  for (const field of Object.values(identitySearchFields)) {
    const declared = parameter(field.param)
    expect(declared?.in).toBe('query')
    expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: field.maxLength, pattern: field.pattern.source })
  }
})

// US6 (T016) mounts the filter and the count on the S3 identities page only (query options, capability flags and the data hook).
it('uses the identity cleanup filter and count only in the identities page code', () => {
  const root = join(process.cwd(), 'src')
  const files = (readdirSync(root, { recursive: true }) as string[])
    .filter(path => /\.(?:ts|tsx)$/.test(path) && !/\.(?:test|type-test|fixtures)\.(?:ts|tsx)$/.test(path) && !/(?:^|\/)(?:generated\/|schema\.d\.ts$)/.test(path))
  const users = files.filter(path => /getAdminIdentityCleanupSummary|mapping_state/.test(readFileSync(join(root, path), 'utf8'))).map(path => path.replaceAll('\\', '/')).sort()
  expect(users).toEqual(['api/control.ts', 'features/identities/identity-cleanup-capability.ts', 'features/identities/use-identity-data.ts'])
})
