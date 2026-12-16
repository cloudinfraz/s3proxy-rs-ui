import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// 009 US3-3 (T017): the instant filter on Azure backends and Admin API keys is honest only while these two
// list operations return the complete set in one response. If either gains a paging parameter or a next
// cursor, this test fails and the filter must be removed or replaced (US5/US6) in the same re-pin.
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const contract = JSON.parse(readFileSync(new URL('../../contracts/admin-openapi.json', import.meta.url), 'utf8')) as Json

function resolveIn(doc: Json, node: Json | undefined): Json | undefined {
  const ref = node?.$ref as string | undefined
  return ref ? resolveIn(doc, ref.replace('#/', '').split('/').reduce<Json>((at, key) => at[key], doc)) : node
}

const cursorLike = /^(after|before|cursor|page|offset|limit|next)|(_after_|_cursor|_token)/i

/** Effective GET parameters (Path Item level plus operation level, local $refs resolved) and the response fields that look like paging. */
function pagingFindings(doc: Json, path: string) {
  const item = doc.paths[path] as Json | undefined
  const get = item?.get as Json | undefined
  expect(get, path).toBeDefined()
  const parameters = [...(item!.parameters ?? []), ...(get!.parameters ?? [])] as Json[]
  const names = parameters.map(parameter => resolveIn(doc, parameter)!.name as string)
  const schema = resolveIn(doc, get!.responses['200'].content['application/json'].schema)!
  const properties = schema.type === 'array' ? resolveIn(doc, schema.items)?.properties : schema.properties
  return {
    operationId: get!.operationId as string,
    parameters: names.filter(name => cursorLike.test(name)),
    fields: Object.keys(properties ?? {}).filter(name => cursorLike.test(name) && name !== 'count'),
  }
}

const lists = [['listBackendProjections', '/admin/ui/backends'], ['listAdminKeys', '/admin/api-keys']] as const

for (const [id, path] of lists) {
  it(`${id} stays a complete, unpaged list`, () => {
    const found = pagingFindings(contract, path)
    expect(found.operationId).toBe(id)
    expect(found.parameters, 'paging or cursor parameters').toEqual([])
    expect(found.fields, 'cursor fields in the response').toEqual([])
  })

  // Counter-examples: the guard must fail for every way a cursor can reach the list.
  describe(`${id} guard counter-examples`, () => {
    const mutate = (change: (item: Json, doc: Json) => void) => {
      const doc = structuredClone(contract)
      change(doc.paths[path], doc)
      return pagingFindings(doc, path)
    }
    const after = { name: 'after_id', in: 'query', required: false, schema: { type: 'string' } }
    it('catches a path-level query parameter', () => {
      expect(mutate(item => { item.parameters = [...(item.parameters ?? []), after] }).parameters).toEqual(['after_id'])
    })
    it('catches a path-level $ref parameter', () => {
      expect(mutate((item, doc) => {
        doc.components.parameters = { ...doc.components.parameters, ProbeAfter: after }
        item.parameters = [...(item.parameters ?? []), { $ref: '#/components/parameters/ProbeAfter' }]
      }).parameters).toEqual(['after_id'])
    })
    it('catches a parameter directly on GET', () => {
      expect(mutate(item => { item.get.parameters = [...(item.get.parameters ?? []), after] }).parameters).toEqual(['after_id'])
    })
    it('catches next_after_id in the response', () => {
      // Wrap whatever the list returns in a page envelope that carries a next cursor.
      expect(mutate(item => {
        const content = item.get.responses['200'].content['application/json']
        content.schema = { type: 'object', properties: { items: content.schema, next_after_id: { type: 'string' } } }
      }).fields).toContain('next_after_id')
    })
  })
}
