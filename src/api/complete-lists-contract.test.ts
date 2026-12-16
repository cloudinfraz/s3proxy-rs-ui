import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// 009 US3-3 (T017): the instant filter on Azure backends and Admin API keys is honest only while these two
// list operations return the complete set in one response. If either gains a paging parameter or a next
// cursor, this test fails and the filter must be removed or replaced (US5/US6) in the same re-pin.
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const contract = JSON.parse(readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url), 'utf8')) as Json

function resolve(node: Json | undefined): Json | undefined {
  const ref = node?.$ref as string | undefined
  return ref ? resolve(ref.replace('#/', '').split('/').reduce<Json>((at, key) => at[key], contract)) : node
}

function operation(path: string) {
  const found = contract.paths[path]?.get as Json | undefined
  expect(found, path).toBeDefined()
  return found as Json
}

const cursorLike = /^(after|before|cursor|page|offset|limit|next)|(_after_|_cursor|_token)/i

for (const [id, path] of [['listBackendProjections', '/admin/ui/backends'], ['listAdminKeys', '/admin/api-keys']] as const) {
  it(`${id} stays a complete, unpaged list`, () => {
    const get = operation(path)
    expect(get.operationId).toBe(id)
    const parameters = ((get.parameters ?? []) as Json[]).map(parameter => resolve(parameter)!.name as string)
    expect(parameters.filter(name => cursorLike.test(name)), 'paging or cursor parameters').toEqual([])
    const schema = resolve(get.responses['200'].content['application/json'].schema)!
    const properties = schema.type === 'array' ? resolve(schema.items)?.properties : schema.properties
    expect(Object.keys(properties ?? {}).filter(name => cursorLike.test(name) && name !== 'count'), 'cursor fields in the response').toEqual([])
  })
}
