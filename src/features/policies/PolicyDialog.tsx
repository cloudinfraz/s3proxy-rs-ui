import { useState } from 'react'
import { DestructiveDialog, ErrorBanner, Modal } from '../../components/control'
import { emptyPolicyDocument, formatPolicyDocument, type PolicyDetail } from './policy-state'
import { POLICY_DESCRIPTION_MAX, POLICY_NAME_MAX, POLICY_NAME_PATTERN, isUneditedLegacyDescription, policyDescriptionError, policyNameError } from './policy-limits'
import { usePolicyWorkflow, type PolicyOperation } from './use-policy-workflow'

export default function PolicyDialog({ operation, initial, close, changed }: { operation: PolicyOperation; initial?: PolicyDetail; close: () => void; changed: (detail: PolicyDetail | null) => void }) {
  const [name] = useState(initial?.policy.name ?? '')
  const [draftName, setDraftName] = useState(name)
  const [description, setDescription] = useState(initial?.policy.description ?? '')
  const [document, setDocument] = useState(initial ? formatPolicyDocument(initial.document) : emptyPolicyDocument)
  const [initialDraft] = useState({ draftName, description, document })
  const dirty = draftName !== initialDraft.draftName || description !== initialDraft.description || document !== initialDraft.document
  const workflow = usePolicyWorkflow({ operation, initial, draftName, description, document, changed })
  const { pending, error, review, findings, stale, changeDraft } = workflow
  const title = operation === 'create' ? 'Create managed policy' : operation === 'edit' ? `Edit ${name}` : `Delete ${name}`
  const validation = review?.validation ?? null
  const nameError = operation === 'create' ? policyNameError(draftName) : null
  const legacyDescription = isUneditedLegacyDescription(description, initial?.policy.description)
  const descriptionError = operation === 'delete' || legacyDescription ? null : policyDescriptionError(description)
  const limitError = nameError ?? descriptionError

  if (operation === 'delete' && review?.authoritative) return <DestructiveDialog title={title} description="Permanently removes this managed policy after authoritative attachment impact review. Azure containers, blobs, and routing are unchanged." confirmLabel={`Delete ${review.authoritative.policy.name}`} pending={pending} onClose={workflow.discardReview} onConfirm={() => { void workflow.persist() }}>
    {error && <ErrorBanner error={error} />}
    <dl className="policy-detail-grid"><dt>Name</dt><dd>{review.authoritative.policy.name}</dd><dt>Reviewed revision</dt><dd>{review.authoritative.policy.revision}</dd><dt>Identity impact</dt><dd>{review.authoritative.policy.credential_attachment_count} attachments</dd><dt>Role impact</dt><dd>{review.authoritative.policy.role_attachment_count} attachments and active sessions</dd></dl>
  </DestructiveDialog>

  return <Modal wide dirty={dirty} title={review ? `Confirm: ${title}` : title} description="This changes S3 authorization metadata only. Azure containers, blobs, and routing are unchanged." onClose={close} pending={pending}>
    {error && <ErrorBanner error={error} retry={stale ? () => { void workflow.prepare() } : undefined} />}
    {stale && <p className="policy-notice" role="status">The review was stale. Authoritative state was refreshed; your unsaved draft is preserved for another review.</p>}
    {review ? <><dl className="policy-detail-grid"><dt>Name</dt><dd>{operation === 'create' ? draftName : review.authoritative?.policy.name ?? name}</dd>{operation !== 'delete' && <><dt>Description</dt><dd>{description || 'None'}</dd><dt>Validated bytes</dt><dd>{validation?.json_bytes ?? 'Unavailable'}</dd><dt>Statements</dt><dd>{validation?.statements ?? 'Unavailable'}</dd></>}{review.authoritative && <><dt>Reviewed revision</dt><dd>{review.authoritative.policy.revision}</dd><dt>Identity impact</dt><dd>{review.authoritative.policy.credential_attachment_count} attachments</dd><dt>Role impact</dt><dd>{review.authoritative.policy.role_attachment_count} attachments and active sessions</dd></>}</dl><div className="dialog-actions"><button disabled={pending} onClick={workflow.discardReview}>Back</button><button className="primary" disabled={pending} onClick={() => { void workflow.persist() }}>{pending ? 'Applying...' : 'Confirm change'}</button></div></>
      : <form className="operation-form" onSubmit={event => { if (limitError) { event.preventDefault(); return } void workflow.prepare(event) }}>{operation === 'create' ? <><label>Policy name<input required maxLength={POLICY_NAME_MAX} pattern={POLICY_NAME_PATTERN} aria-invalid={nameError ? true : undefined} value={draftName} onChange={event => changeDraft(() => setDraftName(event.target.value))} /></label>{nameError && <p className="field-error" role="alert">{nameError}</p>}</> : <label>Policy name<input value={name} readOnly aria-readonly="true" /></label>}{operation !== 'delete' && <><label>Description<input maxLength={legacyDescription ? undefined : POLICY_DESCRIPTION_MAX} aria-invalid={descriptionError ? true : undefined} value={description} onChange={event => changeDraft(() => setDescription(event.target.value))} /></label><p className="field-hint">{legacyDescription ? `Existing description is longer than ${POLICY_DESCRIPTION_MAX} characters and is kept unchanged unless you edit it.` : `${description.length}/${POLICY_DESCRIPTION_MAX} characters`}</p>{descriptionError && <p className="field-error" role="alert">{descriptionError}</p>}<label>Policy document<textarea className="policy-editor" required spellCheck={false} value={document} onChange={event => changeDraft(() => setDocument(event.target.value))} /></label>{findings && <ul className="policy-violations">{findings.violations.map((item, index) => <li key={`${item.code}-${index}`}><strong>{item.field}</strong>: {item.message}</li>)}</ul>}</>}{operation === 'delete' && initial && <p>Review deletion impact for {initial.policy.credential_attachment_count} identity and {initial.policy.role_attachment_count} role attachments.</p>}<div className="dialog-actions"><button type="button" disabled={pending} onClick={close}>Cancel</button><button className={operation === 'delete' ? 'danger' : 'primary'} disabled={pending || limitError !== null}>{pending ? 'Validating...' : 'Review change'}</button></div></form>}
  </Modal>
}