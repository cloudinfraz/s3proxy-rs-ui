/**
 * "Search bucket routing by virtual bucket name" (T020, 009 US6-1): the prefix search the pinned contract declares on
 * `listVirtualMappings` (1 to 63 characters of the virtual bucket name alphabet, case-insensitive for ASCII, ordered by
 * lower-case name then id). The contract declares no owner access key prefix, so none is offered. A contract test keeps
 * `mappingSearchDeclared` equal to the pinned document.
 */
export const mappingSearchDeclared = true

export const mappingSearchLabel = 'Search bucket routing by virtual bucket name'
export const mappingSearchMaxLength = 63
const prefixPattern = /^[A-Za-z0-9-]{1,63}$/
export const isMappingSearchTerm = (term: string) => prefixPattern.test(term)

export const mappingSearchRule = 'Matches the start of the virtual bucket name, ignoring upper and lower case. 1 to 63 letters, digits or hyphens (-). Press Enter to search now.'
export const mappingSearchInvalidText = 'Not searched. A virtual bucket name prefix has 1 to 63 letters, digits or hyphens (-).'
export const mappingSearchScopeText = (term: string) => `Bucket routing whose virtual bucket name starts with "${term}"`
export const mappingSearchOrderText = 'Ordered by virtual bucket name, ignoring upper and lower case, then by id. The server gives no count for a search.'
export const mappingSearchNoMatchText = (term: string) => `No virtual bucket name starts with "${term}".`
export const mappingSearchPendingText = (term: string) => `Searching for virtual bucket names that start with "${term}"...`
export const mappingSearchListedText = (term: string, more: boolean) => `${mappingSearchScopeText(term)} are listed.${more ? ' More are on the next page.' : ''}`
export const mappingSearchRestartedText = 'The list changed while you were paging, so the search restarted at page 1.'
