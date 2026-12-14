import type { PolicySummary } from './policy-state'

// Synthetic data only. Never copy real policy names, ids or tokens here.
export type PolicyFixtureOptions = Partial<PolicySummary> & { id: string; name: string }

export function policy(options: PolicyFixtureOptions): PolicySummary {
  return { description: null, revision: 1, built_in: false, deletable: true, credential_attachment_count: 0, role_attachment_count: 0, updated_at: '2026-01-01T00:00:00Z', ...options }
}

const pad = (value: number) => String(value).padStart(3, '0')

/** A realistic 100-row page: 2 unattached, 55 attached to identities, 43 attached to roles (3 of those built in). Unattached rows sit at positions 7 and 63. */
export function mixedPage(): PolicySummary[] {
  const rows: PolicySummary[] = []
  let identityLeft = 55
  let roleLeft = 43
  for (let index = 1; index <= 100; index += 1) {
    const id = `mixed-${pad(index)}`
    if (index === 7 || index === 63) rows.push(policy({ id, name: `Unattached${pad(index)}` }))
    else if (roleLeft > 0 && (index % 2 === 0 || identityLeft === 0)) { roleLeft -= 1; rows.push(policy({ id, name: `RoleAttached${pad(index)}`, role_attachment_count: 2, ...(roleLeft >= 40 ? { built_in: true, deletable: false } : {}) })) }
    else { identityLeft -= 1; rows.push(policy({ id, name: `IdentityAttached${pad(index)}`, credential_attachment_count: 3 })) }
  }
  return rows
}

/** 34 candidates interleaved with 10 attached rows, in a fixed page order. */
export function candidatePage(): PolicySummary[] {
  const rows: PolicySummary[] = []
  for (let index = 1; index <= 34; index += 1) {
    rows.push(policy({ id: `cand-${pad(index)}`, name: `Candidate${pad(index)}` }))
    if (index % 3 === 0 && index <= 30) rows.push(policy({ id: `att-${pad(index)}`, name: `Attached${pad(index)}`, credential_attachment_count: 1 }))
  }
  return rows
}

export function page(items: PolicySummary[], nextAfterId: string | null = null) {
  return { items, next_after_id: nextAfterId, default_page_size: 100, max_page_size: 200 }
}
