import { useState } from 'react'
import type { Schema } from '../../api/control'
import { SearchCombobox } from '../find/search-combobox'
import { useSearchTerm } from '../find/use-search-term'
import { identityCleanupCapability } from './identity-cleanup-capability'
import { identityPickerMoreText, searchIdentityPicker } from './identity-picker-search'
import { identitySearchFields, type IdentitySearchField } from './identity-search'

type Identity = Schema['IdentityProjection']

/**
 * Typeahead of an identity picker (T016): a field choice (access key or Azure account) and an APG combobox over the declared
 * prefix parameter. The chosen match is handed to the consumer, which keeps it as its explicit choice (FR-121). Terms and
 * results stay in memory; nothing is requested while the field is empty or the term fails the declared pattern.
 * `refuse` names why a match cannot be accepted here (nothing is applied then); `onChoose` may return a notice that replaces
 * the selection hint. The hint follows `selectedId`: it shows only while the match chosen here is still the picker's selection.
 */
export default function IdentityTypeahead({ accessMode, selectedId, refuse, onChoose, noticeFor, labelSuffix = '', disabled }: {
  accessMode: 'direct' | 'virtual' | null
  selectedId: string
  refuse?: (identity: Identity) => string | null
  onChoose: (identity: Identity) => string | void
  /** Live notice about the chosen match, evaluated on every render from the consumer's current state (null: none). It replaces the selection hint. */
  noticeFor?: (identity: Identity) => string | null
  labelSuffix?: string
  disabled?: boolean
}) {
  const [field, setField] = useState<IdentitySearchField>('access_key')
  if (!identityCleanupCapability.search) return null
  const id = `identity-typeahead-${labelSuffix.replace(/\W+/g, '')}`
  return <div className="identity-typeahead">
    <label className="identity-typeahead-field" htmlFor={id}>Search by{labelSuffix}</label>
    <select id={id} value={field} disabled={disabled} onChange={event => setField(event.target.value as IdentitySearchField)}>
      {Object.entries(identitySearchFields).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <FieldTypeahead key={field} field={field} accessMode={accessMode} selectedId={selectedId} refuse={refuse} onChoose={onChoose} noticeFor={noticeFor} labelSuffix={labelSuffix} disabled={disabled} />
  </div>
}

function FieldTypeahead({ field, accessMode, selectedId, refuse, onChoose, noticeFor, labelSuffix, disabled }: {
  field: IdentitySearchField; accessMode: 'direct' | 'virtual' | null; selectedId: string; refuse?: (identity: Identity) => string | null
  onChoose: (identity: Identity) => string | void; noticeFor?: (identity: Identity) => string | null; labelSuffix: string; disabled?: boolean
}) {
  const spec = identitySearchFields[field]
  const { input, setInput, submit, clear, state } = useSearchTerm({ search: (term, signal) => searchIdentityPicker(field, term, accessMode, signal) })
  const [chosen, setChosen] = useState<Identity | null>(null)
  const [notice, setNotice] = useState('')
  const offered = state.status === 'done' ? state.result.items : []
  const more = state.status === 'done' && state.result.more
  const moreText = state.status === 'done' ? identityPickerMoreText(state.term, field) : ''
  const status = state.status === 'pending' ? `Searching for ${spec.subject}s that start with "${state.term}"...`
    : state.status === 'failed' ? `Search failed. ${state.error.message} Clear the field or change the text to try again.`
      : state.status === 'done' ? (offered.length === 0 ? `No identity has ${/^[aeiou]/i.test(spec.subject) ? 'an' : 'a'} ${spec.subject} that starts with "${state.term}".` : `${offered.length} ${offered.length === 1 ? 'identity matches' : 'identities match'}.${more ? ` ${moreText}` : ''}`)
        : notice !== '' ? notice
          : chosen !== null && noticeFor ? noticeFor(chosen) ?? ''
          : chosen !== null && chosen.credential_id === selectedId ? `Identity "${chosen.s3_access_key}" selected.` : ''
  return <SearchCombobox label={`Search identities by prefix${labelSuffix}`} value={input} disabled={disabled}
    options={offered.map(item => ({ id: item.credential_id!, label: field === 'azure_account' ? `${item.s3_access_key} (${item.azure_account})` : item.s3_access_key }))} note={more ? moreText : undefined}
    maxLength={spec.maxLength} status={status}
    onChange={value => { setChosen(null); setNotice(''); setInput(value) }} onCommit={submit} onClear={clear}
    onSelect={option => {
      const identity = offered.find(item => item.credential_id === option.id)
      if (!identity) return
      const refusal = refuse?.(identity)
      if (refusal) { setNotice(refusal); clear(); return }
      clear(); setChosen(identity); setNotice(onChoose(identity) || '')
    }} />
}
