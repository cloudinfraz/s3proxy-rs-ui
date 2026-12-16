/**
 * "Search policies by name" (T013, 009 US5): the prefix search the pinned contract declares on `listAdminPolicies`
 * (the name prefix query parameter, 1 to 128 characters of the policy name alphabet, case-insensitive for ASCII, ordered by lower-case name then id).
 * A contract test keeps `policyNameSearchDeclared` equal to the pinned document, so a re-pin that drops the parameter
 * removes the field and leaves only the exact finder (US5-8).
 */
export const policyNameSearchDeclared = true

export const policySearchLabel = 'Search policies by name'
export const policySearchMaxLength = 128
const prefixPattern = /^[A-Za-z0-9_.-]{1,128}$/
export const isPolicySearchTerm = (term: string) => prefixPattern.test(term)

export const policySearchRule = 'Matches the start of the name, ignoring upper and lower case. 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-). Press Enter to search now.'
export const policySearchInvalidText = 'Not searched. A name prefix has 1 to 128 letters, digits, underscores (_), dots (.) or hyphens (-).'
export const policySearchScopeText = (term: string) => `Policies whose name starts with "${term}"`
export const policySearchOrderText = 'Ordered by name, ignoring upper and lower case, then by id. The server gives no count for a search.'
export const policySearchNoMatchText = (term: string) => `No policy name starts with "${term}".`
export const policySearchPendingText = (term: string) => `Searching for names that start with "${term}"...`
export const policySearchListedText = (term: string, more: boolean) => `${policySearchScopeText(term)} are listed.${more ? ' More are on the next page.' : ''}`
export const policySearchRestartedText = 'The list changed while you were paging, so the search restarted at page 1.'
