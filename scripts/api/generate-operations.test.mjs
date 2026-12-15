import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { collectOperations, generateArtifacts, writeArtifacts } from './generate-operations.mjs'

const contractUrl = new URL('../../contracts/admin-openapi.json', import.meta.url)
const contract = JSON.parse(await readFile(contractUrl, 'utf8'))
const consumedOperationIds = [
  'login', 'getSession', 'logout', 'createAdminKey', 'createCredential', 'rotateCredentialSecret',
  'getAdminOverview', 'listCredentials', 'listPolicies', 'listVirtualBuckets', 'listBackends', 'listBackendProjections',
  'listAdminKeys', 'listIdentityProjectionPage', 'getIdentityProjection', 'listBackendOptions',
  'getBackendOption', 'listVirtualMappings', 'getVirtualMapping', 'reviewMappingBackend',
  'getBackendProjection', 'getCapabilities', 'adminHealth', 'listAuditEvents', 'listAdminPolicies',
  'getAdminPolicy', 'listAdminBucketPolicies', 'getAdminDirectBucketPolicy',
  'getAdminVirtualBucketPolicy', 'listAdminIdentityPolicies', 'preflightAdminPolicies',
  'listRolePolicyOptions', 'listAdminRoles', 'getAdminRole', 'deleteBackend', 'updateCredential',
  'deleteCredential', 'createPolicy', 'deletePolicy', 'createVirtualBucket', 'deleteVirtualBucket',
  'updateAdminKey', 'deleteAdminKey', 'createBackendForUi', 'updateBackendForUi',
  'createVirtualMapping', 'updateVirtualMapping', 'deleteVirtualMapping', 'createAdminRole',
  'replaceReviewedRoleTrust', 'updateReviewedRoleSettings', 'setReviewedRoleEnabled',
  'retireReviewedRoleSessions', 'attachReviewedRolePolicy', 'detachReviewedRolePolicy',
  'deleteReviewedRole', 'validateAdminPolicyDraft', 'simulateAdminIdentityPolicies',
  'createAdminPolicy', 'updateReviewedAdminPolicy', 'deleteReviewedAdminPolicy',
  'attachReviewedAdminIdentityPolicy', 'detachReviewedAdminIdentityPolicy',
  'updateReviewedAdminDirectBucketPolicy', 'deleteReviewedAdminDirectBucketPolicy',
  'updateReviewedAdminVirtualBucketPolicy', 'deleteReviewedAdminVirtualBucketPolicy',
]

test('collects unique OpenAPI operations with exact method, path, and success metadata', () => {
  const operations = collectOperations(contract)
  assert.equal(operations.length, 105)
  assert.equal(new Set(operations.map(operation => operation.operationId)).size, operations.length)
  assert.equal(consumedOperationIds.length, 67)
  const identifiers = new Set(operations.map(operation => operation.operationId))
  assert.deepEqual(consumedOperationIds.filter(operationId => !identifiers.has(operationId)), [])

  assert.deepEqual(
    operations.find(operation => operation.operationId === 'getAdminOverview'),
    {
      operationId: 'getAdminOverview',
      method: 'GET',
      path: '/admin/ui/overview',
      responseBudget: 'object',
      successes: [{ status: 200, kind: 'json', schema: { $ref: '#/components/schemas/AdminOverviewSummary' } }],
    },
  )
  assert.deepEqual(
    operations.find(operation => operation.operationId === 'logout'),
    {
      operationId: 'logout',
      method: 'DELETE',
      path: '/admin/session',
      responseBudget: 'object',
      successes: [{ status: 204, kind: 'empty' }],
    },
  )
  assert.deepEqual(
    operations.find(operation => operation.operationId === 'getAdminPolicyCleanupSummary'),
    {
      operationId: 'getAdminPolicyCleanupSummary',
      method: 'GET',
      path: '/admin/ui/policies/cleanup-summary',
      responseBudget: 'object',
      successes: [{ status: 200, kind: 'json', schema: { $ref: '#/components/schemas/AdminPolicyCleanupSummary' } }],
    },
  )
  assert.deepEqual(
    operations.find(operation => operation.operationId === 'listAuditEventPage'),
    {
      operationId: 'listAuditEventPage',
      method: 'GET',
      path: '/admin/ui/audit-events',
      responseBudget: 'document',
      successes: [{ status: 200, kind: 'json', schema: { $ref: '#/components/schemas/AuditEventPage' } }],
    },
  )
})

test('assigns the document budget only to responses that can carry JSON documents', () => {
  const budgets = Object.fromEntries(collectOperations(contract).map(operation => [operation.operationId, operation.responseBudget]))
  for (const id of ['getAdminPolicy', 'listPolicies', 'getRole', 'getBucketPolicy', 'getAdminDirectBucketPolicy', 'controlOpenApi', 'listAuditEventPage']) {
    assert.equal(budgets[id], 'document', id)
  }
  for (const id of ['getAdminOverview', 'listAdminPolicies', 'listIdentityProjectionPage', 'getSession', 'listCredentials', 'getAdminPolicyCleanupSummary']) {
    assert.equal(budgets[id], 'object', id)
  }
  const synthetic = collectOperations({
    paths: { '/a': { get: { operationId: 'a', responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Wrapper' } } } } } } } },
    components: { schemas: { Wrapper: { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Cycle' } } } }, Cycle: { properties: { next: { $ref: '#/components/schemas/Cycle' }, doc: { $ref: '#/components/schemas/JsonValue' } } }, JsonValue: {} } },
  })
  assert.equal(synthetic[0].responseBudget, 'document')
})

test('generates standalone validators for OpenAPI 3.1 response constraints', async () => {
  const { validators } = generateArtifacts(contract)
  assert.match(validators, /validate_getIdentityProjection_200/)
  assert.doesNotMatch(validators, /from ['"]ajv(?:\/|['"])/)

  const directory = await mkdtemp(join(process.cwd(), '.tmp-s3proxy-validators-'))
  try {
    const moduleUrl = new URL(`file://${join(directory, 'validators.mjs')}`)
    await writeFile(moduleUrl, validators)
    const generated = await import(moduleUrl.href)
    const validateIdentity = generated.responseValidators.getIdentityProjection[200]
    const identity = {
      credential_id: '11111111-1111-4111-8111-111111111111',
      s3_access_key: 'synthetic-access',
      azure_account: 'account',
      access_mode: 'direct',
      use_managed_identity: true,
      versioning_enabled: false,
      default_backend_id: null,
      enabled: true,
      virtual_bucket_count: 0,
      policy_attachment_count: 0,
    }
    assert.equal(validateIdentity(identity), true)
    assert.equal(validateIdentity({ ...identity, credential_id: 'not-a-uuid' }), false)
    assert.equal(validateIdentity({ ...identity, access_mode: 'invalid' }), false)
    assert.equal(validateIdentity({ ...identity, extra: 'forbidden' }), false)

    const validateHealth = generated.responseValidators.adminHealth[200]
    assert.equal(validateHealth({ status: 'healthy' }), false)
    assert.equal(validateIdentity.errors === null || Array.isArray(validateIdentity.errors), true)
    assert.doesNotMatch(JSON.stringify(validateIdentity.errors), /synthetic-access/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('emits deterministic typed operation and validator artifacts', async () => {
  const first = generateArtifacts(contract)
  const second = generateArtifacts(contract)
  assert.equal(first.operationSource, second.operationSource)
  assert.equal(first.validators, second.validators)
  assert.equal(first.validatorDeclaration, second.validatorDeclaration)
  assert.match(first.operationSource, /satisfies Record<OperationId/)

  const directory = await mkdtemp(join(process.cwd(), '.tmp-s3proxy-generation-'))
  try {
    const operationsPath = join(directory, 'operations.ts')
    const validatorsPath = join(directory, 'validators.js')
    await writeArtifacts(contract, operationsPath, validatorsPath)
    assert.equal(await readFile(operationsPath, 'utf8'), first.operationSource)
    assert.equal(await readFile(validatorsPath, 'utf8'), first.validators)
    assert.equal(await readFile(join(directory, 'validators.d.ts'), 'utf8'), first.validatorDeclaration)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('the committed validators load under native Node ESM and enforce string length limits', () => {
  // Regression: Ajv standalone emits CommonJS require() for runtime helpers such as ucs2length.
  const validatorsPath = fileURLToPath(new URL('../../src/api/generated/validators.js', import.meta.url))
  const { validators } = generateArtifacts(contract)
  assert.doesNotMatch(validators, /\brequire\(/)
  const probe = `
    const { responseValidators } = await import(${JSON.stringify(new URL(`file://${validatorsPath}`).href)})
    const policy = { id: '00000000-0000-4000-8000-000000000001', name: 'p', description: '', revision: 1, built_in: false,
      deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z' }
    const page = items => ({ items, next_after_id: null, default_page_size: 100, max_page_size: 200 })
    const validate = responseValidators.listAdminPolicies[200]
    process.stdout.write(JSON.stringify([validate(page([policy])), validate(page([{ ...policy, name: 'a'.repeat(129) }]))]))
  `
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(output), [true, false])
})
