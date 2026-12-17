import { invokeOperation } from '../../api/operations'
import { isPolicySearchTerm, policySearchInvalidText } from './policy-search'

/**
 * Typeahead of the policy pickers (T014, 009 US5-4). It uses the prefix parameter the pinned contract declares on the
 * operation each picker already reads: `listAdminPolicies` (identity attach) and `listRolePolicyOptions` (role attach).
 * Contract tests keep `policyPickerSearchDeclared` equal to the pinned document; when a re-pin drops it, the picker sends
 * nothing and only the exact finder and the option pages stay (US5-8).
 */
export const policyPickerSearchDeclared = true
/** One request per committed term, never more calls to page beyond this limit (FR-152). */
export const POLICY_PICKER_LIMIT = 50

export type PolicyPickerKind = 'identity' | 'role'
export type PickerPolicy = { id: string; name: string; revision: number }
export type PolicyPickerResult = { items: PickerPolicy[]; more: boolean }

export const policyPickerMoreText = (term: string) => `More than ${POLICY_PICKER_LIMIT} policies start with "${term}". Type more characters.`

/** The one request for a committed term. An invalid term sends nothing and is reported as such. */
export async function searchPolicyPicker(kind: PolicyPickerKind, term: string, signal: AbortSignal): Promise<PolicyPickerResult> {
  if (!isPolicySearchTerm(term)) throw new Error(policySearchInvalidText)
  const query = { limit: POLICY_PICKER_LIMIT, name_prefix: term }
  const page = kind === 'identity'
    ? await invokeOperation('listAdminPolicies', { parameters: { query }, signal })
    : await invokeOperation('listRolePolicyOptions', { parameters: { query }, signal })
  if (!Array.isArray(page?.items) || page.items.length > POLICY_PICKER_LIMIT) throw new Error('The control service returned an invalid response.')
  return { items: page.items.map(({ id, name, revision }) => ({ id, name, revision })), more: Boolean(page.next_after_id) }
}
