import { useState } from 'react'
import { SearchCombobox } from '../find/search-combobox'
import { useSearchTerm } from '../find/use-search-term'
import { policyPickerMoreText, policyPickerSearchDeclared, searchPolicyPicker, type PickerPolicy, type PolicyPickerKind } from './policy-picker-search'
import { policySearchLabel, policySearchMaxLength, policySearchNoMatchText, policySearchPendingText, policySearchRule } from './policy-search'

/**
 * Typeahead of a "Select policy" picker (T014): an APG combobox over the declared prefix parameter. The chosen match is handed
 * to the picker, which keeps it as its explicit choice (FR-121). Policies in `excluded` (already attached) are not offered.
 * Terms and results stay in memory; nothing is requested while the field is empty or for a term that fails the declared pattern.
 */
export default function PolicyTypeahead({ kind, selectedId, excluded, onChoose }: { kind: PolicyPickerKind; /** The picker's current selection: the hint is shown only while it is still the policy chosen here. */ selectedId: string; excluded: ReadonlySet<string>; onChoose: (policy: PickerPolicy) => void }) {
  const { input, setInput, submit, clear, state } = useSearchTerm({ search: (term, signal) => searchPolicyPicker(kind, term, signal) })
  const [chosen, setChosen] = useState<PickerPolicy | null>(null)
  if (!policyPickerSearchDeclared) return null
  const offered = state.status === 'done' ? state.result.items.filter(policy => !excluded.has(policy.id)) : []
  const more = state.status === 'done' && state.result.more
  const status = state.status === 'pending' ? policySearchPendingText(state.term)
    : state.status === 'failed' ? `Search failed. ${state.error.message} Clear the field or change the text to try again.`
      : state.status === 'done' ? (state.result.items.length === 0 ? policySearchNoMatchText(state.term) : `${offered.length} ${offered.length === 1 ? 'policy matches' : 'policies match'}.${more ? ` ${policyPickerMoreText(state.term)}` : ''}`)
        : chosen !== null && chosen.id === selectedId ? `Policy "${chosen.name}" selected. Review the change.` : ''
  return <div className="policy-typeahead">
    <SearchCombobox label={policySearchLabel} value={input} options={offered.map(policy => ({ id: policy.id, label: policy.name }))} note={more ? policyPickerMoreText(state.status === 'done' ? state.term : '') : undefined}
      maxLength={policySearchMaxLength} status={status}
      onChange={value => { setChosen(null); setInput(value) }} onCommit={submit} onClear={clear}
      onSelect={option => {
        const policy = offered.find(item => item.id === option.id)
        if (!policy) return
        clear(); setChosen(policy); onChoose(policy)
      }} />
    <p className="exact-finder-rule">{policySearchRule}</p>
  </div>
}
