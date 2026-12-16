import type { Schema } from '../../api/control'
import type { PolicySummary } from './policy-state'

/**
 * Pure, shared helpers for page-scoped cleanup wording. Counts come only from the rows
 * currently displayed; nothing here knows about other pages. Cleanup pages for other
 * resources (for example identities) reuse the text helpers with their own noun.
 */

export const otherPagesHint = (noun: string) => `Other pages may contain more unattached ${noun}`
export const runLimitText = (limit: number) => `Up to ${limit} per run`
export const limitReachedText = (limit: number) => `Limit of ${limit} per run reached; the policy was not selected.`
export const noCandidatesText = (noun: string) => `No unattached ${noun} on this page`
export const pageSummaryText = (candidates: number, total: number, noun: string) => `${candidates} unattached of ${total} ${noun} on this page`

/** Run wording (US3), shared by both cleanup pages. */
export const progressText = (index: number, total: number) => `Deleting ${index} of ${total}`
export const verificationGuidanceText = 'Refresh the list and check whether the items that need verification still exist before retrying.'

/** Identity cleanup wording (US2). Same rules: only the displayed page, never a number beyond it. */
export const identityPageSummaryText = (candidates: number, total: number) => `${candidates} cleanup candidates of ${total} identities on this page`
export const identityOtherPagesHint = 'Other pages may contain more cleanup candidates'
export const identityNoCandidatesText = 'No cleanup candidates on this page'
export const identityLimitReachedText = (limit: number) => `Limit of ${limit} per run reached; the identity was not selected.`
export const readinessIncludedText = 'Also included: the identity selected from configuration readiness, which is not on this page'

/** Cross-page selection wording (009 FR-142, FR-144). */
/** Hint tied to the "add this page" button, shown before the click (FR-142). `extra` names an exception to "this page". */
export const addPageHintText = (noun: string, limit: number, extra = '') =>
  `Adds the ${noun} listed on this page${extra} to your selection. Your earlier selection, also from other pages, stays. Up to ${limit} per run.`
/** After the action: always states the page scope, also when nothing remains on the page. */
export const addedToSelectionText = (added: number, selected: number, limit: number, remainingOnPage: number, scope = 'this page') =>
  remainingOnPage > 0
    ? `${added} added. ${selected} of ${limit} per run selected; ${remainingOnPage} more on ${scope} can be selected after this run.`
    : `${added} added from ${scope}. ${selected} of ${limit} per run selected; no more candidates on ${scope}. Your earlier selection stays.`
export const removedFromSelectionText = (names: readonly string[]) =>
  `Removed from the selection because ${names.length === 1 ? 'it is' : 'they are'} gone or no longer a cleanup candidate: ${names.join(', ')}.`

export const isUnattachedPolicy = (policy: PolicySummary) => policy.deletable && policy.credential_attachment_count === 0 && policy.role_attachment_count === 0

/** Separate counts for one page. Categories overlap, so they are never summed. */
export function summarizePolicies(items: readonly PolicySummary[]) {
  return {
    total: items.length,
    candidates: items.filter(isUnattachedPolicy).length,
    attachedToIdentities: items.filter(policy => policy.credential_attachment_count > 0).length,
    attachedToRoles: items.filter(policy => policy.role_attachment_count > 0).length,
    builtIn: items.filter(policy => policy.built_in).length,
  }
}

/** Shown after a successful managed policy create: the list is ordered by id (by name while a search is active), so the new policy may not be on page one. */
export const createdPolicyNoticeText = (name: string, order: 'id' | 'name' = 'id') => `Policy ${name} created. The list is ordered by ${order}, so the new policy may be on a later page. Its detail opened automatically.`

/**
 * Server total of unattached policies (US4, FR-061, FR-066). Bounded: exact only when `truncated` is false;
 * a truncated count means more than `limit`, which comes from the response, never from a constant here.
 */
export type ServerCleanupCount = { count: number; truncated: boolean; limit: number; evaluatedAt: Date }

/** Rejects anything the page could misreport; the caller then falls back to the page-scoped summary. One rule for every bounded count (policies, identities). */
function boundedCleanupCount({ count, truncated, limit, evaluated }: { count: number; truncated: boolean; limit: number; evaluated: string }): ServerCleanupCount {
  const evaluatedAt = new Date(evaluated)
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(count) || count < 0 || count > limit || typeof truncated !== 'boolean' || typeof evaluated !== 'string' || Number.isNaN(evaluatedAt.getTime())) {
    throw new Error('Invalid cleanup summary')
  }
  return { count, truncated, limit, evaluatedAt }
}

export const serverCleanupCount = (summary: Schema['AdminPolicyCleanupSummary']) =>
  boundedCleanupCount({ count: summary.unattached_deletable_count, truncated: summary.truncated, limit: summary.count_limit, evaluated: summary.evaluated_at })

/** Unmapped virtual identities (US6): the same bounded count rule; never the readiness count. */
export const identityServerCleanupCount = (summary: Schema['AdminIdentityCleanupSummary']) =>
  boundedCleanupCount({ count: summary.unmapped_virtual_count, truncated: summary.truncated, limit: summary.count_limit, evaluated: summary.evaluated_at })

const twoDigits = (value: number) => String(value).padStart(2, '0')
/** "as of" local time, 24-hour HH:MM. */
export const asOfTime = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`

/** Visible number, the accessible number, and the rest of the sentence. A truncated count is never shown as exact. */
export function serverTotalText(total: ServerCleanupCount, noun = 'unattached policies') {
  return {
    visible: total.truncated ? `${total.limit}+` : String(total.count),
    accessible: total.truncated ? `more than ${total.limit}` : String(total.count),
    rest: ` ${noun}, as of ${asOfTime(total.evaluatedAt)}`,
  }
}
