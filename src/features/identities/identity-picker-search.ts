import type { Schema } from '../../api/control'
import { identityPageSize } from '../../api/control'
import { invokeOperation } from '../../api/operations'
import { identitySearchFields, isValidIdentityTerm, type IdentitySearchField } from './identity-search'

/**
 * Typeahead of the identity pickers (T016, 009 US5-5). It uses the prefix parameters the pinned contract declares on the
 * operation every picker already reads, `listIdentityProjectionPage`, with the consumer's `access_mode`. One request per committed
 * term with the page limit and no cursor: more matches than the limit are announced, never paged (FR-152).
 * The declared flag is `identityCleanupCapability.search` (kept equal to the pinned document by a contract test).
 */
export const IDENTITY_PICKER_LIMIT = identityPageSize

type Identity = Schema['IdentityProjection']
export type IdentityPickerResult = { items: Identity[]; more: boolean }

export const identityPickerMoreText = (term: string, field: IdentitySearchField) => `More than ${IDENTITY_PICKER_LIMIT} identities have ${identitySearchFields[field].subject}s that start with "${term}". Type more characters.`

/** The one request for a committed term. An invalid term sends nothing and is reported as such. */
export async function searchIdentityPicker(field: IdentitySearchField, term: string, accessMode: 'direct' | 'virtual' | null, signal: AbortSignal): Promise<IdentityPickerResult> {
  if (!isValidIdentityTerm(field, term)) throw new Error(identitySearchFields[field].rule)
  const query = { limit: IDENTITY_PICKER_LIMIT, ...(accessMode && { access_mode: accessMode }), [identitySearchFields[field].param]: term }
  const page = await invokeOperation('listIdentityProjectionPage', { parameters: { query }, signal })
  if (!Array.isArray(page?.items) || page.items.length > IDENTITY_PICKER_LIMIT) throw new Error('The control service returned an invalid response.')
  return { items: page.items.filter(item => typeof item.credential_id === 'string'), more: Boolean(page.next_after_id) }
}
