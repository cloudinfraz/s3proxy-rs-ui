import type { UseQueryResult } from '@tanstack/react-query'
import { Pencil, Trash2 } from 'lucide-react'
import { ErrorBanner, Modal, RefreshButton } from '../../components/control'
import { formatPolicyDocument, type PolicyDetail } from './policy-state'

export default function ManagedPolicyDetail({ detail, close, edit, remove, notice }: { notice?: string | null; detail: UseQueryResult<PolicyDetail>; close: () => void; edit: () => void; remove: () => void }) {
  return <Modal wide title={detail.data?.policy.name ?? 'Policy details'} description="Managed policy details" onClose={close} actions={<><RefreshButton pending={detail.isFetching} refresh={() => { void detail.refetch() }} /><button disabled={!detail.data || detail.isError || detail.isFetching} onClick={edit}><Pencil size={16} />Edit policy</button><button className="danger" disabled={!detail.data?.policy.deletable || detail.isError || detail.isFetching} onClick={remove}><Trash2 size={16} />Delete policy</button></>}><section aria-label="Managed policy detail">
    {notice && <p className="policy-notice">{notice}</p>}
    {detail.isError && <ErrorBanner error={detail.error} retry={() => { void detail.refetch() }} />}
    {detail.isPending && <p role="status">Loading policy...</p>}
    {detail.data && <><dl className="policy-detail-grid"><dt>Policy ID</dt><dd>{detail.data.policy.id}</dd><dt>Name</dt><dd>{detail.data.policy.name}</dd><dt>Description</dt><dd>{detail.data.policy.description ?? 'None'}</dd><dt>Revision</dt><dd>{detail.data.policy.revision}</dd><dt>Identity attachments</dt><dd>{detail.data.policy.credential_attachment_count}</dd><dt>Role attachments</dt><dd>{detail.data.policy.role_attachment_count}</dd><dt>Protection</dt><dd>{detail.data.policy.deletable ? 'Deletable' : 'Built in and protected'}</dd></dl><pre className="policy-document">{formatPolicyDocument(detail.data.document)}</pre></>}
  </section></Modal>
}
