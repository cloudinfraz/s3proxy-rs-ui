# Bulk cleanup design and implementation plan

Status: Proposed; Phase 1 UI-only, Phase 2 backend-first, not started.

Scope: Policies > Managed policies and S3 identities bulk cleanup. This document is a plan only: no code, contract, issue, or PR changes accompany it, and no backend was contacted. Source references (file and line numbers) were read at commit `d92db6d` and may drift. Contract pin: `contracts/backend-contract.json` (`cloudinfraz/s3proxy-rs` revision `fb15a24021c10971bb1080e2214d2b8d42c36940`), `contracts/admin-openapi.json` (`info.version` 0.6.3). Backend source was NOT read; every backend statement below is from the contract only.
Legend: **[UI-ONLY]** can ship against the pinned contract. **[BACKEND-REQUIRED]** cannot ship until the backend change is deployed and the contract re-pinned (the #42 / #70 pattern).

---

## 1. Current behavior inventory (must-not-change list)

### 1.1 Managed policies (`src/features/policies/ManagedPolicies.tsx`, `src/features/policies/use-policy-cleanup.ts`)

| # | Behavior | Source | Covered by |
|---|---|---|---|
| P1 | List requests `listAdminPolicies` with `limit: 100` and `after_id` = current cursor; rejects a page whose `items` is not an array or exceeds `max_page_size`. | `ManagedPolicies.tsx:17-21` | `ManagedPolicies.test.tsx:328` (query shape); `ManagedPolicies.budget.test.tsx:43,50,56` (100 and 200 item budgets) |
| P2 | Candidate = `deletable && credential_attachment_count === 0 && role_attachment_count === 0`, from the **current page only**. | `use-policy-cleanup.ts:16` | `ManagedPolicies.test.tsx:60` (one unattached + one attached); attached-row has no checkbox: NOT COVERED |
| P3 | "Select" column and "Select unattached" button render only when the page has at least 1 candidate. | `ManagedPolicies.tsx:31,35` | presence: `ManagedPolicies.test.tsx:60`; absence with 0 candidates: NOT COVERED |
| P4 | "Select unattached" **replaces** the selection with the first `batchOperationLimit` (20) candidates in page order and clears failures (does not clear `result`). | `use-policy-cleanup.ts:54` | 1-candidate case `ManagedPolicies.test.tsx:60`; the 20 cap and >20 candidates: NOT COVERED |
| P5 | Manual checkbox toggle: adds only while selection size < 20; the 21st is silently ignored (no message). Toggle clears `result` and `failures`. | `use-policy-cleanup.ts:19-28` | NOT COVERED |
| P6 | "Delete selected (N)" always rendered; disabled when N = 0 or pending. N counts selected ids that are candidates on the current page data. | `ManagedPolicies.tsx:31`, `use-policy-cleanup.ts:17` | label: `ManagedPolicies.test.tsx:60,328`; disabled state: NOT COVERED |
| P7 | Confirmation `DestructiveDialog` title "Delete unattached policies", fixed description (recheck + no rollback), confirm label "Delete N policies", impact list "`name`: 0 identity attachments, 0 role attachments". | `ManagedPolicies.tsx:43` | title and label: `ManagedPolicies.test.tsx:60`; description and impact list text: NOT COVERED |
| P8 | Per item, sequentially: `getAdminPolicy` recheck; if no longer deletable/unattached, item fails with "Policy is no longer an unattached cleanup candidate"; else `deleteReviewedAdminPolicy` with `{ expected_impact_token }` from the fresh detail (`deletePolicyRequest`, which also refuses built-in/`FullAccess`). | `use-policy-cleanup.ts:33-38`, `policy-state.ts:54-59` | happy path `ManagedPolicies.test.tsx:60`; FullAccess guard `policy-state.test.ts`; "changed since selection" path: NOT COVERED |
| P9 | Sequential, no retries, failures classified failed vs indeterminate (`transport`/`timeout`/`invalid-response`). | `batch.ts:12-28`, `client.ts:16-18` | `batch.test.ts:6`; page-level indeterminate path: NOT COVERED (the page test mocks `isIndeterminateMutationError` to `false`, `ManagedPolicies.test.tsx:11`) |
| P10 | After run: dialog closes; selection = failed + indeterminate ids; status "X deleted, Y failed, Z need verification."; failure list "`name`: deletion failed" / "`name`: deletion outcome needs verification"; `invalidateControl` refetches all control queries. | `use-policy-cleanup.ts:39-47` | status text (success only): `ManagedPolicies.test.tsx:60`; failure list, retained selection, invalidation: NOT COVERED |
| P11 | Next/previous page clears the selection; create returns to page 1. | `ManagedPolicies.tsx:42,46` | next + create: `ManagedPolicies.test.tsx:328`, `:269`; previous: NOT COVERED |
| P12 | Refresh does not clear selection; a selected id that disappears from the refetched page silently drops out of N. | `ManagedPolicies.tsx:31`, `use-policy-cleanup.ts:17` | NOT COVERED |
| P13 | Attachments column "`a` identities / `r` roles"; Protection column "Operator managed" / "Built in". | `ManagedPolicies.tsx:38-39` | NOT COVERED at page level ("Built in" appears in `e2e/mocked/policies.spec.ts`, not for this column specifically; not verified) |
| P14 | Single-policy reviewed delete via detail dialog (separate path, `use-policy-workflow.ts`). | `use-policy-workflow.ts:71-93` | `ManagedPolicies.test.tsx:46,251` |
| P15 | No mocked browser (Playwright) test exercises policy bulk cleanup. | — | NOT COVERED (`grep` of `e2e/` finds no "Select unattached") |

Blast radius (shared pieces):
- `batchOperationLimit` / `runBoundedBatch` (`src/features/operations/batch.ts`) are used by **both** cleanup hooks only (`use-policy-cleanup.ts`, `use-identity-cleanup.ts`). Changing the limit changes both pages.
- `policyKeys.managedList(cursor)` is also used by `IdentityPolicies.tsx:22` (attach dropdown) with the **same key but a different `queryFn`** (no page validation). Any change to the managed list query (page size, filter) must use a distinct key, or the two views will share incompatible cache entries.
- `DestructiveDialog`, `DataTable` (`src/components/control.tsx:72,83`) are shared by every page; do not change them for this work.
- `useCursorHistory` (`src/features/lifecycle/use-cursor-history.ts`) is shared; its contract is "never fetches, guesses, or walks pages in the background" (lines 6-10). This plan keeps it.

### 1.2 S3 identities (`src/features/identities/IdentitiesPage.tsx`, `use-identity-cleanup.ts`, `IdentityCleanup.tsx`, `IdentityTable.tsx`)

| # | Behavior | Source | Covered by |
|---|---|---|---|
| I1 | Page lists `listIdentityProjectionPage` with `limit: 100`, `after_id`, `access_mode` = `direct` in the Direct view, omitted in the All view. | `src/api/control.ts:26-33`, `use-identity-data.ts:8-9` | `IdentitiesPage.test.tsx:104`, `IdentitiesPage.lifecycle.test.tsx:414-454` |
| I2 | Candidate = `access_mode === 'virtual'` and (`virtual_bucket_count === 0` or it is the readiness identity from `?finding=identity_no_enabled_mapping&credential_id=`), deduplicated by `credential_id`; the readiness identity is added even when not on the current page. | `use-identity-cleanup.ts:22-23` | basic: `IdentitiesPage.test.tsx:129`; readiness-candidate inclusion and off-page readiness row: NOT COVERED at page level |
| I3 | Cleanup panel only in the All view and only when candidates exist; text, "Readiness candidate: `key`" line, "Select listed candidates", "Delete selected (N)" disabled when N = 0 or pending. | `IdentityCleanup.tsx:4-15`, `IdentitiesPage.tsx:41` | buttons: `IdentitiesPage.test.tsx:129`, `e2e/mocked/identity-lifecycle.spec.ts:37`; hidden in Direct view, disabled states, readiness line: NOT COVERED |
| I4 | "Select listed candidates" replaces selection with the first 20 candidates. | `use-identity-cleanup.ts:37-40` | 1-candidate case only; 20 cap: NOT COVERED |
| I5 | Toggle cap 20, silent; toggle clears result and failures. | `use-identity-cleanup.ts:26-35` | NOT COVERED |
| I6 | Dialog "Delete obsolete identities", confirm "Delete N identities", impact "`key`: m mappings, p policy attachments". | `IdentityCleanup.tsx:22-24` | `IdentitiesPage.test.tsx:129`, `identity-lifecycle.spec.ts:37` |
| I7 | `deleteCredential` per access key, sequential; HTTP 404 counted as success (idempotent); run goes through `useReviewedMutation.submit` (supersede/unmount safe). | `use-identity-cleanup.ts:42-63` | happy path covered; 404-as-success: NOT COVERED; unmount `IdentitiesPage.lifecycle.test.tsx:381`; superseded `:398` |
| I8 | Result status text and failure list keyed by access key; selection retains failed + indeterminate. | `use-identity-cleanup.ts:52-59` | success text covered; failure list and retained selection: NOT COVERED |
| I9 | View change, page change, readiness deep-link change clear selection and close the dialog without sending. | `IdentitiesPage.tsx:40,46`, `use-identity-cleanup.ts:76` | scope change `IdentitiesPage.lifecycle.test.tsx:527`; page change clearing selection: NOT COVERED |
| I10 | Select column hidden in Direct view and when no candidates. | `IdentityTable.tsx:18` | NOT COVERED |

Note on wording: the identity predicate counts **mappings only**; `policy_attachment_count` may be non-zero and deletion removes those attachments (panel text, `IdentityCleanup.tsx:14`). This must not change.

---

## 2. Contract facts (`contracts/admin-openapi.json`)

All responses are validated at runtime against the pinned schema with Ajv (`src/api/operations.ts:82-83`, generated `src/api/generated/validators.js`). All page and summary schemas below declare `additionalProperties: false`. Consequence: **a backend that adds a response field to an existing schema makes the currently deployed UI reject that response as invalid** (`ApiError` kind `invalid-response`). Any backend change must be additive in a way that old UIs never receive new fields.

| Operation id | Method, path | Query / body | Response | Errors in contract |
|---|---|---|---|---|
| `listAdminPolicies` | GET `/admin/ui/policies` | `after_id` (uuid), `limit` (1..200, default 100). **No filter, no sort, no count parameter.** | `AdminPolicyPage { items: AdminPolicySummary[], next_after_id: uuid\|null, default_page_size: const 100, max_page_size: const 200 }`. **No total or matching count.** | 400, 403, default `ControlError` |
| `getAdminPolicy` | GET `/admin/ui/policies/{policy_id}` | — | `AdminPolicyDetail { policy: AdminPolicySummary, document, impact_token: ^[0-9a-f]{64}$ }` | 400, 403, 404, default |
| `deleteReviewedAdminPolicy` | DELETE `/admin/ui/policies/{policy_id}` | body required `ReviewPolicyDeleteRequest { expected_impact_token }` | `AdminPolicyMutationResult { changed, deleted, detail: AdminPolicyDetail\|null }` | 400, 403, 404, 409, default |
| `getAdminOverview` | GET `/admin/ui/overview` | — | `AdminOverviewSummary { identity_count, bucket_routing_count, backend_count, policy_count }` — **total** policies, not unattached | — |
| `listIdentityProjectionPage` | GET `/admin/ui/identity-pages` | `after_id`, `limit` (1..200, default 100), `access_mode` (`CredentialAccessMode`: `direct`\|`virtual`). **No mapping-count filter, no count.** | `IdentityProjectionPage { items: IdentityProjection[], next_after_id, default_page_size: 100, max_page_size: 200 }` | 400, 403, default |
| `getIdentityProjection` | GET `/admin/ui/identities/{credential_id}` | — | `IdentityProjection` (includes `virtual_bucket_count`, `policy_attachment_count`, both `minimum: 0`) | 403, 404, default |
| `deleteCredential` | DELETE `/admin/credentials/{access_key}` | **no body, no review token** | 204 empty | 403, default (404 is not declared; the UI's 404-as-success relies on the default response) |
| `getAdminReadiness` | GET `/admin/ui/readiness` | `after_key`, `limit` (1..100, default 20) | `ConfigurationDiagnosticsResponse` with global `finding_count`; code `identity_no_enabled_mapping` (resource kind `identity`) | — |

Mapping counts: `AdminPolicySummary.credential_attachment_count` and `role_attachment_count` (integers, `minimum: 0`); `IdentityProjection.virtual_bucket_count`, `policy_attachment_count`.

Error body: `ControlError` is S3 XML `Error { Code, Message, RequestId? }` or plain-text `ValidationError` (`components/responses/ControlError`). No machine-readable per-item conflict code is specified beyond HTTP status.

Searched and absent from the contract (all query parameter names in the file are `after_id`, `after_key`, `limit`, `access_mode`, `scope_kind`): any `unattached`/`attached` filter, `total`/`count` on list pages, sort/order parameter, bulk or batch delete operation, server-side batch limit.

### Guaranteed vs assumed

| Topic | Backend guarantees (contract) | UI currently assumes |
|---|---|---|
| Page size | `limit` max 200; page reports `max_page_size` 200 | requests 100 (`ManagedPolicies.tsx:18`, `control.ts:21`) |
| Ordering | **Not stated** for any list. `after_id` is a uuid. | Implicitly stable keyset order by id (not documented; UNVERIFIED) |
| Cursor after delete | Not stated | Refetching the same `after_id` after deletes returns the following items (backfill) — UNVERIFIED |
| Total / unattached count | Only `policy_count` (all policies) via overview | none used |
| Server batch limit | None; delete is one item per request | `batchOperationLimit = 20` is a **UI-only** limit (`batch.ts:3`) |
| Reviewed delete | Policies: `expected_impact_token` required, 409 on mismatch (declared) | Re-read detail just before each delete |
| Identity delete | No review token; 204 | 404 treated as already deleted |
| Attachment counts | Present on summary and detail | Summary counts can be stale; the recheck uses detail |
| Unknown query params | Not stated | n/a today. Important for Phase 2: if an old backend ignores an unknown filter param, it would return an **unfiltered** page |

---

## 3. Gaps between the product owner design and the contract

Product owner design: "select in batches of 20 or select all; if fewer than 20 select the maximum". Observed data shape: a page of 100 policies with 2 unattached, 55 attached to an identity, 43 attached to a role.

| Product owner ask | Supported now? | Why |
|---|---|---|
| Select up to 20 candidates; if fewer, select all of them | **Yes, page-scoped** (P4, I4) | `candidates.slice(0, 20)` already does "min(20, candidates on page)". |
| Show how many candidates are on this page and that 20 is the cap | **Yes, UI-only** | Counts derive from the loaded page; the cap from `batchOperationLimit`. |
| "Next batch of 20" on the same page when the page has > 20 candidates | **Yes, UI-only** | After a run, `invalidateControl` refetches; deleted items leave the page; "Select unattached" again picks the next 20. No new endpoint needed. |
| Know how many unattached policies exist **across all pages** | **No — BACKEND-REQUIRED** | No filter and no count. The only alternatives are walking every page (forbidden: product owner rule, `use-cursor-history.ts:6-10`, the readiness decision `docs/decisions/readiness.md`) or slicing client-side (incomplete and misleading). `policy_count` counts all policies. |
| Jump to the next page that contains candidates | **No — BACKEND-REQUIRED** | Same reason; the UI can only offer the normal Next page. |
| "Select all N matching" (Gmail/GitHub style) across pages | **No — BACKEND-REQUIRED** | Needs an authoritative server filter (to enumerate exactly the matching set) and a count (to show N). Even with both, deletion is per item and the UI cap is 20 per run, so "all matching" means repeated filtered batches, not one request. |
| Same for identities ("virtual with 0 mappings") | Partially | `access_mode=virtual` exists server-side, but there is no `virtual_bucket_count = 0` filter and no count. Readiness `identity_no_enabled_mapping` is a **different predicate** ("no enabled mapping" vs "no mapping") and must not be used as the candidate source or count. |

Conclusion: with the pinned contract the UI can make the page-scoped flow honest and clear, but cannot truthfully say "there are K more unattached policies elsewhere" or offer "select all".

---

## 4. Options and best practices

### 4.1 Bulk selection

- **A. Page-scoped selection with explicit scope text [UI-ONLY].** GitHub/Gmail pattern without the "select all matching" step: the header states the scope ("2 of 100 policies on this page are unattached"), the selection cap ("You can delete up to 20 per run"), and that other pages may hold more ("Other pages may contain more unattached policies; use Next page."). No numbers about other pages are shown because none are known. Consequence: operators with many attached policies still page manually (up to 1000 pages per `use-cursor-history.ts:3`).
- **B. Increase page size to 200 [UI-ONLY, not recommended for Phase 1].** Contract allows `limit` 200 and the 200-item budget is already tested (`ManagedPolicies.budget.test.tsx:50`). Halves paging, but changes P1 (must-not-change), the response-budget headroom (#70: about 10 KiB per item at 200), and shares `policyKeys.managedList` with `IdentityPolicies.tsx:22`. Only with an explicit product owner decision.
- **C. Client-side "scan next pages for candidates" [REJECTED].** Walks pages in the background; violates `use-cursor-history.ts` contract, product owner rule and the readiness decision. Not offered.
- **D. Server-filtered candidate view + count; "Select all N matching" [BACKEND-REQUIRED].** Gmail pattern: after "select 20 on this page", a banner "All 20 on this page are selected. 137 unattached policies match in total." The "all matching" action only re-runs filtered batches of 20 with progress; the count comes from the server, never from the client.

### 4.2 Destructive confirmation (both pages, UI-only)

- Keep the existing per-item recheck and reviewed token (P8) — this is the idempotency/safety basis; do not batch tokens.
- Confirmation states exactly: count, scope ("from this page"), the list of names (already shown), "not rolled back" (already shown). Confirm label keeps the count ("Delete N policies"). Do not add type-to-confirm in Phase 1 (not in the current UX; would be a behavior change needing product owner sign-off) — report as an option.
- Progress: runs are sequential and up to 20 items; show "Deleting k of N…" via a polite live region while pending. UI-only. Must keep the existing "Applying..." button label from `DestructiveDialog` (shared component unchanged).
- Partial failure: keep the existing summary and per-item list; keep failed and indeterminate items selected for a deliberate retry (P10, I8). Add a hint that indeterminate items must be verified before retry (refresh shows whether they still exist).
- Idempotency: policies — a retry re-reads the detail; a 404 on `getAdminPolicy` currently counts as **failed** (not success). Identities — 404 counts as success. This asymmetry is existing behavior; **reported, not changed** (see Section 7 extras).
- Cap feedback: when a toggle is refused at 20, say so (currently silent, P5/I5). UI-only, but it is a visible behavior change and must be listed in the PR.

### 4.3 Backend proposal (only for option D) [BACKEND-REQUIRED]

Precise proposal, **to be decided by the backend owners; names are proposals, not existing endpoints**:

1. `listAdminPolicies` gains an optional query parameter `attachment_state`, enum `["unattached"]` (extensible later). Semantics: return only policies with `deletable = true`, `credential_attachment_count = 0`, `role_attachment_count = 0`, evaluated in the same snapshot as the page. Same `AdminPolicyPage` schema (**no new response fields**), same `after_id`/`limit` semantics, documented stable ordering (e.g. ascending `id`) and documented cursor behavior when rows are deleted between pages. Unknown or invalid values return 400.
2. A new additive operation for the count, e.g. `GET /admin/ui/policies/cleanup-summary` (`getAdminPolicyCleanupSummary`) returning `{ unattached_deletable_count: integer >= 0, evaluated_at: date-time }`, `additionalProperties: false`. A **new operation** rather than a new field on `AdminPolicyPage` or `AdminOverviewSummary`, because adding fields to those strict schemas breaks deployed UIs (Section 2; same reasoning as `docs/decisions/readiness.md:8-12`).
3. Identities (only if the product owner wants D on that page too): `listIdentityProjectionPage` optional `mapping_state=unmapped` (virtual with `virtual_bucket_count = 0`), and a count in a new operation. Same rules.
4. No server bulk-delete endpoint is proposed. Per-item reviewed delete stays the safety mechanism; a server batch endpoint would need its own reviewed-token design and is out of scope.
5. Gating: because the contract does not say how unknown query params are treated, the UI must **never** send the new parameter until the re-pinned contract declares it and the deployed backend has been probed. The UI keeps applying the client predicate (P2) to every returned item as defense in depth, so an unfiltered response can never put an attached policy into the selection.

Consequences if the backend is not changed: Phase 1 is the end state; no cross-page count, no "select all", operators page manually; the UI says so honestly.

---

## 5. Recommended plan

### Phase 1 — UI-only (ships on the pinned contract)

Scope, per page (policies first, then identities):
1. Page summary line (live region `role="status"` with `aria-live="polite"`; do not reuse the result status element): policies "On this page: X unattached of Y policies (A attached to identities, R attached to roles, B built in)"; identities "On this page: X cleanup candidates of Y identities". Counts are computed from the loaded page only and labelled "on this page". Note: A and R overlap (a policy can have both); wording must be "attached to identities: A, attached to roles: R" without summing — verify with the product owner.
2. Visible batch limit sourced from `batchOperationLimit` (import, never a literal): "Up to 20 per run."
3. Limit message when the page has more candidates than the cap ("20 of 34 unattached policies on this page selected; delete these, then select the next batch") and when a toggle is refused at the cap.
4. Button label stays "Select unattached" / "Select listed candidates" (P3/I3 unchanged). Optionally, after a completed run, offer "Select next batch" which calls the same function after refetch — only if candidates remain on the refetched page.
5. Hint when `next_after_id` is non-null: "Other pages may contain more unattached policies." Never a number.
6. Progress text during a run ("Deleting k of N") — requires an `onProgress` callback in `runBoundedBatch`; that is a shared-helper change (both pages), additive and optional. If the product owner prefers a smaller blast radius, drop item 6.
7. Do **not** change: page size, cursor behavior, candidate predicates, recheck/token flow, dialog titles/labels, result text, selection clearing on navigation, `batchOperationLimit` value.

### Phase 2 — backend-first (only if the product owner wants cross-page counts / select-all)

Dependency order:
1. After owner approval, file the backend issue (text below) in `cloudinfraz/s3proxy-rs`; the UI task issue is blocked by it (like #42/#70). Not filed yet.
2. Backend implements, publishes OpenAPI, deploys to dev; contract probed against the real endpoint.
3. UI PR re-pins `contracts/backend-contract.json` + `contracts/admin-openapi.json` via the documented process, `npm run generate:api`, then adds the filtered view/count behind the new operation.
4. UI deploy after backend deploy; smoke on deployed target.

Issue text, ready to file (**NOT filed**; no issue exists yet):

> **[P2] Server-side unattached filter and count for managed policies (backend-first)**
>
> **Problem.** The UI cleanup flow can only find unattached managed policies on the currently loaded page. `listAdminPolicies` (GET `/admin/ui/policies`) accepts only `after_id` and `limit` and returns no count. In observed data, a 100-item page held 2 unattached policies (55 attached to an identity, 43 to a role), so operators must page through every page to find cleanup candidates.
>
> **Evidence.** Pinned `contracts/admin-openapi.json` (revision in `contracts/backend-contract.json`): `listAdminPolicies` parameters `after_id`, `limit` (1..200); `AdminPolicyPage` has `items`, `next_after_id`, `default_page_size`, `max_page_size`, `additionalProperties: false`. `AdminOverviewSummary.policy_count` counts all policies. UI: `src/features/policies/use-policy-cleanup.ts` filters the current page only.
>
> **Contract constraint.** Backend-first. Do not add fields to `AdminPolicyPage` or `AdminOverviewSummary` (strict schemas; deployed UIs validate responses and would reject new fields). The UI will not walk pages, slice client-side, or send unknown parameters before the re-pin.
>
> **Proposed scope.** (1) Optional `attachment_state=unattached` on `listAdminPolicies` with the same response schema, documented stable ordering and cursor semantics under concurrent deletion, 400 on invalid values. (2) A new read operation returning `unattached_deletable_count` and `evaluated_at` from one snapshot. (3) Definition of "unattached": `deletable` and both attachment counts zero, identical to the summary fields.
>
> **Acceptance criteria.** Bound SQL with an index-supported plan; tests for filter correctness, ordering, cursor stability after deletes, invalid values, and count consistency with the filter; OpenAPI published and the deployed endpoint probed before the UI pin changes; existing callers without the parameter unchanged.
>
> **Out of scope.** Bulk-delete endpoint; changes to reviewed single delete; identity filters (separate issue if wanted).
>
> **Related.** #42, #70 (backend-first pattern).

Front/back consistency checklist:
- [ ] Backend revision and OpenAPI sha recorded in `contracts/backend-contract.json`; generated `src/api/schema.d.ts` and validators regenerated in the same PR.
- [ ] Backend deployed and probed (real authenticated request returns the declared schema) **before** the UI pin PR merges.
- [ ] UI never sends `attachment_state` unless the pinned contract declares it; the client predicate stays applied to every row.
- [ ] Fallback: if the new count operation fails or returns 404 (older backend), the UI shows the Phase 1 page-scoped view and hides cross-page numbers and "select all"; no error banner blocks cleanup.
- [ ] Filtered view uses its own query key (not `policyKeys.managedList`), so `IdentityPolicies.tsx:22` is unaffected.
- [ ] Count shown with `evaluated_at` and labelled as approximate at that time; selection count always comes from the actual selected ids.

---

## 6. Test plan (per `.github/instructions/change-safety.instructions.md`)

Fixtures (synthetic only): policy pages of 100 items reproducing the product owner's shape (2 unattached / 55 identity-attached / 43 role-attached); a page with 34 unattached; 3 pages via `after_id` where page 1 has 0 candidates and page 3 has 25; built-in and `FullAccess` rows; identity pages with mixed `direct`/`virtual`, 0 and >0 mappings, and an off-page readiness candidate.

Step 1 — characterization tests on the OLD code (must pass before any change; page-level render with real interactions, `ManagedPolicies.test.tsx` / `IdentitiesPage.test.tsx` style):
- P2/P3: attached and built-in rows have no checkbox; no Select column and no "Select unattached" with 0 candidates.
- P4/P5: 34 candidates → "Select unattached" selects exactly the first 20 in page order; 21st toggle is ignored; toggle clears result/failures.
- P6: Delete button disabled at 0.
- P7: dialog description and the impact list lines.
- P8: recheck reports attached → item reported "deletion failed", no delete request sent for it; ids sent to `deleteReviewedAdminPolicy` equal ids selected; unselected rows untouched.
- P10: mixed outcome (success, 409, timeout) → exact status text, failure list, retained selection, `invalidateControl` called once.
- P11/P12: previous page clears selection; refresh keeps it; a selected row removed by refetch drops from N.
- I2–I5, I7–I10 equivalents, including 404-as-success and off-page readiness candidate.
- Mocked Playwright: add a policy bulk-cleanup spec mirroring `e2e/mocked/identity-lifecycle.spec.ts:37` and asserting request method/ids.

Step 2 — new behavior tests (Phase 1): summary counts on each fixture; text sourced from `batchOperationLimit` (test imports the constant); limit message on >20 and on refused toggle; "other pages may contain more" shown only when `next_after_id` non-null and never with a number; "select next batch" after refetch selects only remaining candidates; progress text sequence; no request for pages the user did not open (pattern `IdentitiesPage.lifecycle.test.tsx:454`). All Step 1 tests unchanged and green.

Step 3 — Phase 2 tests: filter param sent only with the new contract; client predicate still filters an (unexpectedly) unfiltered response; count fallback on 404/error; filtered-view query key isolation from `IdentityPolicies`; cursor reset on filter change.

A11y: `npm run test:e2e:a11y` — add the policy cleanup dialog and summary to `e2e/accessibility/accessibility.spec.ts` if not scanned; summary is a polite live region; limit messages programmatically associated (`aria-describedby`) with the selection controls; no new axe exclusions.

Cross-browser: mocked suite in `chromium` and `mobile-chromium` (mobile renders `DataTable` as `dl`, `control.tsx:85`); `npm run test:e2e:cross-browser:container` unchanged scope (add to smoke only if the product owner wants it in the core contract).

Gate: `make check` (coverage thresholds unchanged).

Optional real-backend verification (disposable only): `UI_E2E_DISPOSABLE=1 npm run test:e2e:live` against a local disposable backend (`docs/testing.md`, Live suite), creating run-owned policies/identities and cleaning them up like `e2e/live/control-live.spec.ts:61`. The dev AKS live Job (`docs/deployment.md`, "Dev AKS live authorization Job") only with explicit per-invocation product owner approval; never on shared data.

---

## 7. Risks, rollback, slicing, tier, done criteria, not verified

Risks:
- Destructive action — top risk tier per change-safety rule 5.
- Misleading counts: any wording implying page counts are global. Mitigation: always "on this page".
- Shared helper change (`runBoundedBatch` progress callback) affects both pages.
- Phase 2 version skew: new response fields on strict schemas break deployed UIs; unknown query param may be ignored by older backends (unverified).
- Ordering/cursor backfill after delete is not guaranteed by the contract; "select next batch" must re-derive from the refetched page, never from cached assumptions.

Rollback: each Phase 1 PR is UI-only and revertible; redeploy the previous image digest (`docs/deployment.md`). Phase 2: revert the UI pin PR first, backend change is additive and can stay.

Delivery (see [SDD workflow](../.github/instructions/sdd-workflow.instructions.md); stories are defined by user value, and PR grouping follows the story, not size):
Issues follow the workflow: created only after the owner approves the plan and tasks (existing draft issues are kept and rewritten then); each story issue is the parent of one self-contained issue per task; a story PR closes its task issues (`Closes #n`). Specs stay local and are never committed.

1. Characterization tests (policies + identities, unit + mocked e2e) are early commits inside each story PR, written against the old code before any production change.
2. Policies Phase 1 UI story.
3. Identities Phase 1 UI story.
4. (Optional) `runBoundedBatch` progress callback + progress text on both pages.
5. Phase 2 UI after backend deploy (blocked-by task issue on the backend change).

Done criteria (Phase 1): Step 1 tests green on old and new code unchanged; Step 2 tests green; `make check` green; a11y and mocked suites green; post-deploy smoke of both pages on disposable data; PR states what was not verified.

Not verified by this plan:
- Backend source behavior (ordering, cursor semantics after deletes, handling of unknown query params, whether `deleteCredential` really returns 404 for missing keys).
- Whether summary attachment counts can be stale relative to detail (the UI assumes so and rechecks).
- Rendering on real browsers; no app run, no tests executed.
- That "Built in" in `e2e/mocked/policies.spec.ts` asserts the Protection column.

Extras found (reported, not fixed; outside this scope):
1. Policy cleanup counts a `getAdminPolicy` 404 (already deleted) as **failed**, while identity cleanup counts a 404 as success (`use-policy-cleanup.ts:35` vs `use-identity-cleanup.ts:47`).
2. `ManagedPolicies.tsx` and `IdentityPolicies.tsx:22` share `policyKeys.managedList` with different `queryFn` (only the former validates the page).
3. Policy cleanup does not run through `useReviewedMutation` (no supersede/unmount guard), unlike identity cleanup (`use-identity-cleanup.ts:44`); no test covers unmount during a policy batch.
4. Silent refusal of the 21st selection on both pages (addressed in Phase 1 item 3 if approved).
