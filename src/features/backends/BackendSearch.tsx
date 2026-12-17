import { useEffect } from 'react'
import { X } from 'lucide-react'
import { ErrorBanner } from '../../components/control'
import { SearchCombobox } from '../find/search-combobox'
import type { Schema } from '../../api/control'
import { backendSearchDeclared, backendSearchInvalidText, backendSearchLabel, backendSearchListedText, backendSearchMaxLength, backendSearchMoreNote, backendSearchNoMatchText, backendSearchPendingText, backendSearchRule } from './backend-search'
import type { useBackendSelectorPage } from './backend-selector'
import '../find/find.css'

type Option = Schema['StorageBackendOption']

/**
 * Typeahead of a backend picker (T022, 009 US6-1): an APG combobox over the picker's own search page. The matches are the picker's current page
 * (so the select, the popup and the pager show the same list); choosing one hands its id to `choose`, the picker's existing explicit choice that
 * stays visible while paging. Only backends the picker could choose are offered (`usable`). The term is dropped when the picker goes away.
 * Rendered only when the pinned contract declares the parameter (otherwise the exact finder is the only search).
 */
export default function BackendSearch({ selector, choose, usable = option => option.enabled }: { selector: ReturnType<typeof useBackendSelectorPage>; choose: (id: string) => void; usable?: (option: Option) => boolean }) {
  const { search, searching, rejected, query } = selector
  const { clear } = search
  useEffect(() => clear, [clear])
  if (!backendSearchDeclared) return null
  // The matches belong to the committed term only: while the typed text differs (before its idle time or Enter) the old matches, note and hints are withdrawn.
  const current = search.input === search.committed
  const items = query.data?.items ?? []
  const more = Boolean(query.data?.next_after_id)
  const options = current && searching !== null && !query.isError ? items.filter(usable).map(option => ({ id: option.id, label: `${option.name} / ${option.azure_account}` })) : []
  const status = !current ? '' : [selector.restartNotice, rejected ? backendSearchInvalidText : searching === null || query.isError ? '' : query.isPending ? backendSearchPendingText(searching) : items.length === 0 ? backendSearchNoMatchText(searching) : backendSearchListedText(searching, more)].filter(Boolean).join(' ')
  return <div className="backend-search">
    <SearchCombobox label={backendSearchLabel} value={search.input} options={options} maxLength={backendSearchMaxLength} onChange={search.setInput} onCommit={search.submit} onClear={search.clear} onSelect={option => { choose(option.id) }}
      status={status} note={current && searching !== null && more ? backendSearchMoreNote(searching) : undefined} />
    <button type="button" className="backend-search-clear" disabled={search.input === ''} onClick={search.clear}><X size={16} aria-hidden="true" />Clear backend search</button>
    <p className={rejected ? 'exact-finder-rule invalid' : 'exact-finder-rule'}>{backendSearchRule}</p>
    {current && searching !== null && query.isError && <ErrorBanner error={query.error} retry={() => { void query.refetch() }} />}
  </div>
}
