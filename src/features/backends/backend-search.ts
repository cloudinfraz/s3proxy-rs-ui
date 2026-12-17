import { ApiError } from '../../api/client'

/**
 * "Search backends by name" in the backend pickers (T022, 009 US6-1): the prefix search the pinned contract declares on
 * `listBackendOptions` (1 to 255 characters of letters, digits, underscores and hyphens, case-insensitive for ASCII, ordered by
 * lower-case name then id with an exact match first; a vanished cursor answers 409 only with a prefix; no counts).
 * A contract test keeps `backendSearchDeclared` equal to the pinned document.
 */
export const backendSearchDeclared = true

export const backendSearchLabel = 'Search backends by name'
export const backendSearchMaxLength = 255
const prefixPattern = /^[A-Za-z0-9_-]{1,255}$/
export const isBackendSearchTerm = (term: string) => prefixPattern.test(term)

/** The app default is one retry; an answer the server meant (400 invalid term, 409 vanished cursor) is shown or handled, not repeated. */
export const retryBackendSearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)
export const isBackendSearchConflict = (cause: unknown): cause is ApiError => cause instanceof ApiError && cause.status === 409

export const backendSearchRule = 'Matches the start of the backend name, ignoring upper and lower case. 1 to 255 letters, digits, underscores (_) or hyphens (-). Press Enter to search now.'
export const backendSearchInvalidText = 'Not searched. A backend name prefix has 1 to 255 letters, digits, underscores (_) or hyphens (-).'
export const backendSearchScopeText = (term: string) => `Backends whose name starts with "${term}"`
export const backendSearchOrderText = 'ordered by name, ignoring upper and lower case, then by id; an exact match is first'
export const backendSearchNoMatchText = (term: string) => `No backend name starts with "${term}".`
export const backendSearchPendingText = (term: string) => `Searching for backend names that start with "${term}"...`
export const backendSearchListedText = (term: string, more: boolean) => `${backendSearchScopeText(term)} are listed.${more ? ' More are on the next page.' : ''}`
export const backendSearchMoreNote = (term: string) => `More backends start with "${term}" than shown. Type more characters or use the next page.`
export const backendSearchRestartedText = 'The list changed while you were paging, so the search restarted at page 1.'
