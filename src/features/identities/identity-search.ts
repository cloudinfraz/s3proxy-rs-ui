
export type IdentitySearchField = 'access_key' | 'azure_account'
export type IdentitySearch = { field: IdentitySearchField; term: string }

type Spec = {
  label: string
  /** The query parameter of `listIdentityProjectionPage`. */
  param: 's3_access_key_prefix' | 'azure_account_prefix'
  /** The pattern and length the pinned contract declares for the parameter (a contract test keeps them equal). */
  pattern: RegExp
  maxLength: number
  subject: string
  order: string
  rule: string
}

export const identitySearchFields: Record<IdentitySearchField, Spec> = {
  access_key: {
    label: 'Access key',
    param: 's3_access_key_prefix',
    pattern: /^[A-Za-z0-9]{1,20}$/,
    maxLength: 20,
    subject: 'access key',
    order: 'ordered by access key (stored upper case), then id',
    rule: 'Access key prefix: 1 to 20 letters or digits, no spaces.',
  },
  azure_account: {
    label: 'Azure account',
    param: 'azure_account_prefix',
    pattern: /^[!-~]{1,255}$/,
    maxLength: 255,
    subject: 'Azure account',
    order: 'ordered by Azure account in lower case (byte order), then id',
    rule: 'Azure account prefix: 1 to 255 printable ASCII characters, no spaces.',
  },
}

export const identitySearchCoverage = 'Searches the start of the access key or Azure account of S3 identities in the current view. It matches prefixes only. Upper and lower case letters match alike.'

export const isValidIdentityTerm = (field: IdentitySearchField, term: string) => identitySearchFields[field].pattern.test(term)

/** Stable identity of a search for query keys, cursor reset keys and selection page keys. */
export const identitySearchKey = (search: IdentitySearch | null) => search ? `${search.field}:${search.term}` : ''

export const identitySearchLabel = ({ field, term }: IdentitySearch) => {
  const spec = identitySearchFields[field]
  return `Identities whose ${spec.subject} starts with "${term}", ${spec.order}. Upper and lower case letters match alike. No count is available for a search.`
}
export const identitySearchNoResultText = ({ field, term }: IdentitySearch) => `No identities whose ${identitySearchFields[field].subject} starts with "${term}".`
export const identitySearchInvalidText = (field: IdentitySearchField) => `Not searched. ${identitySearchFields[field].rule}`
export const identitySearchFailedText = ({ term }: IdentitySearch) => `The search for "${term}" failed. Clear the search to see the list again.`
export const identitySearchRestartedText = 'The list changed while paging, so the search restarted from page 1.'

