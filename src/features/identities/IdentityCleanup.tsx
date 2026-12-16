import type { Ref } from 'react'
import { DestructiveDialog } from '../../components/control'
import { batchOperationLimit } from '../operations/batch'
import { CleanupProgress, CleanupResult, CleanupTotal } from '../operations/cleanup-run'
import { SelectedList } from '../operations/selected-list'
import { addPageHintText, identityLimitReachedText, identityNoCandidatesText, identityOtherPagesHint, identityPageSummaryText, readinessIncludedText, runLimitText } from '../policies/cleanup-summary'
import { identityKey, type Identity } from './identity-view'
import { blockedReason, identityReviewDescription, isCapped, type IdentityDeletionReview, type ReviewState } from './identity-review'

export const totalNotSearchText = 'This total counts all unmapped virtual identities, not only the search results.'

/** Ids that tie the limit text and the polite notice to the selection controls. */
export const cleanupDescription = (id: string) => `${id}-limit ${id}-notice`
export const cleanupHintId = (id: string) => `${id}-hint`
/** The readiness candidate is added with the page candidates although it may not be listed on the page. */
export const readinessScopeExtra = ', plus the readiness candidate (which may not be on this page)'

/** Page-scoped summary (All view only). Numbers come from the rows currently displayed; never from other pages. */
export function IdentityCleanupSummary({ id, total, searching, rows, candidatesOnPage, readinessOffPage, hasNextPage, limit, limitReached, announcement }: {
  id: string
  /** Bounded server total of the unmapped view (null elsewhere and whenever the count failed or is invalid). */
  total: { visible: string; accessible: string; rest: string } | null
  /** A search is active: the server total still counts all unmapped virtual identities and says so. */
  searching: boolean
  rows: number
  candidatesOnPage: number
  /** The readiness identity is a candidate although it is not one of the displayed rows. */
  readinessOffPage: boolean
  hasNextPage: boolean
  limit: number
  limitReached: boolean
  /** Polite status of the last selection change (added, or left the selection). */
  announcement: string | null
}) {
  return <>
    <div className="cleanup-summary">
      {total && <CleanupTotal total={total} />}
      {total && searching && <p>{totalNotSearchText}</p>}
      <p><strong>{identityPageSummaryText(candidatesOnPage, rows)}</strong></p>
      <p id={`${id}-limit`}>{runLimitText(limit)}</p>
      {readinessOffPage && <p>{readinessIncludedText}</p>}
      {candidatesOnPage === 0 && <p>{identityNoCandidatesText}</p>}
      {hasNextPage && <p>{identityOtherPagesHint}</p>}
    </div>
    <div id={`${id}-notice`} className="cleanup-notice" aria-live="polite" aria-atomic="true">{limitReached ? <p>{identityLimitReachedText(limit)}</p> : announcement && <p>{announcement}</p>}</div>
  </>
}

export function IdentityCleanupPanel({ readinessEligible, hintId, candidates, selectedCount, pending, readinessCandidate, describedBy, selectListed, openDialog }: {
  candidates: readonly Identity[]
  selectedCount: number
  pending: boolean
  /** Access key of the readiness identity when it is not on the current page. */
  readinessCandidate?: string
  /** The readiness identity is an eligible candidate that is not on this page (same rule as the summary). */
  readinessEligible: boolean
  /** Id of the visible hint tied to the add button. */
  hintId: string
  describedBy?: string
  selectListed: () => void
  openDialog: () => void
}) {
  // An off-page selection must stay deletable and removable even when this page has no candidates.
  if (candidates.length === 0 && selectedCount === 0) return null
  return <section className="identity-cleanup" aria-label="Obsolete identity cleanup"><div><strong>Cleanup candidates</strong><p>Virtual identities with no mappings, plus the identity selected from configuration readiness. Deletion also removes any mappings and policy attachments shown below; other dependencies may block deletion.</p>{readinessCandidate && <p>Readiness candidate: <code>{readinessCandidate}</code></p>}{candidates.length > 0 && <p id={hintId} className="selection-hint">{addPageHintText('cleanup candidates', batchOperationLimit, readinessEligible ? readinessScopeExtra : '')}</p>}</div><div className="page-actions">{candidates.length > 0 && <button type="button" aria-describedby={`${hintId} ${describedBy ?? ''}`.trim()} onClick={selectListed}>Select listed candidates on this page</button>}<button type="button" className="danger" disabled={selectedCount === 0 || pending} onClick={openDialog}>Delete selected ({selectedCount})</button></div></section>
}

/** Selection list of the cleanup (FR-141): selection order, off-page marker, remove and clear. */
export function IdentityCleanupSelection({ selected, rows, remove, clear, disabled }: { selected: readonly Identity[]; rows: readonly Identity[]; remove: (identity: Identity) => void; clear: () => void; disabled: boolean }) {
  const onPage = new Set(rows.map(identityKey))
  return <SelectedList noun="identity" items={selected.map(identity => ({ id: identityKey(identity), label: identity.s3_access_key, onPage: onPage.has(identityKey(identity)) }))} limit={batchOperationLimit} remove={id => { const identity = selected.find(item => identityKey(item) === id); if (identity) remove(identity) }} clear={clear} disabled={disabled} />
}

export function IdentityCleanupResult({ result, guidance, failures, regionRef }: { result: string | null; guidance: string | null; failures: readonly string[]; regionRef: Ref<HTMLDivElement> }) {
  return <CleanupResult className="identity-cleanup-result" regionRef={regionRef} result={result} guidance={guidance} failures={failures} />
}

function Count({ review, count, label }: { review: IdentityDeletionReview; count: number; label: string }) {
  if (!isCapped(review, count)) return <>{count} {label}</>
  return <><span aria-hidden="true">{count}+ {label}</span><span className="visually-hidden">at least {count} {label}</span></>
}

function ReviewLine({ identity, state }: { identity: Identity; state: ReviewState }) {
  const reason = blockedReason(state)
  return <li><code>{identity.s3_access_key}</code>: {state.kind === 'loading' ? 'reading review...' : state.kind === 'gone' ? 'already deleted' : state.kind === 'unavailable' ? 'review unavailable; will not be deleted' : <>
    <Count review={state.review} count={state.review.virtual_bucket_count} label="mappings" />, <Count review={state.review} count={state.review.policy_attachment_count} label="policy attachments" />, <Count review={state.review} count={state.review.scoped_bucket_policy_count} label="scoped bucket policies" />, <Count review={state.review} count={state.review.active_sts_session_count} label="active STS sessions" />, <Count review={state.review} count={state.review.blocking_role_count} label="blocking IAM roles" />
    {reason === 'iam-role' && '; used by an IAM role; will not be deleted'}{reason === 'too-many' && '; too many dependents for a reviewed delete; will not be deleted'}
  </>}</li>
}

/** Confirmation from the per-identity deletion reviews read when it opened. `deletable` counts only identities a reviewed delete will be sent for. */
export function IdentityCleanupDialog({ selected, reviews, settled, deletable, pending, progress, close, confirm }: { selected: readonly Identity[]; reviews: ReadonlyMap<string, ReviewState>; settled: boolean; deletable: number; pending: boolean; progress: string; close: () => void; confirm: () => void }) {
  const states = selected.map(identity => reviews.get(identity.credential_id ?? '') ?? { kind: 'loading' } as const)
  const loaded = states.flatMap(state => state.kind === 'ready' ? [state.review] : [])
  const gone = states.filter(state => state.kind === 'gone').length
  // When every settled review blocks deletion, deleting stays unavailable; the only action reports the failures without sending any request.
  const reportOnly = settled && deletable + gone === 0
  return <DestructiveDialog title="Delete obsolete identities" description={identityReviewDescription(loaded)} confirmLabel={reportOnly ? 'Report without deleting' : `Delete ${deletable} identities`} pending={pending} keepFocusWhilePending confirmDisabled={!settled} onClose={close} onConfirm={confirm}><p>Each identity was reviewed when this confirmation opened; the delete is refused if it changed since.</p><ul className="cleanup-impact">{selected.map((identity, index) => <ReviewLine key={identity.s3_access_key} identity={identity} state={states[index]} />)}</ul><CleanupProgress text={progress} /></DestructiveDialog>
}
