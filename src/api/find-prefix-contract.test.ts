import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Contract-only re-pin to the served document of backend spec 091 phase 1 (PR #548, merge e3b3d371).
// The prefix parameters are inline on each operation: assert per operation, never via a shared parameter.
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const raw = readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url))
const contract = JSON.parse(raw.toString('utf8')) as Json
const pin = JSON.parse(readFileSync(new URL('../../contracts/backend-contract.json', import.meta.url), 'utf8')) as Json

function operation(id: string): Json {
  const found = Object.values(contract.paths as Json).flatMap(path => Object.values(path as Json)).find(op => op?.operationId === id)
  if (!found) throw new Error(`missing operation ${id}`)
  return found
}
function param(id: string, name: string): Json | undefined {
  return (operation(id).parameters as Json[]).find(item => item.name === name)
}

it('pins the served OpenAPI document of backend spec 091 phase 1 (e3b3d371)', () => {
  expect(pin.backend_revision).toBe('e3b3d371db5eb8510b50c8bcee938453d84355cd')
  expect(pin.openapi_sha256).toBe('dc821fdbd074e541e88095e5cf08acab271d0972b2c29e2cdc8cf0a0fbefacae')
  expect(createHash('sha256').update(raw).digest('hex')).toBe(pin.openapi_sha256)
})

it.each([
  ['listAdminPolicies', 'name_prefix', 128, '^[A-Za-z0-9_.-]{1,128}$'],
  ['listRolePolicyOptions', 'name_prefix', 128, '^[A-Za-z0-9_.-]{1,128}$'],
  ['listIdentityProjectionPage', 's3_access_key_prefix', 20, '^[A-Za-z0-9]{1,20}$'],
  ['listIdentityProjectionPage', 'azure_account_prefix', 255, '^[!-~]{1,255}$'],
])('declares inline optional %s.%s (1-%i, %s)', (id, name, max, pattern) => {
  const parameter = param(id, name)
  expect(parameter).toMatchObject({ in: 'query', required: false })
  expect(parameter?.$ref).toBeUndefined()
  expect(parameter?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: max, pattern })
})

it.each(['listAdminPolicies', 'listRolePolicyOptions', 'listIdentityProjectionPage'])('documents 409 on %s', id => {
  expect(Object.keys(operation(id).responses)).toContain('409')
})

it.each(['getCredential', 'getPolicy'])('documents 404 on %s', id => {
  expect(Object.keys(operation(id).responses)).toContain('404')
})
