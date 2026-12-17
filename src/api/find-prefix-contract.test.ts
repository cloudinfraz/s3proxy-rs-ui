import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { expect, it } from 'vitest'
import { isRoleSearchTerm, roleNameSearchDeclared, roleSearchMaxLength } from '../features/roles/role-search'
import { isMappingSearchTerm, mappingSearchDeclared, mappingSearchMaxLength } from '../features/buckets/mapping-search'
import { bucketPolicySearchDeclared, bucketSearchMaxLength, isBucketSearchTerm } from '../features/policies/bucket-policy-search'
import { backendSearchDeclared, backendSearchMaxLength, isBackendSearchTerm } from '../features/backends/backend-search'
import { POLICY_PICKER_LIMIT, policyPickerSearchDeclared } from '../features/policies/policy-picker-search'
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

// Production-call guard (#239): the pin declares the prefix parameters; each parameter may be named only at its own send point.
// `name_prefix` only by the Managed policies page (T013 #240); the two identity parameters only by the S3 identities search (T015 #242):
// the query option, the field table and the page tests' synthetic backend (a fixtures file, so it is not matched as a test by name).
// The phase 2 parameters are authorized one send point each (T019-T022); listBackendOptions name_prefix only in BACKEND_NAME_PREFIX_SENDERS (T022).
const NAME_PREFIX = /\bname_prefix\b/
const IDENTITY_PREFIXES = /\b(?:s3_access_key_prefix|azure_account_prefix)\b/
const BUCKET_PREFIX = /\bbucket_prefix\b/
const ROLE_PREFIX = /\brole_name_prefix\b/
const VIRTUAL_BUCKET_PREFIX = /\bvirtual_bucket_name_prefix\b/
// T014 #241: the policy picker typeahead sends name_prefix from one file (listAdminPolicies for identity attach, listRolePolicyOptions for role attach).
export const NAME_PREFIX_SENDERS = ['src/features/policies/ManagedPolicies.tsx', 'src/features/policies/policy-picker-search.ts']
export const BACKEND_NAME_PREFIX_SENDERS = ['src/features/backends/backend-selector.tsx'] // T022 #249: the backend picker's search page (listBackendOptions); its dialogs and finder never name the parameter
export const VIRTUAL_BUCKET_PREFIX_SENDERS = ['src/features/buckets/VirtualMappingsPage.tsx']
export const ROLE_PREFIX_SENDERS = ['src/features/roles/use-role-list.ts'] // T019 #246: the one hook behind the IAM roles page and the Temporary credentials role list (their synthetic backends are test files)
export const BUCKET_PREFIX_SENDERS = ['src/features/policies/BucketPolicies.tsx']
// T016 #243: the identity picker typeahead sends the two identity parameters from identity-picker-search.ts (listIdentityProjectionPage with the consumer's access_mode).
export const IDENTITY_PREFIX_SENDERS = ['src/api/control.ts', 'src/features/identities/identity-search.ts', 'src/features/identities/identity-picker-search.ts', 'src/features/identities/IdentitiesPage.cleanup.fixtures.tsx']
const isProduction = (path: string) =>
  /\.(?:ts|tsx|js|jsx|mjs)$/.test(path) && !/\.(?:test|spec|type-test)\.[a-z]+$/.test(path) && !/(?:^|\/)generated\//.test(path) && !path.endsWith('schema.d.ts')
export function prefixSenders(files: { path: string, source: string }[], allowed: { name: readonly string[], identity: readonly string[], bucket?: readonly string[], role?: readonly string[], virtualBucket?: readonly string[], backendName?: readonly string[] } = { name: [], identity: [] }): string[] {
  return files.filter(file => isProduction(file.path) && ((NAME_PREFIX.test(file.source) && !allowed.name.includes(file.path) && !(allowed.backendName ?? []).includes(file.path)) || (IDENTITY_PREFIXES.test(file.source) && !allowed.identity.includes(file.path)) || (BUCKET_PREFIX.test(file.source) && !(allowed.bucket ?? []).includes(file.path)) || (ROLE_PREFIX.test(file.source) && !(allowed.role ?? []).includes(file.path)) || (VIRTUAL_BUCKET_PREFIX.test(file.source) && !(allowed.virtualBucket ?? []).includes(file.path)))).map(file => file.path)
}

function sourceFiles(directory: string): { path: string, source: string }[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? sourceFiles(path) : [{ path: relative(process.cwd(), path).split(sep).join('/'), source: readFileSync(path, 'utf8') }]
  })
}

const SEARCH_SENDERS = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS, role: ROLE_PREFIX_SENDERS, virtualBucket: VIRTUAL_BUCKET_PREFIX_SENDERS, backendName: BACKEND_NAME_PREFIX_SENDERS }
it('only the listed search features send their own prefix parameter (tests and generated files excluded)', () => {
  expect(prefixSenders(sourceFiles(join(process.cwd(), 'src')), SEARCH_SENDERS)).toEqual([])
})

it('guard blocks synthetic early enablement', () => {
  const call = (query: string) => `await invokeOperation('listAdminPolicies', { parameters: { query: ${query} }, signal })`
  const blocked = [
    { path: 'src/features/policies/ManagedPolicies.tsx', source: call('{ limit: 100, name_prefix: term }') },
    { path: 'src/features/roles/RoleDialog.tsx', source: `invokeOperation('listRolePolicyOptions', { parameters: { query: { name_prefix: 'a' } } })` },
    { path: 'src/features/identities/IdentitiesPage.tsx', source: `const query = { s3_access_key_prefix: key, limit: 100 }` },
    { path: 'src/api/other.ts', source: `const query = { name_prefix: key, limit: 100 }` },
    { path: 'src/features/buckets/OtherPage.tsx', source: `const query = { virtual_bucket_name_prefix: key, limit: 100 }` },
    { path: 'src/features/identities/useFind.ts', source: `const q = { ...base, azure_account_prefix: account }` },
    { path: 'src/features/find/url.ts', source: 'fetch(`/admin/policies?name_prefix=${term}`)' },
  ]
  expect(prefixSenders(blocked)).toEqual(blocked.map(file => file.path))
})

it('guard authorizes by parameter and send point', () => {
  const identity = `{ s3_access_key_prefix: term, azure_account_prefix: term }`
  const name = `{ name_prefix: term }`
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS }
  expect(prefixSenders([...IDENTITY_PREFIX_SENDERS.map(path => ({ path, source: identity })), ...NAME_PREFIX_SENDERS.map(path => ({ path, source: name }))], allowed)).toEqual([])
  // Each parameter is blocked at the other feature's send points and everywhere else.
  expect(prefixSenders([{ path: 'src/api/control.ts', source: name }, { path: NAME_PREFIX_SENDERS[0], source: identity }, { path: 'src/features/roles/RoleDialog.tsx', source: name }], allowed))
    .toEqual(['src/api/control.ts', NAME_PREFIX_SENDERS[0], 'src/features/roles/RoleDialog.tsx'])
})

it('guard authorizes virtual_bucket_name_prefix only at its own send point (T020 #247)', () => {
  const source = '{ virtual_bucket_name_prefix: term }'
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS, virtualBucket: VIRTUAL_BUCKET_PREFIX_SENDERS }
  expect(prefixSenders(VIRTUAL_BUCKET_PREFIX_SENDERS.map(path => ({ path, source })), allowed)).toEqual([])
  expect(prefixSenders([{ path: 'src/features/policies/ManagedPolicies.tsx', source }, { path: 'src/api/control.ts', source }], allowed)).toEqual(['src/features/policies/ManagedPolicies.tsx', 'src/api/control.ts'])
  // The send point is not authorized for the other parameters.
  expect(prefixSenders([{ path: VIRTUAL_BUCKET_PREFIX_SENDERS[0], source: '{ name_prefix: term }' }, { path: VIRTUAL_BUCKET_PREFIX_SENDERS[0], source: '{ bucket_prefix: term }' }], allowed)).toEqual([VIRTUAL_BUCKET_PREFIX_SENDERS[0], VIRTUAL_BUCKET_PREFIX_SENDERS[0]])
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

it('guard blocks production use of the phase 2 parameters (bucket_prefix only at its send point)', () => {
  const blocked = ['role_name_prefix', 'virtual_bucket_name_prefix', 'bucket_prefix', 'name_prefix'].map(name => ({ path: `src/features/x/${name}.ts`, source: `const q = { limit: 100, ${name}: term }` }))
  expect(prefixSenders(blocked)).toEqual(blocked.map(file => file.path))
  // An authorized search sender is authorized for its own parameter only, not for the phase 2 parameters.
  const sender = 'src/features/policies/ManagedPolicies.tsx'
  expect(prefixSenders([{ path: sender, source: '{ name_prefix: term }' }], { name: [sender], identity: [] })).toEqual([])
  for (const name of ['role_name_prefix', 'virtual_bucket_name_prefix', 'bucket_prefix']) expect(prefixSenders([{ path: sender, source: `{ ${name}: term }` }], { name: [sender], identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS })).toEqual([sender])
  // bucket_prefix is authorized at its own send point only, and that point may not send another parameter.
  const bucket = BUCKET_PREFIX_SENDERS[0]
  expect(prefixSenders([{ path: bucket, source: '{ bucket_prefix: term }' }], { name: [sender], identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS })).toEqual([])
  expect(prefixSenders([{ path: bucket, source: '{ name_prefix: term }' }, { path: bucket, source: '{ role_name_prefix: term }' }], { name: [sender], identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS })).toEqual([bucket, bucket])
  expect(prefixSenders([{ path: sender, source: '{ bucket_prefix: term }' }], { name: [sender], identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS })).toEqual([sender])
})

it('the policy name search is declared exactly as the UI sends it (T013 #240)', () => {
  const declared = param('listAdminPolicies', 'name_prefix')
  expect(policyNameSearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: policySearchMaxLength, pattern: '^[A-Za-z0-9_.-]{1,128}$' })
  expect(declared?.required).toBe(false)
  for (const sample of ['a', 'A_b.c-1', 'a'.repeat(128), '', 'a b', 'a/b', 'é', 'a'.repeat(129)]) expect(isPolicySearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})

it('the bucket policy search is declared exactly as the UI sends it (T021 #248)', () => {
  const declared = param('listAdminBucketPolicies', 'bucket_prefix')
  expect(bucketPolicySearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: bucketSearchMaxLength, pattern: '^[A-Za-z0-9.-]{1,63}$' })
  expect(declared?.required).toBe(false)
  for (const sample of ['a', 'A.b-1', 'a'.repeat(63), '', 'a b', 'a_b', 'a/b', 'é', 'a'.repeat(64)]) expect(isBucketSearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})

it('role_name_prefix is authorized only at its send point (T019 #246), and that send point is not authorized for any other prefix parameter', () => {
  const role = '{ role_name_prefix: term }'
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS, role: ROLE_PREFIX_SENDERS }
  expect(prefixSenders(ROLE_PREFIX_SENDERS.map(path => ({ path, source: role })), allowed)).toEqual([])
  expect(prefixSenders([{ path: 'src/features/sts/TemporaryCredentialsPage.tsx', source: role }, { path: 'src/features/roles/RoleDialog.tsx', source: role }, { path: NAME_PREFIX_SENDERS[0], source: role }], allowed))
    .toEqual(['src/features/sts/TemporaryCredentialsPage.tsx', 'src/features/roles/RoleDialog.tsx', NAME_PREFIX_SENDERS[0]])
  for (const other of ['{ name_prefix: term }', '{ s3_access_key_prefix: term }', '{ bucket_prefix: term }']) expect(prefixSenders([{ path: ROLE_PREFIX_SENDERS[0], source: other }], allowed)).toEqual([ROLE_PREFIX_SENDERS[0]])
})

it('the role name search is declared exactly as the UI sends it (T019 #246)', () => {
  const declared = param('listAdminRoles', 'role_name_prefix')
  expect(roleNameSearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: roleSearchMaxLength, pattern: '^[A-Za-z0-9_+=,.@-]{1,64}$' })
  expect(declared?.required).toBe(false)
  for (const sample of ['a', 'A_b+c=d,e.f@g-1', 'a'.repeat(64), '', 'a b', 'a/b', 'é', 'a'.repeat(65)]) expect(isRoleSearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})

it('the bucket routing search is declared exactly as the UI sends it (T020 #247)', () => {
  const declared = param('listVirtualMappings', 'virtual_bucket_name_prefix')
  expect(mappingSearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: mappingSearchMaxLength, pattern: '^[A-Za-z0-9-]{1,63}$' })
  expect(declared?.required).toBe(false)
  // No owner access key prefix is declared, so none is offered.
  expect((operation('listVirtualMappings').parameters as Json[]).map(item => item.name).sort()).toEqual(['after_id', 'limit', 'virtual_bucket_name_prefix'])
  for (const sample of ['a', 'A-b-1', 'a'.repeat(63), '', 'a b', 'a_b', 'a.b', 'é', 'a'.repeat(64)]) expect(isMappingSearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})

it('the virtual bucket prefix is sent only together with its own operation id (T020 P3)', () => {
  for (const file of sourceFiles(join(process.cwd(), 'src')).filter(item => isProduction(item.path) && VIRTUAL_BUCKET_PREFIX.test(item.source))) {
    expect(file.source, file.path).toContain("'listVirtualMappings'")
    expect(file.source.match(/invokeOperation\('(\w+)'/g)?.filter(call => !call.includes('listVirtualMappings') && file.source.split(call)[1]?.slice(0, 200).includes('virtual_bucket_name_prefix')), file.path).toEqual([])
  }
})

it('name_prefix on listBackendOptions is authorized only at the backend picker send point (T022 #249), by parameter and send point', () => {
  const source = '{ name_prefix: term }'
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS, bucket: BUCKET_PREFIX_SENDERS, role: ROLE_PREFIX_SENDERS, virtualBucket: VIRTUAL_BUCKET_PREFIX_SENDERS, backendName: BACKEND_NAME_PREFIX_SENDERS }
  expect(prefixSenders(BACKEND_NAME_PREFIX_SENDERS.map(path => ({ path, source })), allowed)).toEqual([])
  // Not the picker's dialogs, finder, routing hook or the shared API layer; and the picker's send point may not send another prefix parameter.
  const others = ['src/features/backends/BackendSearch.tsx', 'src/features/backends/BackendFinder.tsx', 'src/features/identities/IdentityDialogs.tsx', 'src/features/buckets/MappingDialogs.tsx', 'src/api/control.ts']
  expect(prefixSenders(others.map(path => ({ path, source })), allowed)).toEqual(others)
  for (const other of ['{ role_name_prefix: term }', '{ virtual_bucket_name_prefix: term }', '{ bucket_prefix: term }', '{ s3_access_key_prefix: term }']) expect(prefixSenders([{ path: BACKEND_NAME_PREFIX_SENDERS[0], source: other }], allowed)).toEqual([BACKEND_NAME_PREFIX_SENDERS[0]])
  // The Managed policies send point is not authorized for the backend picker's use, and the other way round.
  expect(prefixSenders([{ path: NAME_PREFIX_SENDERS[0], source }], { ...allowed, name: [] })).toEqual([NAME_PREFIX_SENDERS[0]])
})

/** Every `invokeOperation('id', ...)` call of a source with its balanced argument text. */
function invocations(source: string) {
  return [...source.matchAll(/invokeOperation\('(\w+)'/g)].map(match => {
    let depth = 0, end = match.index! + match[0].length
    for (let i = end; i < source.length; i += 1) { if (source[i] === '(') depth += 1; else if (source[i] === ')') { if (depth === 0) { end = i; break } depth -= 1 } }
    return { id: match[1], args: source.slice(match.index, end) }
  })
}
/** The operations a source sends `name_prefix` with: the call's own arguments, or a `query` variable declared with it (a shared variable counts for each call that passes it). */
function namePrefixOperations(source: string) {
  const variables = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*\{[^\n]*\bname_prefix\b/g)].map(match => match[1])
  return [...new Set(invocations(source).filter(call => NAME_PREFIX.test(call.args) || variables.some(name => new RegExp(`\\b${name}\\b(?!\\s*:)`).test(call.args))).map(call => call.id))].sort()
}

it('name_prefix is sent only by the actual calls of each send point: Managed policies listAdminPolicies, policy pickers both policy operations, backend picker listBackendOptions (T022 #249, T014 #241)', () => {
  const expected: Record<string, string[]> = {
    'src/features/policies/ManagedPolicies.tsx': ['listAdminPolicies'],
    'src/features/policies/policy-picker-search.ts': ['listAdminPolicies', 'listRolePolicyOptions'],
    [BACKEND_NAME_PREFIX_SENDERS[0]]: ['listBackendOptions'],
  }
  const senders = sourceFiles(join(process.cwd(), 'src')).filter(item => isProduction(item.path) && NAME_PREFIX.test(item.source))
  expect(senders.map(file => file.path).sort()).toEqual(Object.keys(expected).sort())
  for (const file of senders) expect(namePrefixOperations(file.source), file.path).toEqual(expected[file.path])
})

it('the name_prefix operation check sees a shared query variable and an inline one (guard blind spot of the character-window check)', () => {
  const shared = "const query = { limit: 1, name_prefix: term }\nawait invokeOperation('listAdminPolicies', { parameters: { query } })\nawait invokeOperation('listRolePolicyOptions', { parameters: { query } })\nawait invokeOperation('listIdentityProjectionPage', { parameters: { query: { limit: 1 } } })"
  expect(namePrefixOperations(shared)).toEqual(['listAdminPolicies', 'listRolePolicyOptions'])
  expect(namePrefixOperations("await invokeOperation('listBackendOptions', { parameters: { query: { name_prefix: term } } })")).toEqual(['listBackendOptions'])
})

it('the backend name search is declared exactly as the UI sends it (T022 #249)', () => {
  const declared = param('listBackendOptions', 'name_prefix')
  expect(backendSearchDeclared).toBe(declared !== undefined)
  expect(declared?.schema).toMatchObject({ type: 'string', minLength: 1, maxLength: backendSearchMaxLength, pattern: '^[A-Za-z0-9_-]{1,255}$' })
  expect(declared?.required).toBe(false)
  for (const sample of ['a', 'A_b-1', 'a'.repeat(255), '', 'a b', 'a.b', 'a/b', 'é', 'a'.repeat(256)]) expect(isBackendSearchTerm(sample), sample).toBe(new RegExp(declared!.schema.pattern).test(sample))
})

it('policyPickerSearchDeclared equals the pinned contract and the picker limit fits both operations (T014 #241, US5-8)', () => {
  const declared = ['listAdminPolicies', 'listRolePolicyOptions'].every(id => param(id, 'name_prefix') !== undefined && (param(id, 'limit')?.schema.maximum as number) >= POLICY_PICKER_LIMIT)
  expect(policyPickerSearchDeclared).toBe(declared)
})

it('guard authorizes the picker send point for name_prefix only (T014 #241)', () => {
  const picker = 'src/features/policies/policy-picker-search.ts'
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS }
  expect(prefixSenders([{ path: picker, source: '{ name_prefix: term }' }], allowed)).toEqual([])
  expect(prefixSenders([{ path: picker, source: '{ s3_access_key_prefix: term }' }, { path: 'src/features/policies/PolicyTypeahead.tsx', source: '{ name_prefix: term }' }, { path: 'src/features/roles/RoleForm.tsx', source: '{ name_prefix: term }' }], allowed))
    .toEqual([picker, 'src/features/policies/PolicyTypeahead.tsx', 'src/features/roles/RoleForm.tsx'])
})

it('guard authorizes the identity picker send point for the identity parameters only (T016 #243)', () => {
  const picker = 'src/features/identities/identity-picker-search.ts'
  const allowed = { name: NAME_PREFIX_SENDERS, identity: IDENTITY_PREFIX_SENDERS }
  expect(prefixSenders([{ path: picker, source: '{ s3_access_key_prefix: term, azure_account_prefix: term }' }], allowed)).toEqual([])
  const typeahead = 'src/features/identities/IdentityTypeahead.tsx'
  expect(prefixSenders([{ path: picker, source: '{ name_prefix: term }' }, { path: picker, source: '{ role_name_prefix: term }' }, { path: typeahead, source: '{ s3_access_key_prefix: term }' }, { path: 'src/features/roles/TrustEditor.tsx', source: '{ azure_account_prefix: term }' }, { path: 'src/features/policies/PolicyTypeahead.tsx', source: '{ s3_access_key_prefix: term }' }], allowed))
    .toEqual([picker, picker, typeahead, 'src/features/roles/TrustEditor.tsx', 'src/features/policies/PolicyTypeahead.tsx'])
})

it('the identity picker names the parameters only through the declared field table and sends only the listIdentityProjectionPage operation (T016 #243)', () => {
  const source = readFileSync(join(process.cwd(), 'src/features/identities/identity-picker-search.ts'), 'utf8')
  expect(source.match(/invokeOperation\('(\w+)'/g)).toEqual(["invokeOperation('listIdentityProjectionPage'"])
  expect(source).not.toMatch(/\bafter_id:|mapping_state/)
})
