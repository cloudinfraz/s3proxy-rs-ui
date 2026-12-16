import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { POLICY_DESCRIPTION_MAX, POLICY_NAME_MAX, POLICY_NAME_PATTERN } from './policy-limits'

type Prop = { maxLength?: number; minLength?: number; pattern?: string }
const schemas = (JSON.parse(readFileSync(new URL('../../../contracts/admin-openapi.json', import.meta.url), 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, Prop> }> } }).components.schemas

describe('policy field limits match the pinned contract', () => {
  it.each(['AdminPolicyCreateRequest', 'CreatePolicyRequest'])('%s name and description', schema => {
    expect(schemas[schema].properties.name).toMatchObject({ minLength: 1, maxLength: POLICY_NAME_MAX, pattern: `^${POLICY_NAME_PATTERN}$` })
    expect(schemas[schema].properties.description.maxLength).toBe(POLICY_DESCRIPTION_MAX)
  })
  it.each(['UpdatePolicyRequest', 'AdminPolicyUpdate'])('%s description', schema => {
    expect(schemas[schema].properties.description.maxLength).toBe(POLICY_DESCRIPTION_MAX)
    expect(schemas[schema].properties.name).toBeUndefined()
  })
  it('response description stays unbounded by backend design', () => {
    expect(schemas.AdminPolicySummary.properties.description.maxLength).toBeUndefined()
  })
})
