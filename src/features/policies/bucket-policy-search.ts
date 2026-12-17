import { ApiError } from '../../api/client'

/**
 * "Search bucket policies by bucket name" (T021, 009 US6): the prefix search the pinned contract declares on `listAdminBucketPolicies`
 * (the bucket name prefix query parameter, 1 to 63 characters of letters, digits, dots and hyphens, case-insensitive for ASCII, applied with
 * `scope_kind` before `limit`; the order and the `after_key` value cursor are the operation's own; no 409 and no counts).
 * A contract test keeps `bucketPolicySearchDeclared` equal to the pinned document.
 */
export const bucketPolicySearchDeclared = true

export const bucketSearchLabel = 'Search bucket policies by bucket name'
export const bucketSearchMaxLength = 63
const prefixPattern = /^[A-Za-z0-9.-]{1,63}$/
export const isBucketSearchTerm = (term: string) => prefixPattern.test(term)

/** The app default is one retry; an answer the server meant (a 4xx such as 400 for an invalid term) is shown, not repeated. */
export const retryBucketSearch = (failures: number, cause: unknown) => failures < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500)

export const bucketSearchRule = 'Matches the start of the bucket name in the chosen scope, ignoring upper and lower case. 1 to 63 letters, digits, dots (.) or hyphens (-). Press Enter to search now.'
export const bucketSearchInvalidText = 'Not searched. A bucket name prefix has 1 to 63 letters, digits, dots (.) or hyphens (-).'
export const bucketSearchScopeText = (term: string) => `Bucket policies whose bucket name starts with "${term}"`
export const bucketSearchOrderText = (kind: 'direct' | 'virtual') => `${kind === 'direct' ? 'Direct policies are in bucket name order.' : 'Virtual policies are grouped by owning credential and then bucket, not in global bucket order.'} Only the selected scope is searched. The server gives no count for a search.`
export const bucketSearchNoMatchText = (term: string) => `No bucket name starts with "${term}" in this scope.`
export const bucketSearchPendingText = (term: string) => `Searching for bucket names that start with "${term}"...`
export const bucketSearchListedText = (term: string, more: boolean) => `${bucketSearchScopeText(term)} are listed.${more ? ' More are on the next page.' : ''}`
