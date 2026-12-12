# Decision: backend-authored configuration readiness

**Status**: Accepted and implemented in the UI (merged via PR #36, 2026-09-13).
**Issues**: UI #26 and #32.

## Context

`GET /admin/ui/overview` returns count-only data and its published schema
(`AdminOverviewSummary`) rejects additional properties, so readiness fields cannot be
added to it without breaking strict clients. Client-side derivation of readiness
(`deriveReadiness`) needed complete identity, mapping, backend, key, role and capability
inventories, but those resources are paginated and refreshed independently, so a browser
could not evaluate them completely or consistently. It also used browser time for expiry.
Fetching page one only, walking every page, or restoring an unbounded identity list would
break the completeness and scalability constraints.

## Decision

1. Readiness is **authored by the backend**, not derived in the browser. The UI no longer
   contains a business-rule evaluator; `src/features/overview/readiness.ts` only maps
   finding codes and resource identities to presentation (messages, routes).
   `deriveReadiness` is therefore superseded, not literally satisfied.
2. The authoritative operation is `GET /admin/ui/readiness`
   (operation ID `getAdminReadiness`, `contracts/admin-openapi.json`). It is additive;
   `/admin/ui/overview` stays unchanged and remains the count authority.
3. Completeness: the backend evaluates the complete configuration. The response is a
   bounded page (`limit` default 20, max 100, keyset `after_key`) plus a global
   `finding_count` and a status, so completeness does not depend on the client
   fetching every page. The UI requests 20 per page.
4. Finding codes (`ConfigurationFindingCode`) and resource identities
   (`resource_kind`, `resource_id`) are contractual. The backend does not emit UI URLs.
5. Health and capabilities keep their own authorities: `/health` and `/admin/health`
   for runtime health, `/admin/capabilities` for capabilities. The readiness operation
   is on-demand configuration analysis, **not** a liveness, readiness, startup, or load
   balancer probe (README.md, docs/deployment.md).
6. Client behavior: load on Overview entry, explicit refresh, and after control-data
   invalidation by configuration mutations; results stay fresh for 60 seconds
   (`staleTime: 60_000`); no interval polling and no refetch on window focus
   (`src/api/control.ts`, `src/features/overview/OverviewPage.tsx`).

## Ownership

| Concern | Owner |
| --- | --- |
| Rules, data evaluation, finding codes, counts, expiry time | Backend (`s3proxy-rs`) |
| Contract (`getAdminReadiness`) | Backend OpenAPI, pinned in this repo |
| Message text, routes, layout, pagination controls | UI |
| Runtime health and capabilities | `/admin/health`, `/admin/capabilities` |

## Rollout and compatibility

The backend change must be implemented, deployed, and probed before the OpenAPI contract
is pinned here and before dependent UI behavior is enabled (README.md "Control API
boundary", docs/deployment.md). Because the operation is additive, older backends and
strict clients of `/admin/ui/overview` are unaffected. A UI built against the pinned
contract requires a backend that serves `/admin/ui/readiness`; the deployed UI check
verifies anonymous `403` from the readiness route and the served OpenAPI checksum.

## What cannot be confirmed from this repository

- Which backend version is deployed in any environment. The pinned contract is
  `s3proxy-rs Control API` 0.6.3, but this repo cannot show what is running.
- The historical order in which the backend operation and the UI pin were released.
  The repository history only shows the UI side (PR #36 merged 2026-09-13).
- Backend internals (transaction isolation, time source, finding ordering). These are
  backend commitments, not verifiable here.
