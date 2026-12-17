/**
 * "Search roles by name" (T019, 009 US6-1): the prefix search the pinned contract declares on `listAdminRoles`
 * (the role name prefix query parameter, 1 to 64 characters of the role name alphabet, case-insensitive for ASCII,
 * ordered by lower-case role name then id). A contract test keeps `roleNameSearchDeclared` equal to the pinned document.
 */
export const roleNameSearchDeclared = true

export const roleSearchLabel = 'Search roles by name'
export const roleSearchMaxLength = 64
const prefixPattern = /^[A-Za-z0-9_+=,.@-]{1,64}$/
export const isRoleSearchTerm = (term: string) => prefixPattern.test(term)

export const roleSearchRule = 'Matches the start of the role name, ignoring upper and lower case. 1 to 64 letters, digits or the characters _ + = , . @ - . Press Enter to search now.'
export const roleSearchInvalidText = 'Not searched. A role name prefix has 1 to 64 letters, digits or the characters _ + = , . @ -'
export const roleSearchScopeText = (term: string) => `Roles whose name starts with "${term}"`
export const roleSearchOrderText = 'Ordered by role name, ignoring upper and lower case, then by id. The server gives no count for a search.'
export const roleSearchNoMatchText = (term: string) => `No role name starts with "${term}".`
export const roleSearchPendingText = (term: string) => `Searching for role names that start with "${term}"...`
export const roleSearchListedText = (term: string, more: boolean) => `${roleSearchScopeText(term)} are listed.${more ? ' More are on the next page.' : ''}`
export const roleSearchRestartedText = 'The list changed while you were paging, so the search restarted at page 1.'
