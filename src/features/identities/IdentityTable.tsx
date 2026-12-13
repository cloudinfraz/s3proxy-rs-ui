import { ChevronLeft, ChevronRight, Eye, KeyRound, Pencil, RotateCw, Trash2 } from 'lucide-react'
import { DataTable } from '../../components/control'
import { directMappingRows } from './direct-mappings'
import { dependencyCounts, type Identity, type IdentityAction } from './identity-view'

export function IdentityTable({ rows, loading, directMappingsOnly, selectable, isSelected, toggle, describedBy, view, act }: {
  rows: readonly Identity[]
  loading: boolean
  directMappingsOnly: boolean
  /** Access keys that can be selected for cleanup; the Select column is hidden when empty. */
  selectable: ReadonlySet<string>
  isSelected: (accessKey: string) => boolean
  toggle: (accessKey: string) => void
  /** Ids of the limit text and notice that describe the selection controls. */
  describedBy?: string
  view: (identity: Identity) => void
  act: (action: IdentityAction) => void
}) {
  return <DataTable rows={directMappingsOnly ? directMappingRows([...rows]) : [...rows]} rowKey={identity => identity.credential_id ?? identity.s3_access_key} loading={loading} columns={[
    ...(!directMappingsOnly && selectable.size > 0 ? [{ label: 'Select', value: (identity: Identity) => selectable.has(identity.s3_access_key) ? <input type="checkbox" aria-label={`Select ${identity.s3_access_key} for cleanup`} aria-describedby={describedBy} checked={isSelected(identity.s3_access_key)} onChange={() => toggle(identity.s3_access_key)} /> : null }] : []),
    { label: 'Access key', value: identity => <code>{identity.s3_access_key}</code> },
    { label: 'Mode', value: identity => identity.access_mode },
    { label: 'Azure account', value: identity => identity.azure_account },
    { label: 'Status', value: identity => identity.enabled === null ? 'Unavailable' : identity.enabled ? 'Enabled' : 'Disabled' },
    { label: 'Dependencies', value: dependencyCounts },
    { label: 'Actions', value: identity => <div className="row-actions"><button className="icon-button" title={directMappingsOnly ? 'View direct mapping details' : 'View identity details'} aria-label={`View ${identity.s3_access_key}`} onClick={() => view(identity)}><Eye size={16} /></button><button className="icon-button" title={directMappingsOnly ? 'Configure mapping' : 'Edit identity'} aria-label={`Edit ${identity.s3_access_key}`} onClick={() => act({ identity, kind: 'edit' })}><Pencil size={16} /></button>{!directMappingsOnly && <><button className="icon-button" title="Rotate secret" aria-label={`Rotate ${identity.s3_access_key}`} disabled={!identity.credential_id} onClick={() => act({ identity, kind: 'rotate' })}><RotateCw size={16} /></button><button className="icon-button" title="Create replacement" aria-label={`Replace ${identity.s3_access_key}`} onClick={() => act({ identity, kind: 'replace' })}><KeyRound size={16} /></button></>}<button className="icon-button danger" title={directMappingsOnly ? 'Remove mapping' : 'Delete identity'} aria-label={`Delete ${identity.s3_access_key}`} onClick={() => act({ identity, kind: 'delete' })}><Trash2 size={16} /></button></div> },
  ]} />
}

export function IdentityPagination({ page, canPrevious, canNext, fetching, previous, next }: {
  page: number; canPrevious: boolean; canNext: boolean; fetching: boolean; previous: () => void; next: () => void
}) {
  return <div className="identity-pagination" aria-label="S3 identity pagination"><button className="icon-button" aria-label="Previous identity page" title="Previous page" disabled={!canPrevious || fetching} onClick={previous}><ChevronLeft size={16} /></button><span>Page {page}</span><button className="icon-button" aria-label="Next identity page" title="Next page" disabled={!canNext || fetching} onClick={next}><ChevronRight size={16} /></button></div>
}
