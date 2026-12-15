import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { responseValidators } from './generated/validators'

// Contract-only re-pin to the served document of backend build 203c993 (spec 088 US4 backend).
// The UI must not mount the new operations here; that work belongs to later tasks.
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

it('does not mount the new operations in production code', () => {
  const root = join(process.cwd(), 'src')
  const files = (readdirSync(root, { recursive: true }) as string[])
    .filter(path => /\.(?:ts|tsx)$/.test(path) && !/\.(?:test|type-test)\.(?:ts|tsx)$/.test(path) && !/(?:^|\/)(?:generated\/|schema\.d\.ts$)/.test(path))
  const users = files.filter(path => /getAdminPolicyCleanupSummary|listAuditEventPage|attachment_state|\/admin\/ui\/audit-events/.test(readFileSync(join(root, path), 'utf8')))
  expect(users).toEqual([])
})
