/**
 * Identity cleanup capabilities declared by the pinned contract (contracts/admin-openapi.json, backend 98d90eb, spec 090):
 * the `mapping_state=unmapped_virtual` filter on `listIdentityProjectionPage` and the bounded `getAdminIdentityCleanupSummary`.
 * A contract test keeps these flags equal to the pinned document, so a re-pin that drops either one turns its UI off (FR-065, FR-063).
 */
export const identityCleanupCapability: { readonly unmappedFilter: boolean; readonly serverCount: boolean; readonly search: boolean } = {
  unmappedFilter: true,
  serverCount: true,
  /** The access key and Azure account prefix parameters of the same list operation (009 US5, T015). */
  search: true,
}
