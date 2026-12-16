import type { PolicyDetail, PolicySummary } from './policy-state'

// Synthetic data only. Never copy real policy names, ids or tokens here.
// Seven option pages in ascending id order: pages 1-6 hold 100 policies, page 7 holds 40.
// The owner's case: "smoke-1215b-b" sits on page 7, so it is not on the first page an operator sees.

export const wantedName = 'smoke-1215b-b'
export const pageCount = 7
const lastPageSize = 40

const pad = (value: number, width: number) => String(value).padStart(width, '0')

export function policyId(index: number) {
  return `00000000-0000-4000-8000-${pad(index, 12)}`
}

/** Option page number (1-based) and position on it of the wanted policy. */
export const wantedPage = 7
export const wantedIndex = 600 + 17

export function summary(index: number, overrides: Partial<PolicySummary> = {}): PolicySummary {
  return {
    id: policyId(index),
    name: index === wantedIndex ? wantedName : `policy-${pad(index, 4)}`,
    description: null,
    revision: index === wantedIndex ? 5 : 1,
    built_in: false,
    deletable: true,
    credential_attachment_count: 0,
    role_attachment_count: 0,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

export const wanted = summary(wantedIndex)

/** Cursor that the server returns to reach option page `page` (page 1 has no cursor). */
export function cursorFor(page: number) {
  return page === 1 ? null : policyId((page - 1) * 100)
}

/** The synthetic `listAdminPolicies` response for the given `after_id` (undefined = page 1). */
export function policyPage(afterId: string | undefined) {
  const page = afterId === undefined ? 1 : Number(afterId.slice(-12)) / 100 + 1
  if (!Number.isInteger(page) || page < 1 || page > pageCount) throw new Error(`unexpected cursor ${afterId}`)
  const size = page === pageCount ? lastPageSize : 100
  const first = (page - 1) * 100 + 1
  const items = Array.from({ length: size }, (_, offset) => summary(first + offset))
  return { items, next_after_id: page < pageCount ? cursorFor(page + 1) : null, default_page_size: 100, max_page_size: 200 }
}

export function policyDetail(policy: PolicySummary = wanted): PolicyDetail {
  return { policy, document: { Version: '2012-10-17', Statement: [] }, impact_token: 'f'.repeat(64) }
}

/** The `getPolicy` (PolicyResponse) body for a summary: no revision, includes the document. */
export function policyResponse(policy: PolicySummary = wanted) {
  return { id: policy.id, name: policy.name, description: policy.description, document: { Version: '2012-10-17', Statement: [] }, created_at: '2026-01-01T00:00:00Z', updated_at: policy.updated_at }
}
