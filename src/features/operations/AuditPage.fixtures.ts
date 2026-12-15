// Synthetic audit events for the Audit page tests. No real identifiers or data.

export interface AuditFixtureEvent {
  id: string
  entity_type: string
  entity_id: string
  action: string
  changed_by: string | null
  changes: Record<string, unknown> | null
  created_at: string
}

/** `count` events, newest first, ids and actions numbered from 0. Every third event has no actor. */
export function auditEvents(count: number, prefix = 'event'): AuditFixtureEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    entity_type: index % 2 ? 'policy' : 'admin_key',
    entity_id: `entity-${index}`,
    action: `${prefix}-${index}`,
    changed_by: index % 3 === 2 ? null : `operator-${index % 3}`,
    changes: { synthetic_secret: `synthetic-not-for-display-${index}` },
    created_at: `2026-09-07T${String(Math.floor((count - index) / 60) % 24).padStart(2, '0')}:${String((count - index) % 60).padStart(2, '0')}:00.123456Z`,
  }))
}
