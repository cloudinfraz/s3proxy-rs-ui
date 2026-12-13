# Backend proposal (BACKEND-REQUIRED, not part of the pinned contract)

**Status**: PROPOSAL ONLY. Nothing here exists in `contracts/admin-openapi.json` or in the backend. Names are suggestions for the backend owners. No issue has been filed. The UI must not use any of this until the backend is deployed, probed, and the contract re-pinned through the documented process (`CONTRIBUTING.md`, "Updating the backend contract").

Grounding: backend source at the pin, [../research.md](../research.md) R1-R8.

## B1. Candidates-only filter on the policy list (US5, FR-060)

- `GET /admin/ui/policies` (`listAdminPolicies`) gains optional query parameter `attachment_state`, enum `["unattached"]`.
- Semantics: rows with `deletable = true` and no row in `policy_attachments` and no row in `role_policy_attachments` for the policy, i.e. exactly the summary fields' definition (`src/db/repository/policy_ui.rs:16-21`).
- Response: unchanged `AdminPolicyPage` (no new fields; `additionalProperties: false` in deployed UIs).
- Order and cursor: document the existing behavior (ascending `id`, strict `id > after_id`, backfill after deletes; R1, R2).
- Invalid value: 400. Document that unknown query parameters are rejected with 400 (existing `deny_unknown_fields`, R3).
- Plan evidence: `EXPLAIN (ANALYZE, BUFFERS)` on a realistic data set; existing indexes `idx_policy_attachments_policy_id`, `idx_role_policy_attachments_policy_role`, and the primary key are expected to suffice (R7, not verified).

## B2. Candidate count operation (US5, FR-061)

- New operation, e.g. `GET /admin/ui/policies/cleanup-summary` (`getAdminPolicyCleanupSummary`), response `{ unattached_deletable_count: integer ≥ 0, evaluated_at: date-time }`, `additionalProperties: false`.
- Count and `evaluated_at` from one statement, following the readiness summary precedent (`src/api/routes/admin_readiness.rs:626-634`).
- A new operation, not new fields on `AdminPolicyPage` or `AdminOverviewSummary`, for compatibility with deployed UIs (same reasoning as `docs/decisions/readiness.md`).
- The `/admin/ui/` path must also be added to the UI proxy rules (`vite.config.ts`, `nginx.conf`) when re-pinned; `src/api/ui-proxy-contract.test.ts` enforces it.

## B3. Identity filter and count (US6, FR-067)

- `listIdentityProjectionPage` gains optional `mapping_state=unmapped` (virtual with no virtual buckets), same page schema, 400 on invalid.
- New count operation analogous to B2. No index exists on `credential_mappings.access_mode` (R7); plan evidence required.

## B4. Reviewed identity delete (US7, FR-064)

Problem: `DELETE /admin/credentials/{access_key}` deletes with no precondition and cascades virtual buckets, policy attachments, bucket policies, and STS sessions (R6).

Options for the backend owners (pick one):
1. A new reviewed operation under `/admin/ui/` with a body `{ expected_impact_token }`, where the token hashes the identity id, its revision, and its virtual bucket and policy attachment ids, mirroring `policy_impact_token` (`src/db/repository/policy_ui.rs:876-894`); mismatch → 409; the token is returned by `getIdentityProjection` through a **new** detail operation or schema (not a new field on `IdentityProjection`, which is strict).
2. Conditional request on the existing delete with `If-Match` carrying an entity tag from a new detail operation; mismatch → 412 (RFC 9110). Adding a request header is additive for old UIs.

Also: return 409 (not 500) when `iam_roles.resource_credential_id ON DELETE RESTRICT` blocks deletion (`migrations/0005_sts_sessions.sql:47-50`), and declare 404 on `deleteCredential` in the OpenAPI.

## Compatibility rules for all of the above

- Additive only: new optional parameters, new operations, new optional request headers. No new fields in existing response schemas. No change for callers that omit the new parameter.
- Deprecation (if any operation is ever retired): announce with `Deprecation` and `Sunset` headers (RFC 9745, RFC 8594) and a release note; not needed for this proposal.
- Deployment order: backend deployed and the real endpoint probed with an authenticated request before the UI pin merges; UI deploy after backend deploy.
