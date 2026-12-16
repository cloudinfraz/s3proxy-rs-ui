import { useState } from 'react'
import { useCommittedTerm } from '../find/use-committed-term'
import { isValidIdentityTerm, type IdentitySearch, type IdentitySearchField } from './identity-search'

/**
 * The search of the identities list: field choice, typed text and the committed term (memory only). `search` is the
 * committed term when it passes the contract rule for the field; `invalid` is a committed term that does not, which
 * sends nothing. Changing the field commits the typed text at once (an explicit action).
 */
export function useIdentitySearch() {
  const [field, setFieldState] = useState<IdentitySearchField>('access_key')
  const { input, committed, setInput, submit, clear } = useCommittedTerm()
  const valid = committed !== '' && isValidIdentityTerm(field, committed)
  const search: IdentitySearch | null = valid ? { field, term: committed } : null
  return {
    field, input, setInput, submit, clear,
    setField: (next: IdentitySearchField) => { setFieldState(next); submit() },
    search,
    invalid: committed !== '' && !valid,
  }
}
export type IdentitySearchState = ReturnType<typeof useIdentitySearch>
