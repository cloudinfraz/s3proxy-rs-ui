# Research: Bulk cleanup (managed policies and S3 identities)

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Date**: 2026-12-13

This is Phase 0 of the plan. It resolves what [`docs/bulk-cleanup-design-and-plan.md`](../../docs/bulk-cleanup-design-and-plan.md) marked UNVERIFIED by reading the backend source, and records the best-practice sources that the spec's target design follows.

## 1. Method and evidence limits

- **Backend source**: local checkout `/home/jimmyzhang/rustc/projects/s3proxy-rs`, read only. Its working tree is at `4998953` (22 commits after the pin) and has local uncommitted changes. Everything below was read from the **pinned revision** `fb15a24021c10971bb1080e2214d2b8d42c36940` with `git show <pin>:<path>` and `git grep <pin>`, without checking it out. Nothing was built, run, modified, branched, or committed there.
- **Drift check**: `git diff --stat <pin> HEAD` shows no change between the pin and HEAD in any of the handler, model, or repository files cited below. Only `migrations/0005_sts_sessions.sql`, `0006_harden_authz_outbox_dispatch.sql`, `README.md` changed and `0007_converge_assume_role_schema.sql` was added. Those were not read at HEAD; facts about migrations below are at the pin.
- **Contract**: `contracts/admin-openapi.json` sha256 `ba49d681…7cef` matches `contracts/backend-contract.json`. The contract contains no wording about ordering, sorting, or unknown parameters.
- **What source reading does not prove**: the behavior of the deployed dev backend, query plans, or timings. No request was sent to any backend (see the change-safety rule 8 and the "Not verified" list in [plan.md](plan.md)).

Paths below are relative to the backend repository root, at the pin.

## 2. Backend findings (resolving the UNVERIFIED items)

### R1. List ordering and keyset cursors

| List | Query | Ordering and cursor |
|---|---|---|
| `listAdminPolicies` | `src/db/repository/policy_ui.rs:13-39` | `WHERE ($1::UUID IS NULL OR policy.id > $1) … ORDER BY policy.id LIMIT $2` with `$2 = limit + 1` (line 30). If more than `limit` rows return, the page is cut to `limit` and `next_after_id` = the last item's id (lines 34-39). |
| `listIdentityProjectionPage` | query `src/db/repository.rs:1451-1477`; page assembly `src/api/routes/admin_credentials.rs:390-427` | `WHERE ($1::UUID IS NULL OR cm.id > $1) AND ($2::TEXT IS NULL OR cm.access_mode = $2) ORDER BY cm.id LIMIT $3` with `limit + 1` (line 1474); `next_after_id` = last item's `credential_id` (handler lines 411-416). |

**Decision**: both lists are stable keyset pages in ascending primary-key (UUID) order. Ids come from `gen_random_uuid()` (`migrations/0001_schema.sql:183` for policies), so order is effectively random with respect to creation time and name. `next_after_id` non-null means at least one more row existed when the page was read (limit+1 probe), not that more **candidates** exist.
**Contract gap**: the order is not documented in the OpenAPI. The UI may rely on it only as observed behavior; the Phase 2 backend issue asks for it to be documented.

### R2. Cursor behavior after deletes

The cursor predicate is a strict `id > after_id` comparison against a value the client sends; the cursor row does not have to exist. So:
- Re-requesting the **same** `after_id` after deleting rows on that page returns the next rows in id order (backfill). This confirms the plan's "select next batch after refetch" assumption.
- Deleting the row whose id is the cursor of the next page does not break that cursor.
- A row created later with an id below the current cursor is not shown on later pages until the operator goes back to page 1 (random UUIDs). Acceptable; the UI already never claims completeness.

### R3. Unknown query parameters

- `ListAdminPolicies` has `#[serde(deny_unknown_fields)]` (`src/db/models/policy_ui.rs:12-17`); a deserialization failure becomes `400 "Invalid policy page query"` (`src/api/routes/admin_policy_ui.rs:12-13`).
- `ListIdentityProjections` has `#[serde(deny_unknown_fields)]` (`src/api/routes/admin_credentials.rs:232-238`); failure becomes `400 "Invalid identity page query"` (lines 394-395).
- Backend unit test `policy_ui_routes_reject_invalid_queries_and_ids_before_database_access` asserts `GET /policies?offset=1` → 400 (`src/api/routes/admin_policy_ui.rs:656-667`).

**Decision**: the pinned backend **rejects** unknown query parameters with 400; it does not ignore them. The plan's worst case (an older backend silently returning an unfiltered page) does not occur at the pin. A UI that sent a new filter parameter to this backend would get an error, not wrong data. The UI still must not send any undeclared parameter (repository rule), and the client predicate stays as defense in depth (FR-062). This behavior is not stated in the contract; the backend issue asks to document it.

### R4. How attachment and mapping counts are computed; staleness

- Policy summary (list) and policy detail both compute `credential_attachment_count` and `role_attachment_count` live with correlated `SELECT COUNT(*)` sub-queries on `policy_attachments` and `role_policy_attachments` (list `src/db/repository/policy_ui.rs:18-21`, detail `:727-730`). `deletable` is `policy.name <> 'FullAccess'` and `built_in` is `policy.name = 'FullAccess'` (lines 16-17, 725-726). There is no cached or denormalized counter.
- Identity list and detail compute `virtual_bucket_count` (all virtual buckets, enabled or not) and `policy_attachment_count` the same way (`src/db/repository.rs:1462-1465`, `:1488-1491`).
- The list is one SQL statement (one snapshot). Policy detail runs in a `REPEATABLE READ, READ ONLY` transaction (`policy_ui.rs:48-57`).

**Decision**: counts are exact at read time. They become stale only through writes that happen after the page was read. Summary counts **can** differ from a later detail read; the per-item recheck before delete is therefore required, not optional.

### R5. Reviewed policy delete (impact token, 409)

`mutate_admin_reviewed` (`src/db/repository/policy_ui.rs:59-203`):
1. Token format checked first: 64 hex characters, else `400 "Invalid policy review token"` (line 63; `validate_review_token` lines 914-923).
2. `SELECT … FOR UPDATE` on the policy row; missing → `404 "Managed policy not found"` (lines 65-73).
3. Attached credentials locked `FOR UPDATE … NOWAIT` and role attachments `FOR SHARE NOWAIT` (`lock_policy_relationships`, lines 769-793). Lock contention (SQLSTATE `55P03`) → `409 "Policy state is changing; refresh and review again"` (lines 901-912).
4. The detail is reloaded and its token recomputed; a mismatch → `409 "Managed policy changed; refresh and review again"` (lines 75-80).
5. Built-in → `400` (lines 142-146). Otherwise role attachments are detached, attached credentials get an authorization revision bump, the policy row is deleted (credential attachments cascade, `migrations/0001_schema.sql:204-206`), and an audit row is written (lines 147-200).

The token is SHA-256 over policy id, revision, `updated_at` (µs), and the sorted ids of every attached credential and role (`policy_impact_token`, lines 876-894; ids loaded in order at 746-759).
Status mapping: `NotFound` → 404, `Conflict` → 409, `BadRequest` → 400 (`src/core/error.rs:45-80`).

**Decisions**:
- The backend **would delete an attached policy** if asked with a matching token. "Unattached only" is a UI rule. Its guarantee is: the UI rechecks detail, requires zero attachments, and sends that detail's token; any attachment added after the recheck changes the token and the delete returns 409. This is a sound optimistic-concurrency design and stays unchanged.
- Two different 409 causes exist (changed vs. locked). Both mean "not deleted, safe to review again". The contract does not distinguish them by code.

### R6. `deleteCredential` for a missing key, and what it deletes

`delete_credential_mapping` (`src/api/routes/admin_credentials.rs:546-577`):
- Lookup by access key; missing → `404 "Credential not found"` (lines 552-556). If the row disappears between lookup and delete, `deleted == false` → 404 (lines 564-566). Success → 204.
- With PostgreSQL the lookup reads the database, not the cache (`src/core/credentials.rs:482-494`).
- The delete (`src/db/repository.rs:1524-1577`) locks the identity's virtual buckets and deletes the mapping with **no precondition**: no review token, no expected revision, no dependency check. Foreign keys cascade virtual buckets (`migrations/0001_schema.sql:100-102`), policy attachments (`:201-203`), bucket policies (`migrations/0004_credential_scoped_virtual_buckets.sql:70-74`), and STS sessions (`migrations/0005_sts_sessions.sql:113-115`).
- An identity that is the resource credential of an IAM role is protected by `ON DELETE RESTRICT` (`migrations/0005_sts_sessions.sql:47-50`). The resulting database error is mapped to a generic `InternalError` → **500** (`src/core/credentials.rs:503-506`, handler lines 559-562), not 409.

**Decisions**:
- 404 for a missing key is confirmed. The UI's 404-as-success is correct backend-wise but relies on the contract's `default` response (404 is not declared).
- **New risk (not in the design doc)**: identity cleanup can delete mappings that were created **after** the operator reviewed the page, because nothing is rechecked and the backend has no precondition. This is the motivation for FR-040 (UI-only recheck, narrows the window) and FR-064 (BACKEND-REQUIRED conditional delete, closes it).
- A "used by a role" failure appears as a generic failure (500). The UI already classifies it as `failed` (not indeterminate, since `isIndeterminateMutationError` covers only `transport`/`timeout`/`invalid-response`, `src/api/client.ts:16-17`). A clearer message needs a backend 409 (proposal only).

### R7. Index support for an "unattached" filter

- `policies` primary key `id` (`migrations/0001_schema.sql:183`).
- `idx_policy_attachments_policy_id` on `policy_attachments(policy_id)` (`0001_schema.sql:211-212`).
- `idx_role_policy_attachments_policy_role` on `role_policy_attachments(policy_id, role_id)` (`0005_sts_sessions.sql:93-94`).
- `idx_virtual_buckets_credential_enabled_created` on `virtual_buckets(credential_id, enabled, created_at DESC)` (`0001_schema.sql:112-113`).
- No index on `credential_mappings.access_mode`; no partial index or counter column for "unattached" or "unmapped".

**Decision**: an `id`-ordered keyset page filtered by `NOT EXISTS` on both attachment tables can walk the primary key and probe the two attachment indexes per row. When candidates are sparse, one page may scan many policies before it fills (bounded by table size). An exact count is an anti-join over all policies. Both are plausible without new indexes at current sizes, but **not verified** (no `EXPLAIN` was run). The backend issue keeps "index-supported, bounded plan with evidence" as an acceptance criterion.

### R8. Existing count queries

- Overview: four independent `COUNT(*)` totals including `policy_count` (all policies) (`src/api/routes/admin_credentials.rs:338-352`).
- Readiness: a single statement computes `finding_count` and `evaluated_at` together with the requested page (`src/api/routes/admin_readiness.rs:626-634`). This is the in-repo precedent for "count and page from one snapshot, with an evaluation time" and matches the Phase 2 count proposal.
- Legacy identity list returns `{count, items}` where `count` is the number of returned items (`admin_credentials.rs:385`), not a total.

No existing operation returns a count of unattached policies or unmapped identities.

### R9. Corrections to the design doc's UI citations

Read at `3be1517` (same UI source as `d92db6d`): `DataTable` is at `src/components/control.tsx:87` (doc says `:83`) and its mobile `dl` rendering at `:90` (doc says `:85`). `DestructiveDialog` at `:72` is correct and uses an alert dialog (Radix `AlertDialog`). All other spot-checked citations matched.

## 3. Best-practice sources

Sources are cited by name and URL; the spec states its own requirements and does not copy text. "Reachable" means an HTTP 200 from this environment on 2026-12-13; two Google-hosted pages were found through web search but could not be fetched from here.

| Topic | Source | URL | Used for |
|---|---|---|---|
| Bulk select, select-all-matching | Gmail Help, "Delete messages in Gmail" (found by search; not fetchable here) | https://support.google.com/mail/answer/7401 | Page-scoped header select, then an explicit "select all N that match" step with a server-known total |
| Bulk select | PatternFly, "Bulk selection" | https://www.patternfly.org/patterns/bulk-selection/ | Distinguishing "select page" from "select all"; showing the selected count |
| Bulk select, announcements | GitHub Primer, DataTable | https://primer.style/components/data-table | Current-page selection scope; selectable vs non-selectable rows; announcing selection counts |
| Batch actions | Carbon Design System, Data table usage | https://carbondesignsystem.com/components/data-table/usage/ | Batch action bar showing the selected count and scope |
| Table selection | AWS Cloudscape, Table | https://cloudscape.design/components/table/ | Selection in paginated tables; selection does not span pages silently |
| Destructive confirmation levels | AWS Cloudscape, "Delete patterns" | https://cloudscape.design/patterns/resource-management/delete/ | Choosing one-click / simple / additional confirmation by severity |
| Simple confirmation content | AWS Cloudscape, "Delete with simple confirmation" | https://cloudscape.design/patterns/resource-management/delete/delete-with-simple-confirmation/ | Name the resources, state consequences including cascades |
| Typed confirmation | AWS Cloudscape, "Delete with additional confirmation" | https://cloudscape.design/patterns/resource-management/delete/delete-with-additional-confirmation/ | Typed confirmation only for high-severity or cascading deletes |
| Typed confirmation | Microsoft Learn, "Delete resource groups and resources" (Azure portal) | https://learn.microsoft.com/en-us/azure/azure-resource-manager/management/delete-resource-group | Type-the-name confirmation for cascading deletes |
| Typed confirmation | GitHub Docs, "Deleting a repository" | https://docs.github.com/en/repositories/creating-and-managing-repositories/deleting-a-repository | Typed confirmation for irreversible deletes |
| Confirmation dialogs | Nielsen Norman Group, "Confirmation Dialogs Can Prevent User Errors (If Not Overused)" | https://www.nngroup.com/articles/confirmation-dialog/ | Specific consequences, specific button labels, avoid habituation |
| Undo vs. no undo | Nielsen Norman Group, "User Control and Freedom" | https://www.nngroup.com/articles/user-control-and-freedom/ | Disclose when an action cannot be undone |
| Progress | Nielsen Norman Group, "Progress Indicators Make a Slow System Less Insufferable" | https://www.nngroup.com/articles/progress-indicators/ | Determinate "k of N" progress for multi-step operations |
| Error messages | Nielsen Norman Group, "Error-Message Guidelines" | https://www.nngroup.com/articles/error-message-guidelines/ | Per-item, actionable failure reasons |
| Response time | Nielsen Norman Group, "Response Times: The 3 Important Limits" | https://www.nngroup.com/articles/response-times-3-important-limits/ | Feedback during operations longer than about a second |
| Results, empty and loading states | AWS Cloudscape, Flashbar; Empty states; Loading and refreshing | https://cloudscape.design/components/flashbar/ , https://cloudscape.design/patterns/general/empty-states/ , https://cloudscape.design/patterns/general/loading-and-refreshing/ | Result summary with partial success; distinct empty vs. zero-candidate vs. loading vs. error |
| Degraded features | GitHub Primer, "Degraded experiences" | https://primer.style/product/ui-patterns/degraded-experiences/ | Hiding an unavailable enhancement (cross-page count) without blocking the core task |
| Checkbox | W3C WAI-ARIA APG, Checkbox pattern | https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/ | Labelled checkboxes, keyboard Space toggling, mixed state for a header checkbox |
| Table vs. grid | W3C WAI-ARIA APG, Table pattern; Grid pattern | https://www.w3.org/WAI/ARIA/apg/patterns/table/ , https://www.w3.org/WAI/ARIA/apg/patterns/grid/ | Keep a static table with native controls (no grid keyboard model needed) |
| Dialog | W3C WAI-ARIA APG, Alert dialog; Dialog (modal) | https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/ , https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ | Initial focus, focus containment, return focus to the invoking control |
| Status messages | W3C, Understanding WCAG 2.2 SC 4.1.3 Status Messages | https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html | Counts, cap messages, progress, results announced without moving focus |
| Focus | W3C, Understanding WCAG 2.2 SC 2.4.3 Focus Order; SC 2.4.11 Focus Not Obscured (Minimum) | https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html , https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html | Focus after dialog close and after a run |
| Keyboard | W3C, Understanding WCAG 2.2 SC 2.1.1 Keyboard | https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html | Every new control operable by keyboard |
| Relationships | W3C, Understanding WCAG 2.2 SC 1.3.1 Info and Relationships | https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html | Associating cap messages with the controls they describe |
| Error prevention | W3C, Understanding WCAG 2.2 SC 3.3.4 Error Prevention (Legal, Financial, Data) | https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html | Review and confirm before deleting user data |
| Interaction latency | web.dev, "Interaction to Next Paint (INP)" (not fetchable here) | https://web.dev/articles/inp | Keep selection and summary updates synchronous and cheap |
| Pagination | Google AIP-158 Pagination | https://google.aip.dev/158 | Opaque cursors; a changed filter needs a new first page; total size optional |
| Filtering | Google AIP-160 Filtering | https://google.aip.dev/160 | Server-side filter parameter on list methods |
| Delete semantics | Google AIP-135 Standard methods: Delete | https://google.aip.dev/135 | Not-found handling and idempotent delete |
| Preconditions | Google AIP-154 Resource freshness validation (etags) | https://google.aip.dev/154 | Conditional delete with a freshness token (identity proposal) |
| Batch methods | Google AIP-235 Batch methods: Delete | https://google.aip.dev/235 | Why a server batch delete is out of scope (atomicity and token design) |
| Compatibility | Google AIP-180 Backwards compatibility; AIP-185 API versioning | https://google.aip.dev/180 , https://google.aip.dev/185 | Additive changes only; new optional parameters; new operation instead of new fields on strict schemas |
| API guidelines | Microsoft Azure REST API Guidelines | https://github.com/microsoft/api-guidelines/blob/vNext/azure/Guidelines.md | Filtering, paging, conditional requests, and versioning conventions |
| API design | Microsoft Azure Architecture Center, "Web API design best practices" | https://learn.microsoft.com/en-us/azure/architecture/best-practices/api-design | Filtering and pagination parameters; idempotent DELETE |
| API guidelines | Zalando RESTful API Guidelines | https://opensource.zalando.com/restful-api-guidelines/ | Cursor pagination, compatibility rules, deprecation |
| HTTP semantics | IETF RFC 9110 HTTP Semantics (idempotent methods, `If-Match`, 412) | https://www.rfc-editor.org/rfc/rfc9110 | DELETE idempotency; precondition failures |
| Deprecation | IETF RFC 9745 The Deprecation HTTP Response Header Field; RFC 8594 The Sunset HTTP Header Field | https://www.rfc-editor.org/rfc/rfc9745 , https://www.rfc-editor.org/rfc/rfc8594 | Signalling deprecation if a parameter or operation is ever retired |
| Idempotent retries | Stripe API, "Idempotent requests"; IETF draft "The Idempotency-Key HTTP Header Field" | https://docs.stripe.com/api/idempotent_requests , https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ | Background for why per-item delete with not-found-as-done is a safe retry model without keys |
| Keyset pagination | Markus Winand, Use The Index, Luke: "We need tool support for keyset pagination" | https://use-the-index-luke.com/no-offset | Keyset stability under concurrent deletes; index-supported ordering |
| Counting cost | PostgreSQL Wiki, "Count estimate" | https://wiki.postgresql.org/wiki/Count_estimate | Exact count cost; label counts with an evaluation time |

## 4. Decisions derived from the sources

| ID | Decision | Rationale | Alternatives rejected |
|---|---|---|---|
| D1 | Phase 1 selection stays page-scoped, labelled "on this page", with no number about other pages | Gmail/PatternFly/Primer only offer "all matching" when the server knows the total; this contract has no filter or count (R3, R8) | Client page walk (violates `use-cursor-history.ts:5-10` and `docs/decisions/readiness.md`); client-side extrapolation |
| D2 | "Select all N matching" only after a server filter and a server count exist (Phase 2) | Requires an authoritative set and a total from one snapshot (readiness precedent R8) | Adding `total` to `AdminPolicyPage` (strict schema breaks deployed UIs) |
| D3 | Keep simple confirmation for unattached policies; propose typed confirmation only for cascading or all-matching runs | Cloudscape severity levels; NN/g warns against overusing friction. Unattached-policy delete has no cascade (R5) | Typed confirmation on every batch (habituation; changes MNC-P7) |
| D4 | Never auto-continue to another batch | Each batch is a separate consent (Cloudscape, NN/g); bounded blast radius per confirmation | Chained batches after one confirmation |
| D5 | Determinate progress "k of N" in a polite status region | NN/g progress, WCAG 4.1.3 | Spinner only (existing "Applying…") |
| D6 | Recheck each identity before delete and require unchanged dependency counts | R6: no backend precondition; mirrors the policy token model; AIP-154 | Trust the page snapshot (current behavior; data-loss window) |
| D7 | Not-found during delete or recheck means "already gone" on both pages (owner decision, see spec Clarifications) | RFC 9110 and AIP-135 idempotent delete; R5/R6 status codes | Counting it as failed (current policy behavior) |
| D8 | Backend change is additive: optional filter parameter, new count operation, documented order and unknown-parameter rejection; no new fields on existing strict schemas | AIP-180, Azure and Zalando guidelines; Ajv `additionalProperties: false` in the UI | New response fields; server batch delete (AIP-235 complexity) |
| D9 | Static table with native checkboxes, not an ARIA grid | APG table vs. grid guidance; the existing `DataTable` is a table | Grid keyboard model (large change to a shared component) |
