import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, it } from 'vitest'
import { isPolicySearchTerm, policyNameSearchDeclared, policySearchMaxLength } from '../features/policies/policy-search'

// Contract-only re-pin to the served document 01ee843f (backend spec 091 phase 2, PR 554; merge 86aea83f, validated build 7fe0277).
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

it('pins the served OpenAPI document of backend spec 091 phase 2 (PR 554, 86aea83f)', () => {
  expect(pin.backend_revision).toBe('86aea83f5e00f71650937ec643c6e14edc5381e3')
  expect(pin.openapi_sha256).toBe('01ee843f0df17fa7c72373c12486e1d4d07b778dbbe66fa70d1bf3315131371d')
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

const schemaOf = (name: string): Json => contract.components.schemas[name]
const pageEnvelope = (name: string, cursorTitle: string[]) => {
  const schema = schemaOf(name)
  expect(schema.additionalProperties).toBe(false)
  expect(schema.required).toEqual(expect.arrayContaining(['items', 'next_after_id', ...cursorTitle]))
  expect(schema.properties.next_after_id).toEqual({ format: 'uuid', type: ['string', 'null'] })
  expect(schema.properties).not.toHaveProperty('total')
  expect(schema.properties).not.toHaveProperty('count')
}

it.each(['listAdminPolicies', 'listRolePolicyOptions', 'listIdentityProjectionPage'])('%s keeps the 1-200 limit (default 100) and a uuid after_id', id => {
  expect(param(id, 'limit')?.schema).toEqual({ default: 100, maximum: 200, minimum: 1, type: 'integer' })
  expect(param(id, 'after_id')?.schema).toEqual({ format: 'uuid', type: 'string' })
})

it('declares case handling, order and cursor semantics in each prefix operation description', () => {
  for (const id of ['listAdminPolicies', 'listRolePolicyOptions']) {
    const text = operation(id).description as string
    expect(text, id).toContain('compared case-insensitively for ASCII letters')
    expect(text, id).toContain('ordered by the lower-case name (byte order) and then `id`; an exact match is first')
    expect(text, id).toContain('that row must still exist, otherwise the request fails with 409')
    expect(text, id).toContain('The cursor is not bound to the prefix')
    expect(text, id).toContain('No counts are returned')
    expect(text, id).toContain('Without `name_prefix` the operation behaves exactly as before')
    expect(text, id).toContain('503')
    expect(param(id, 'name_prefix')?.description).toContain('Case-insensitive (ASCII)')
  }
  const identity = operation('listIdentityProjectionPage').description as string
  expect(identity).toContain('(at most one; both together are rejected with 400)')
  expect(identity).toContain('compared case-insensitively for ASCII letters')
  expect(identity).toContain('ordered by the access key (stored upper case) or the lower-case Azure account (byte order) and then `id`; an exact match is first')
  expect(identity).toContain('that row must still exist, otherwise the request fails with 409')
  expect(identity).toContain('The cursor is not bound to the prefix')
  expect(identity).toContain('If the row\'s Azure account changed between pages, rows may be skipped or repeated')
  expect(identity).toContain('Without a prefix parameter the operation behaves exactly as before')
})

it('declares ordering and the exclusive seek cursor on listBackendOptions', () => {
  expect(operation('listBackendOptions').description).toContain('Ordered by `id` ascending; `after_id` is an exclusive seek key.')
  expect(param('listBackendOptions', 'limit')?.schema).toEqual({ default: 100, maximum: 200, minimum: 1, type: 'integer' })
  expect(Object.keys(param('listBackendOptions', 'after_id') ?? {})).not.toContain('$ref')
})

it('publishes the paging envelope without counts: 100 default / 200 max and a nullable uuid next_after_id', () => {
  for (const name of ['AdminPolicyPage', 'IdentityProjectionPage', 'StorageBackendOptionPage']) {
    pageEnvelope(name, ['default_page_size', 'max_page_size'])
    expect(schemaOf(name).properties).toMatchObject({ default_page_size: { const: 100 }, max_page_size: { const: 200 } })
  }
  // The role-attach selector page publishes the cursor only; its limits live on the limit parameter above.
  pageEnvelope('AdminIamRolePolicyPage', [])
  expect(schemaOf('AdminIamRolePolicyPage').properties).not.toHaveProperty('max_page_size')
})

// Production-call guard (#239): the pin declares the prefix parameters; only the features that mount a search UI may send them.
// Each such file is listed in SEARCH_SENDERS when its task merges (T013 #240: Managed policies), and is authorized for name_prefix only.
// The phase 2 parameters (role_name_prefix, virtual_bucket_name_prefix, bucket_prefix) and listBackendOptions name_prefix stay blocked until T019-T022.
const PREFIX_PARAMETERS = /\b(?:name_prefix|s3_access_key_prefix|azure_account_prefix|role_name_prefix|virtual_bucket_name_prefix|bucket_prefix)\b/
const NOT_AUTHORIZED_FOR_SEARCH_SENDERS = /\b(?:s3_access_key_prefix|azure_account_prefix|role_name_prefix|virtual_bucket_name_prefix|bucket_prefix)\b/
const isProduction = (path: string) =>
  /\.(?:ts|tsx|js|jsx|mjs)$/.test(path) && !/\.(?:test|spec|type-test)\.[a-z]+$/.test(path) && !/(?:^|\/)generated\//.test(path) && !path.endsWith('schema.d.ts')
export function prefixSenders(files: { path: string, source: string }[], allowed: readonly string[] = []): string[] {
  return files.filter(file => isProduction(file.path) && (allowed.includes(file.path) ? NOT_AUTHORIZED_FOR_SEARCH_SENDERS : PREFIX_PARAMETERS).test(file.source)).map(file => file.path)
}

function sourceFiles(directory: string): { path: string, source: string }[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? sourceFiles(path) : [{ path: relative(process.cwd(), path).split(sep).join('/'), source: readFileSync(path, 'utf8') }]
  })
}

const SEARCH_SENDERS = ['src/features/policies/ManagedPolicies.tsx']
it('only the listed search features send a prefix parameter (tests and generated files excluded)', () => {
  expect(prefixSenders(sourceFiles(join(process.cwd(), 'src')), SEARCH_SENDERS)).toEqual([])
})

it('guard blocks synthetic early enablement', () => {
  const call = (query: string) => `await invokeOperation('listAdminPolicies', { parameters: { query: ${query} }, signal })`
  const blocked = [
    { path: 'src/features/policies/ManagedPolicies.tsx', source: call('{ limit: 100, name_prefix: term }') },
    { path: 'src/features/roles/RoleDialog.tsx', source: `invokeOperation('listRolePolicyOptions', { parameters: { query: { name_prefix: 'a' } } })` },
    { path: 'src/api/control.ts', source: `const query = { s3_access_key_prefix: key, limit: 100 }` },
    { path: 'src/features/identities/useFind.ts', source: `const q = { ...base, azure_account_prefix: account }` },
    { path: 'src/features/find/url.ts', source: 'fetch(`/admin/policies?name_prefix=${term}`)' },
  ]
  expect(prefixSenders(blocked)).toEqual(blocked.map(file => file.path))
})

it('guard ignores tests, type tests and generated files but not renamed production files', () => {
  const source = `{ name_prefix: 'x' }`
  const ignored = ['src/api/x.test.ts', 'src/features/a/B.test.tsx', 'src/api/operations.type-test.ts', 'src/api/generated/operations.ts', 'src/api/generated/validators.js', 'src/api/schema.d.ts']
  expect(prefixSenders(ignored.map(path => ({ path, source })))).toEqual([])
  expect(prefixSenders([{ path: 'src/features/find/picker.fixtures.ts', source }])).toEqual(['src/features/find/picker.fixtures.ts'])
  expect(prefixSenders([{ path: 'src/features/a/noprefix.ts', source: `{ limit: 100, after_id: cursor, mapping_state: 'unmapped_virtual' }` }])).toEqual([])
})

it('declares the PR 543 credential status codes (contract only; no UI behaviour is wired to them)', () => {
  const codes = (id: string) => Object.keys(operation(id).responses as Json)
  expect(codes('createCredential')).toContain('409')
  expect(codes('updateCredential')).toContain('409')
  expect(codes('getCredential')).toContain('400')
  expect(codes('deleteCredential')).toEqual(expect.arrayContaining(['404', '409']))
  expect(typeof operation('createCredential').description).toBe('string')
  expect(typeof operation('updateCredential').description).toBe('string')
})

it.each([
  ['listAdminRoles', 'role_name_prefix', 64, '^[A-Za-z0-9_+=,.@-]{1,64}$'],
  ['listVirtualMappings', 'virtual_bucket_name_prefix', 63, '^[A-Za-z0-9-]{1,63}$'],
  ['listAdminBucketPolicies', 'bucket_prefix', 63, '^[A-Za-z0-9.-]{1,63}$'],
  ['listBackendOptions', 'name_prefix', 255, '^[A-Za-z0-9_-]{1,255}$'],
])('declares inline optional %s.%s (1-%i, %s) from backend spec 091 phase 2', (id, name, max, pattern) => {
  const parameter = param(id, name)
  expect(parameter).toMatchObject({ in: 'query', required: false })
  expect(parameter?.$ref).toBeUndefined()
  expect(parameter?.schema).toEqual({ type: 'string', minLength: 1, maxLength: max, pattern })
})

it.each(['listAdminRoles', 'listVirtualMappings', 'listBackendOptions'])('documents 409 (vanished cursor, only with a prefix) on %s', id => {
  expect(Object.keys(operation(id).responses)).toContain('409')
})

it('documents no 409 on listAdminBucketPolicies (its cursor is a value, not a row)', () => {
  expect(Object.keys(operation('listAdminBucketPolicies').responses)).not.toContain('409')
})

it('describes the phase 2 prefix behaviour on the four operations', () => {
  expect(operation('listAdminRoles').description).toContain('With `role_name_prefix`')
  expect(operation('listVirtualMappings').description).toContain('With `virtual_bucket_name_prefix`')
  expect(operation('listAdminBucketPolicies').description).toContain('With `bucket_prefix`')
  expect(operation('listBackendOptions').description).toContain('Ordered by `id` ascending; `after_id` is an exclusive seek key. With `name_prefix`')
})

it('guard blocks production use of the four phase 2 parameters', () => {
  const blocked = ['role_name_prefix', 'virtual_bucket_name_prefix', 'bucket_prefix', 'name_prefix'].map(name => ({ path: `src/features/x/${name}.ts`, source: `const q = { limit: 100, ${name}: term }` }))
  expect(prefixSenders(blocked)).toEqual(blocked.map(file => file.path))
  // An authorized search sender is authorized for name_prefix only, not for the phase 2 parameters.
  const sender = 'src/features/policies/ManagedPolicies.tsx'
  expect(prefixSenders([{ path: sender, source: '{ name_prefix: term }' }], [sender])).toEqual([])
  for (const name of ['role_name_prefix', 'virtual_bucket_name_prefix', 'bucket_prefix']) expect(prefixSenders([{ path: sender, source: `{ ${name}: term }` }], [sender])).toEqual([sender])
})

it('the policy name search is declared exactly as the UI sends it (T013 #240)', () => {
  const declared = param('listAdminPolicies', 'name_prefix')
  expect(policyNameSearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: policySearchMaxLength, pattern: '^[A-Za-z0-9_.-]{1,128}$' })
  expect(declared?.required).toBe(false)
  for (const sample of ['a', 'A_b.c-1', 'a'.repeat(128), '', 'a b', 'a/b', 'é', 'a'.repeat(129)]) expect(isPolicySearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})
