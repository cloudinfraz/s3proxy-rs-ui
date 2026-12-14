import type { Ref } from 'react'
import { DestructiveDialog } from '../../components/control'
import { CleanupProgress, CleanupResult } from '../operations/cleanup-run'
import { identityLimitReachedText, identityNoCandidatesText, identityOtherPagesHint, identityPageSummaryText, identityPartialSelectionText, readinessIncludedText, runLimitText } from '../policies/cleanup-summary'
import type { Identity } from './identity-view'

/** Ids that tie the limit text and the polite notice to the selection controls. */
export const cleanupDescription = (id: string) => `${id}-limit ${id}-notice`

/** Page-scoped summary (All view only). Numbers come from the rows currently displayed; never from other pages. */
export function IdentityCleanupSummary({ id, rows, candidatesOnPage, selectedOnPage, readinessOffPage, hasNextPage, limit, limitReached }: {
  id: string
  rows: number
  candidatesOnPage: number
  selectedOnPage: number
  /** The readiness identity is a candidate although it is not one of the displayed rows. */
  readinessOffPage: boolean
  hasNextPage: boolean
  limit: number
  limitReached: boolean
}) {
  const partial = identityPartialSelectionText(selectedOnPage, candidatesOnPage, limit)
  return <>
    <div className="cleanup-summary">
      <p><strong>{identityPageSummaryText(candidatesOnPage, rows)}</strong></p>
      <p id={`${id}-limit`}>{runLimitText(limit)}</p>
      {readinessOffPage && <p>{readinessIncludedText}</p>}
      {candidatesOnPage === 0 && <p>{identityNoCandidatesText}</p>}
      {hasNextPage && <p>{identityOtherPagesHint}</p>}
    </div>
    <div id={`${id}-notice`} className="cleanup-notice" aria-live="polite" aria-atomic="true">{limitReached ? <p>{identityLimitReachedText(limit)}</p> : partial && <p>{partial}</p>}</div>
  </>
}

export function IdentityCleanupPanel({ candidates, selectedCount, pending, readinessCandidate, describedBy, selectListed, openDialog }: {
  candidates: readonly Identity[]
  selectedCount: number
  pending: boolean
  /** Access key of the readiness identity when it is not on the current page. */
  readinessCandidate?: string
  describedBy?: string
  selectListed: () => void
  openDialog: () => void
}) {
  if (candidates.length === 0) return null
  return <section className="identity-cleanup" aria-label="Obsolete identity cleanup"><div><strong>Cleanup candidates</strong><p>Virtual identities with no mappings, plus the identity selected from configuration readiness. Deletion also removes any mappings and policy attachments shown below; other dependencies may block deletion.</p>{readinessCandidate && <p>Readiness candidate: <code>{readinessCandidate}</code></p>}</div><div className="page-actions"><button type="button" aria-describedby={describedBy} onClick={selectListed}>Select listed candidates</button><button type="button" className="danger" disabled={selectedCount === 0 || pending} onClick={openDialog}>Delete selected ({selectedCount})</button></div></section>
}

export function IdentityCleanupResult({ result, guidance, failures, regionRef }: { result: string | null; guidance: string | null; failures: readonly string[]; regionRef: Ref<HTMLDivElement> }) {
  return <CleanupResult className="identity-cleanup-result" regionRef={regionRef} result={result} guidance={guidance} failures={failures} />
}

export function IdentityCleanupDialog({ selected, pending, progress, close, confirm }: { selected: readonly Identity[]; pending: boolean; progress: string; close: () => void; confirm: () => void }) {
  return <DestructiveDialog title="Delete obsolete identities" description="Deletes each selected identity through the existing audited operation. Completed deletions are not rolled back if a later item fails." confirmLabel={`Delete ${selected.length} identities`} pending={pending} keepFocusWhilePending onClose={close} onConfirm={confirm}><ul className="cleanup-impact">{selected.map(identity => <li key={identity.s3_access_key}><code>{identity.s3_access_key}</code>: {identity.virtual_bucket_count} mappings, {identity.policy_attachment_count} policy attachments</li>)}</ul><CleanupProgress text={progress} /></DestructiveDialog>
}
