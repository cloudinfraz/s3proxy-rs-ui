/** The production React Query defaults, shared with page tests so they run under the real refetch policy. */
export const appQueryDefaults = { queries: { retry: 1, staleTime: 10_000, refetchOnWindowFocus: 'always' as const } }
