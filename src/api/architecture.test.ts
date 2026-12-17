import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { operationMetadata } from './generated/operations'

const sourceRoot = join(process.cwd(), 'src')
function productionFiles(directory = sourceRoot): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'generated' ? [] : productionFiles(path)
    return /\.(?:ts|tsx)$/.test(entry.name) && !/\.(?:test|type-test)\.(?:ts|tsx)$/.test(entry.name) ? [path] : []
  })
}

const files = productionFiles()
const contents = files.map(path => ({ path: relative(process.cwd(), path), source: readFileSync(path, 'utf8') }))

describe('API architecture boundary', () => {
  it('prevents API imports from features and feature access to private transport', () => {
    const apiFeatureImports = contents.filter(file => file.path.startsWith('src/api/') && /from ['"][^'"]*features\//.test(file.source))
    const featureTransportImports = contents.filter(file => file.path.startsWith('src/features/') && /import\s*\{[^}]*\b(?:api|requestTransport)\b[^}]*\}\s*from ['"][^'"]*api\/client['"]/.test(file.source))
    expect(apiFeatureImports.map(file => file.path)).toEqual([])
    expect(featureTransportImports.map(file => file.path)).toEqual([])
  })

  it('maps every literal operation invocation to generated OpenAPI metadata', () => {
    const operationIds = contents.flatMap(file => [...file.source.matchAll(/invokeOperation\(['"]([^'"]+)['"]/g)].map(match => match[1]))
    const unknown = operationIds.filter(operationId => !(operationId in operationMetadata))
    // US4 (#191): +1 invocation and +1 operation id, getAdminPolicyCleanupSummary on Managed policies.
    // 009 T004-T006: +4 invocations and +1 operation id (the exact finder lookups): getCredential, and one more call each of
    // getIdentityProjection, getBackendProjection and getAdminDirectBucketPolicy (already invoked elsewhere).
    // US6 (#195): +1 invocation and +1 operation id, getAdminIdentityCleanupSummary on S3 identities.
    // T019 (#246): -1 invocation, the two listAdminRoles calls (IAM roles, Temporary credentials) became the one in use-role-list.ts.
    // T022 (#249): +1 invocation, the backend picker search page (listBackendOptions with the declared name prefix, in backend-selector.tsx).
    // T014 (#241): +2 invocations, the policy picker typeahead (listAdminPolicies, listRolePolicyOptions; both already invoked elsewhere).
    // T016 (#243): +1 invocation, the identity picker typeahead (listIdentityProjectionPage; already invoked elsewhere).
    expect(operationIds).toHaveLength(85)
    expect(new Set(operationIds).size).toBe(68)
    expect(unknown).toEqual([])
  })

  it('requires every production query function to accept a signal', () => {
    const violations = contents.flatMap(file => [...file.source.matchAll(/queryFn\s*:\s*(?:async\s*)?\(([^)]*)\)/g)]
      .filter(match => !match[1].includes('signal'))
      .map(() => file.path))
    expect(violations).toEqual([])
  })

  it('does not reintroduce a generic resource CRUD layer', () => {
    const apiModules = contents.filter(file => file.path.startsWith('src/api/')).map(file => file.path.replace('src/api/', '')).sort()
    expect(apiModules).toEqual(['client.ts', 'control.ts', 'operations.ts', 'parameters.ts', 'query-keys.ts', 'schema.d.ts', 'stale-csrf.ts'])
    expect(existsSync(join(sourceRoot, 'features', 'resources'))).toBe(false)
    const generic = contents.filter(file => /\b(?:ResourcePage|fetchResourceRows|normalizeResourceRows)\b|from ['"][^'"]*(?:api\/resources|features\/resources)/.test(file.source))
    expect(generic.map(file => file.path)).toEqual([])
  })

  it('keeps the unbounded identity inventory operation out of production consumers', () => {
    const consumers = contents.filter(file => file.path !== 'src/api/schema.d.ts' && /\blistIdentityProjections\b|controlQueries\.identities\b|['"`]\/admin\/ui\/identities['"`]/.test(file.source))
    expect(consumers.map(file => file.path)).toEqual([])
  })
})
