import { mixedPage, page, policy } from './ManagedPolicies.cleanup.fixtures'
import type { PolicySummary } from './policy-state'

// Synthetic data only (US4, T011/T012). Never copy real policy names, ids or tokens here.
const pad = (value: number) => String(value).padStart(3, '0')
const free = (index: number) => policy({ id: `free-${pad(index)}`, name: `Free${pad(index)}` })

/** "All" view: page 1 is the realistic mixed page (2 candidates), page 2 holds 5 more rows. */
export function allPages(): Record<string, ReturnType<typeof page>> {
  const second = [1, 2, 3, 4, 5].map(index => policy({ id: `tail-${pad(index)}`, name: `Tail${pad(index)}`, credential_attachment_count: index % 2 }))
  return { '': page(mixedPage(), 'mixed-100'), 'mixed-100': page(second) }
}

/**
 * "Unattached only" view, three server pages (100, 100, 37 rows). Page 1 also carries two rows the client
 * predicate rejects (a stale row attached to an identity and a built-in row), to prove they are never selectable.
 */
export function unattachedPages(): Record<string, ReturnType<typeof page>> {
  const first: PolicySummary[] = []
  for (let index = 1; index <= 98; index += 1) {
    first.push(free(index))
    if (index === 4) first.push(policy({ id: 'free-004a', name: 'StaleAttached', credential_attachment_count: 1 }))
    if (index === 5) first.push(policy({ id: 'free-005a', name: 'StaleBuiltIn', built_in: true, deletable: false }))
  }
  const second = Array.from({ length: 100 }, (_, index) => free(101 + index))
  const third = Array.from({ length: 37 }, (_, index) => free(201 + index))
  return { '': page(first, 'free-098'), 'free-098': page(second, 'free-200'), 'free-200': page(third) }
}

/** Server candidates across the three filtered pages (98 + 100 + 37). */
export const unattachedTotal = 235

export function cleanupSummary(overrides: Record<string, unknown> = {}) {
  return { unattached_deletable_count: unattachedTotal, truncated: false, count_limit: 10000, evaluated_at: '2026-12-15T14:02:00Z', ...overrides }
}

/** Local HH:MM, computed independently of the production helper. */
export function localTime(iso: string) {
  const date = new Date(iso)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
