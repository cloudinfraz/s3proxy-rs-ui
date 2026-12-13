import { DestructiveDialog } from '../../components/control'
import type { Identity } from './identity-view'

export function IdentityCleanupPanel({ candidates, selectedCount, pending, readinessCandidate, selectListed, openDialog }: {
  candidates: readonly Identity[]
  selectedCount: number
  pending: boolean
  /** Access key of the readiness identity when it is not on the current page. */
  readinessCandidate?: string
  selectListed: () => void
  openDialog: () => void
}) {
  if (candidates.length === 0) return null
  return <section className="identity-cleanup" aria-label="Obsolete identity cleanup"><div><strong>Cleanup candidates</strong><p>Virtual identities with no mappings, plus the identity selected from configuration readiness. Deletion also removes any mappings and policy attachments shown below; other dependencies may block deletion.</p>{readinessCandidate && <p>Readiness candidate: <code>{readinessCandidate}</code></p>}</div><div className="page-actions"><button type="button" onClick={selectListed}>Select listed candidates</button><button type="button" className="danger" disabled={selectedCount === 0 || pending} onClick={openDialog}>Delete selected ({selectedCount})</button></div></section>
}

export function IdentityCleanupResult({ result, failures }: { result: string | null; failures: readonly string[] }) {
  if (!result) return null
  return <div className="identity-cleanup-result" role="status"><p>{result}</p>{failures.length > 0 && <ul>{failures.map(item => <li key={item}>{item}</li>)}</ul>}</div>
}

export function IdentityCleanupDialog({ selected, pending, close, confirm }: { selected: readonly Identity[]; pending: boolean; close: () => void; confirm: () => void }) {
  return <DestructiveDialog title="Delete obsolete identities" description="Deletes each selected identity through the existing audited operation. Completed deletions are not rolled back if a later item fails." confirmLabel={`Delete ${selected.length} identities`} pending={pending} onClose={close} onConfirm={confirm}><ul className="cleanup-impact">{selected.map(identity => <li key={identity.s3_access_key}><code>{identity.s3_access_key}</code>: {identity.virtual_bucket_count} mappings, {identity.policy_attachment_count} policy attachments</li>)}</ul></DestructiveDialog>
}
