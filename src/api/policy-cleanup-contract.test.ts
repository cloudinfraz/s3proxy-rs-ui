import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { responseValidators } from './generated/validators'
import { policyCleanupCapability } from '../features/policies/policy-cleanup-capability'

// Contract-only re-pin to the served document of backend build 203c993 (spec 088 US4 backend).
// US4 (#190, #191) mounts the filter and the count on Managed policies; the audit page is not mounted yet (#206).
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const raw = readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url))
const contract = JSON.parse(raw.toString('utf8')) as Json
const pin = JSON.parse(readFileSync(new URL('../../contracts/backend-contract.json', import.meta.url), 'utf8')) as Json

it('pins the served OpenAPI document of backend build 203c993', () => {
  expect(pin.backend_revision).toBe('203c9932a1a8574fd6cf646e3a050a945bd2b2e2')
  expect(pin.openapi_sha256).toBe('7b27798f262bea3bf425ebdd31c9c8e3187c50e2f1b624cf1ca3d01e12dbcd48')
  expect(createHash('sha256').update(raw).digest('hex')).toBe(pin.openapi_sha256)
})

it('declares the policy cleanup summary, the unattached filter and the audit page', () => {
  expect(contract.paths['/admin/ui/policies/cleanup-summary']?.get?.operationId).toBe('getAdminPolicyCleanupSummary')
  expect(contract.paths['/admin/ui/audit-events']?.get?.operationId).toBe('listAuditEventPage')
  const parameters = contract.paths['/admin/ui/policies'].get.parameters as Json[]
  expect(parameters.find(parameter => parameter.name === 'attachment_state')).toMatchObject({ in: 'query', required: false })
})

it('accepts stored policy descriptions longer than the 1000-character write limit', () => {
  for (const name of ['AdminPolicySummary', 'PolicyResponse']) {
    expect(contract.components.schemas[name].properties.description, name).not.toHaveProperty('maxLength')
  }
  const policy = {
    id: '00000000-0000-4000-8000-000000000001', name: 'legacy', description: 'a'.repeat(1001), revision: 1, built_in: false,
    deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z',
  }
  const page = { items: [policy], next_after_id: null, default_page_size: 100, max_page_size: 200 }
  expect(responseValidators.listAdminPolicies?.[200]?.(page)).toBe(true)
})

// T010 (#189) acceptance: the exact declarations the US4 view and total rely on.
it('declares attachment_state and AdminPolicyCleanupSummary exactly as US4 requires', () => {
  const parameters = contract.paths['/admin/ui/policies'].get.parameters as Json[]
  expect(parameters.find(parameter => parameter.name === 'attachment_state')?.schema).toEqual({ $ref: '#/components/schemas/AdminPolicyAttachmentState' })
  expect(contract.components.schemas.AdminPolicyAttachmentState).toMatchObject({ type: 'string', enum: ['unattached_deletable'] })
  const summary = contract.paths['/admin/ui/policies/cleanup-summary'].get
  expect(summary.parameters ?? []).toEqual([])
  expect(summary.responses['200'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/AdminPolicyCleanupSummary' })
  expect(Object.keys(summary.responses)).toEqual(expect.arrayContaining(['200', '400', '403']))
  const schema = contract.components.schemas.AdminPolicyCleanupSummary
  expect(schema.additionalProperties).toBe(false)
  expect([...schema.required].sort()).toEqual(['count_limit', 'evaluated_at', 'truncated', 'unattached_deletable_count'])
  expect(schema.properties.unattached_deletable_count).toMatchObject({ type: 'integer', format: 'int64', minimum: 0, maximum: 10000 })
  expect(schema.properties.truncated).toEqual({ type: 'boolean' })
  expect(schema.properties.count_limit).toMatchObject({ const: 10000 })
  expect(schema.properties.evaluated_at).toMatchObject({ type: 'string', format: 'date-time' })
  const validate = responseValidators.getAdminPolicyCleanupSummary?.[200]
  const valid = { unattached_deletable_count: 137, truncated: false, count_limit: 10000, evaluated_at: '2026-12-15T14:02:00Z' }
  expect(validate?.(valid)).toBe(true)
  expect(validate?.({ ...valid, unattached_deletable_count: 10001 })).toBe(false)
  expect(validate?.({ ...valid, count_limit: 5000 })).toBe(false)
  const { truncated: _, ...missing } = valid
  expect(validate?.(missing)).toBe(false)
  expect(validate?.({ ...valid, extra: 1 })).toBe(false)
})

// FR-060, FR-061, FR-063: the page offers the view and the total only while the pinned contract declares them.
it('enables the policy cleanup view and total exactly when the pinned contract declares them', () => {
  const parameters = contract.paths['/admin/ui/policies'].get.parameters as Json[]
  expect(policyCleanupCapability.unattachedFilter).toBe(parameters.some(parameter => parameter.name === 'attachment_state'))
  expect(policyCleanupCapability.serverCount).toBe(contract.paths['/admin/ui/policies/cleanup-summary']?.get?.operationId === 'getAdminPolicyCleanupSummary')
})

// US4 (#190, #191) mounts the policy cleanup filter and count on Managed policies only; the audit page stays unmounted (#206).
it('uses the policy cleanup filter and count only on Managed policies and does not mount the audit page', () => {
  const root = join(process.cwd(), 'src')
  const files = (readdirSync(root, { recursive: true }) as string[])
    .filter(path => /\.(?:ts|tsx)$/.test(path) && !/\.(?:test|type-test)\.(?:ts|tsx)$/.test(path) && !/(?:^|\/)(?:generated\/|schema\.d\.ts$)/.test(path))
  const read = (path: string) => readFileSync(join(root, path), 'utf8')
  expect(files.filter(path => /listAuditEventPage|\/admin\/ui\/audit-events/.test(read(path)))).toEqual([])
  expect(files.filter(path => /getAdminPolicyCleanupSummary|attachment_state/.test(read(path))).map(path => path.replaceAll('\\', '/'))).toEqual(['features/policies/ManagedPolicies.tsx'])
})
