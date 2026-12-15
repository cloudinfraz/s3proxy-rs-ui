/**
 * Policy cleanup capabilities declared by the pinned contract (contracts/admin-openapi.json, backend 203c993):
 * the unattached filter on the managed policy list and the bounded cleanup count. A contract test keeps
 * these flags equal to the pinned document, so a re-pin that drops either one turns its UI off (FR-060, FR-061, FR-063).
 */
export const policyCleanupCapability: { readonly unattachedFilter: boolean; readonly serverCount: boolean } = {
  unattachedFilter: true,
  serverCount: true,
}
