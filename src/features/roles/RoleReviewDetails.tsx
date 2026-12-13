import { retainedLabel, type RoleDraft, type RoleOperation } from './role-state'
import type { RoleReview } from './use-role-workflow'

/** Read-only summary of the reviewed change. Trust condition values are write-only and never shown. */
export default function RoleReviewDetails({ operation, draft, review }: { operation: RoleOperation; draft: RoleDraft; review: Readonly<RoleReview> }) {
  return <dl className="role-detail-grid"><dt>Role</dt><dd>{review.detail?.role.role_arn ?? `arn:aws:iam::${draft.account}:role${draft.path}${draft.name}`}</dd>
    {operation === 'create' && <><dt>Resource owner</dt><dd>{draft.owner}</dd></>}
    {(operation === 'create' || operation === 'settings') && <><dt>Duration</dt><dd>{review.detail ? `${review.detail.role.max_session_duration_seconds} to ` : ''}{draft.duration} seconds</dd></>}
    {(operation === 'create' || operation === 'trust') && <><dt>Trust statements</dt><dd>{draft.trust.map((statement, index) => <section key={index} aria-label={`Reviewed trust statement ${index + 1}`}><strong>{statement.effect}</strong><ul>{statement.principals.map(principal => <li key={principal}>{principal}</li>)}</ul>{statement.conditions.length > 0 && <ul>{statement.conditions.map(condition => <li key={`${condition.operator}:${condition.key}`}>{condition.operator}: {condition.key}</li>)}</ul>}</section>)}</dd><dt>Condition values</dt><dd>Write-only</dd></>}
    {operation === 'enabled' && <><dt>Status</dt><dd>{review.detail?.role.enabled ? 'Enabled' : 'Disabled'} to {draft.enabled ? 'Enabled' : 'Disabled'}</dd></>}
    {review.policy && <><dt>Policy</dt><dd>{review.policy.name}</dd><dt>Policy revision</dt><dd>{review.policy.revision}</dd></>}
    {(operation === 'retire' || operation === 'delete') && review.detail && <><dt>Retained sessions</dt><dd>{retainedLabel(review.detail.retained_sessions)}</dd><dt>Role status</dt><dd>{review.detail.role.enabled ? 'Enabled' : 'Disabled'}</dd></>}
    {operation === 'retire' && <><dt>Maximum this batch</dt><dd>{draft.batch}</dd></>}
  </dl>
}
