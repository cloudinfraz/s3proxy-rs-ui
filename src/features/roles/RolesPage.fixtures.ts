// Synthetic role pages for the RolesPage list tests (no real data). Test support only: it does not name any search parameter.
import type { Schema } from '../../api/control'

export const limits: Schema['IamRoleLimits'] = { min_duration_seconds: 3600, max_duration_seconds: 43200, max_retirement_batch: 1000, retained_count_cap: 1000, default_page_size: 100, max_page_size: 200 }
export const pad = (value: number) => String(value).padStart(3, '0')
export const roleRow = (id: string, name: string): Schema['AdminIamRole'] => ({ id, role_id: `AROA${id}`, account_id: '123456789012', role_path: '/', role_name: name, role_arn: `arn:aws:iam::123456789012:role/${name}`, resource_credential_id: '11111111-1111-4111-8111-111111111111', max_session_duration_seconds: 3600, enabled: true, lifecycle_revision: 1, trust_revision: 2, attachment_revision: 3, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
export const rolePage = (items: Schema['AdminIamRole'][], next: string | null): Schema['AdminIamRolePage'] => ({ items, next_after_id: next, limits })

/** 130 "Report-NNN" roles, "Admin_ops", "ci+deploy" and "Zeta", in id order (ids r-NNN sort like the names). */
export function roleCatalog(): Schema['AdminIamRole'][] {
  return [
    roleRow('a-001', 'Admin_ops'), roleRow('a-002', 'ci+deploy'), roleRow('a-003', 'Zeta'),
    ...Array.from({ length: 130 }, (_, index) => roleRow(`r-${pad(index + 1)}`, `Report-${pad(index + 1)}`)),
  ]
}
