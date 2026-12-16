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
export const identityPartialSelectionText = (selected: number, candidates: number, limit: number): string | null =>
  selected > 0 && candidates > limit ? `${selected} of ${candidates} cleanup candidates on this page selected; select the rest after this run` : null

/** Cross-page selection wording (009 FR-142, FR-144). */
export const addedToSelectionText = (added: number, selected: number, limit: number, remainingOnPage: number) =>
  `${added} added. ${selected} of ${limit} per run selected${remainingOnPage > 0 ? `; ${remainingOnPage} more on this page can be selected after this run` : ''}.`
export const removedFromSelectionText = (names: readonly string[]) =>
  `Removed from the selection because ${names.length === 1 ? 'it is' : 'they are'} gone or no longer a cleanup candidate: ${names.join(', ')}.`

/** Only when the page holds more candidates than one run can take and something is selected. */
export function partialSelectionText(selected: number, candidates: number, limit: number, noun: string): string | null {
  return selected > 0 && candidates > limit ? `${selected} of ${candidates} unattached ${noun} on this page selected; select the rest after this run` : null
}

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

/** Shown after a successful managed policy create: lists are ordered by id, so the new policy may not be on page one. */
export const createdPolicyNoticeText = (name: string) => `Policy ${name} created. The list is ordered by id, so the new policy may be on a later page. Its detail opened automatically.`

/**
 * Server total of unattached policies (US4, FR-061, FR-066). Bounded: exact only when `truncated` is false;
 * a truncated count means more than `limit`, which comes from the response, never from a constant here.
 */
export type ServerCleanupCount = { count: number; truncated: boolean; limit: number; evaluatedAt: Date }

/** Rejects anything the page could misreport; the caller then falls back to the page-scoped summary. */
export function serverCleanupCount(summary: Schema['AdminPolicyCleanupSummary']): ServerCleanupCount {
  const { unattached_deletable_count: count, truncated, count_limit: limit, evaluated_at: evaluated } = summary
  const evaluatedAt = new Date(evaluated)
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(count) || count < 0 || count > limit || typeof truncated !== 'boolean' || typeof evaluated !== 'string' || Number.isNaN(evaluatedAt.getTime())) {
    throw new Error('Invalid policy cleanup summary')
  }
  return { count, truncated, limit, evaluatedAt }
}

const twoDigits = (value: number) => String(value).padStart(2, '0')
/** "as of" local time, 24-hour HH:MM. */
export const asOfTime = (date: Date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`

/** Visible number, the accessible number, and the rest of the sentence. A truncated count is never shown as exact. */
export function serverTotalText(total: ServerCleanupCount) {
  return {
    visible: total.truncated ? `${total.limit}+` : String(total.count),
    accessible: total.truncated ? `more than ${total.limit}` : String(total.count),
    rest: ` unattached policies, as of ${asOfTime(total.evaluatedAt)}`,
  }
}
