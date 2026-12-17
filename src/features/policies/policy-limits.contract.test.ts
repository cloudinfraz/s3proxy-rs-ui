import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { POLICY_DESCRIPTION_MAX, POLICY_NAME_HTML_PATTERN, POLICY_NAME_MAX, POLICY_NAME_PATTERN } from './policy-limits'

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

describe('HTML pattern', () => {
  it('compiles under the v flag and accepts exactly what the contract regex accepts', () => {
    const html = new RegExp(`^(?:${POLICY_NAME_HTML_PATTERN})$`, 'v')
    const contract = new RegExp(`^${POLICY_NAME_PATTERN}$`)
    for (const value of ['a', 'a-b', 'a.b_c', 'a b', 'a/b', '', 'é', 'a'.repeat(128), 'a'.repeat(129)]) expect(html.test(value), value).toBe(contract.test(value))
  })
})
