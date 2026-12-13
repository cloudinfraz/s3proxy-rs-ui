# Tasks: Bulk cleanup of unattached policies and obsolete identities

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)
**Prerequisites**: owner gates G1 (spec), G2 (plan and tasks), G3 (analysis clean). No task starts before G3.

**Tests are required** (change-safety rules CS3-CS5 and `docs/testing.md`): every story writes its tests first and sees them fail for the right reason before implementation; characterization tests run on the unchanged code first and stay unchanged.

**Format**: `- [ ] T### [P?] [US?] [UI-ONLY|BACKEND-REQUIRED] Description (files) → FR/SC`
- `[P]`: parallelizable (different files, no dependency on an incomplete task).
- `[US#]`: user story from spec.md. Setup, Foundational, and Polish tasks have no story label.
- No task here is implemented by this planning change.

---

## Phase 1: Setup (shared fixtures)

- [ ] T001 [UI-ONLY] Run the baseline gate on the unchanged code (`make check`; at minimum `npm test`, `npm run build`, `npm run test:e2e`, `npm run test:e2e:a11y`) and record the results as the "before" evidence; no file changes (Makefile, package.json scripts)
- [ ] T002 [P] [UI-ONLY] Create synthetic policy page builders: 100 rows with 2 unattached / 55 identity-attached / 43 role-attached; a page with 34 candidates; a page with 0 candidates; a page where policies are attached to both identities and roles; a 3-page `after_id` chain (page 1 has 0 candidates, page 3 has 25); built-in `FullAccess` rows (src/features/policies/policy-cleanup-fixtures.ts)
- [ ] T003 [P] [UI-ONLY] Create synthetic identity page builders: mixed `direct`/`virtual`, 0 and >0 mappings, 25 candidates, an off-page readiness identity with mappings, a next-page cursor (src/features/identities/identity-cleanup-fixtures.ts)
- [ ] T004 [P] [UI-ONLY] Add synthetic policy cleanup routes and data to the mocked browser fixtures (e2e/mocked/control-fixtures.ts)

---

## Phase 2: Foundational — characterization tests on the OLD code (blocks every story)

**Purpose**: prove current behavior (MNC list) at page level before any change. All tests here must pass on the unchanged code and must not be edited by later tasks, except T012, which characterizes behavior that Q4-E1 intends to change (see T027).

Policies (src/features/policies/ManagedPolicies.cleanup.test.tsx, new file; one task per behavior group, same file so sequential):

- [ ] T005 [UI-ONLY] MNC-P2/P3: attached and built-in rows have no checkbox; with 0 candidates there is no Select column and no "Select unattached" button (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001
- [ ] T006 [UI-ONLY] MNC-P4/P5: with 34 candidates "Select unattached" selects exactly the first 20 in page order; a 21st toggle leaves it unselected; a toggle clears a previous result and failure list (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001
- [ ] T007 [UI-ONLY] MNC-P6/P7: "Delete selected (0)" disabled; disabled while pending; dialog title, description, confirm label, and each impact line text (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001
- [ ] T008 [UI-ONLY] MNC-P8 (destructive): delete requests go only to selected ids, each after a detail read, each with that read's token; a selected policy whose detail shows an attachment gets no delete request and is reported "deletion failed"; unselected rows receive no request (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, FR-002, SC-001, SC-004
- [ ] T009 [UI-ONLY] MNC-P9/P10 (destructive): mixed outcome (success, 409, timeout) with the real indeterminate classification (no mock of `isIndeterminateMutationError`) gives the exact summary text, failure list, retained selection of failed + indeterminate, and one control invalidation (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, FR-003, SC-001
- [ ] T010 [UI-ONLY] MNC-P11/P12: previous page clears selection; refresh keeps selection; a selected row removed by refetch drops out of N; create returns to page 1 (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001
- [ ] T011 [UI-ONLY] MNC-P13: Attachments column "`a` identities / `r` roles" and Protection column "Operator managed" / "Built in" (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001
- [ ] T012 [UI-ONLY] Current not-found handling: a 404 on the detail read is counted as failed (characterizes extra E1; replaced only if Q4-E1 is approved, T027) (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001

Identities (src/features/identities/IdentitiesPage.cleanup.test.tsx, new file):

- [ ] T013 [UI-ONLY] MNC-I2/I3/I10: predicate; off-page readiness identity is a candidate and shows the "Readiness candidate" line; panel and Select column absent in Direct view and without candidates; delete disabled at 0 (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-001, SC-001
- [ ] T014 [UI-ONLY] MNC-I4/I5: with 25 candidates "Select listed candidates" selects the first 20; a 21st toggle leaves it unselected; toggle clears result (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-001, SC-001
- [ ] T015 [UI-ONLY] MNC-I6/I7 (destructive): impact lines; `deleteCredential` is called exactly once per selected key and for no other key; a 404 counts as deleted (assert the delete calls, not the absence of other reads, so US3 can add a read without editing this test) (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-001, FR-002, SC-001, SC-004
- [ ] T016 [UI-ONLY] MNC-I8/I9 (destructive): mixed outcome text and failure list; retained selection; page change and view change clear selection and close the dialog without sending (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-001, FR-002, SC-001

Browser level:

- [ ] T017 [P] [UI-ONLY] Mocked policy bulk-cleanup spec: select unattached, confirm, assert request methods and ids, result text; chromium and mobile-chromium (e2e/mocked/policy-cleanup.spec.ts, new)
- [ ] T018 [P] [UI-ONLY] Add a mocked identity cleanup test asserting exact delete ids and 404-as-deleted, without editing existing tests (e2e/mocked/identity-lifecycle.spec.ts)
- [ ] T019 [UI-ONLY] Checkpoint: T005-T018 pass on the unchanged production code; `git diff` shows only test and fixture files (src/features/policies/ManagedPolicies.cleanup.test.tsx, src/features/identities/IdentitiesPage.cleanup.test.tsx, e2e/mocked/policy-cleanup.spec.ts, e2e/mocked/identity-lifecycle.spec.ts) → FR-001, SC-001

---

## Phase 3: User Story 1 — Policies page-scoped cleanup with honest scope (P1) [UI-ONLY] 🎯 MVP

**Goal**: FR-010, FR-012-FR-018, FR-020, FR-050-FR-053 on Managed policies.
**Independent test**: ManagedPolicies.cleanup.test.tsx US1 block + e2e/mocked/policy-cleanup.spec.ts.

Tests first (src/features/policies/ManagedPolicies.cleanup.test.tsx, new `describe('US1')`; must fail before T026-T029):

- [ ] T020 [US1] [UI-ONLY] Summary on the 2/55/43 and overlap fixtures: exact counts, attached computed per row, identity and role counts not summed, built-in count, "on this page" wording; absent while loading and on list error (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-010, SC-002
- [ ] T021 [US1] [UI-ONLY] Limit text derived from the imported `batchOperationLimit`; "20 of 34 selected" after select; refused 21st toggle announced; messages referenced by `aria-describedby` (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-012, FR-013, FR-014, FR-050
- [ ] T022 [US1] [UI-ONLY] Other-pages hint only when `next_after_id` is non-null and contains no number (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-015, SC-002
- [ ] T023 [US1] [UI-ONLY] Next batch: after a run the refetched page has 14 candidates; select picks only those; no request for unopened pages; 34 candidates removed in 2 runs (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-016, FR-004, FR-053, SC-003
- [ ] T024 [US1] [UI-ONLY] Confirmation states the items are from this page; title, label, and impact lines unchanged; focus returns to "Delete selected" after cancel and after completion; no typed confirmation is required (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-020, FR-021, FR-051
- [ ] T025 [US1] [UI-ONLY] (Only if Q4-E1 and Q4-E3 approved) 404 on detail or delete counts as deleted with no further request; leaving the page during a run shows no stale result on return; a superseded run does not overwrite newer state (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-017, FR-018

Implementation:

- [ ] T026 [US1] [UI-ONLY] Hook: report limit refusal and partial-select counts; expose page-scope summary inputs; keep predicates and request flow (src/features/policies/use-policy-cleanup.ts)
- [ ] T027 [US1] [UI-ONLY] (Only if Q4-E1/E3 approved) Hook: not-found as already deleted; run through `useReviewedMutation`; replace T012 by T025 and list the intentional change in the delivery description (src/features/policies/use-policy-cleanup.ts, src/features/policies/ManagedPolicies.cleanup.test.tsx)
- [ ] T028 [US1] [UI-ONLY] Page: summary status region, limit text, partial and refused messages, other-pages hint, optional "select next batch" (src/features/policies/ManagedPolicies.tsx, src/features/policies/policies.css)
- [ ] T029 [P] [US1] [UI-ONLY] Browser: summary and limit message assertions in both projects (e2e/mocked/policy-cleanup.spec.ts)
- [ ] T030 [P] [US1] [UI-ONLY] Accessibility: scan the policies page with the summary, a limit message, and the cleanup confirmation open; no new exclusions (e2e/accessibility/accessibility.spec.ts) → FR-052, SC-006
- [ ] T031 [US1] [UI-ONLY] Checkpoint: T005-T019 unchanged and green (T012 excepted as stated); US1 tests green (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-001, SC-001

---

## Phase 4: User Story 2 — Identities page-scoped cleanup with honest scope (P1) [UI-ONLY]

**Goal**: FR-011-FR-016, FR-020, FR-050-FR-053 on S3 identities. Independent of US1 (separate files); may run in parallel with US1.
**Independent test**: IdentitiesPage.cleanup.test.tsx US2 block + identity mocked spec.

Tests first (src/features/identities/IdentitiesPage.cleanup.test.tsx, `describe('US2')`):

- [ ] T032 [US2] [UI-ONLY] Summary in All view with exact counts including an off-page readiness candidate; absent in Direct view, while loading, and on error (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-011
- [ ] T033 [US2] [UI-ONLY] Limit text from `batchOperationLimit`; "20 of 25 selected"; refused toggle announced; `aria-describedby` (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-012, FR-013, FR-014, FR-050
- [ ] T034 [US2] [UI-ONLY] Other-pages hint rule; next batch from the refetched page only; no request for unopened pages (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-015, FR-016, FR-004
- [ ] T035 [US2] [UI-ONLY] Confirmation states "from this page"; existing texts unchanged; focus return (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-020, FR-051

Implementation:

- [ ] T036 [US2] [UI-ONLY] Hook: limit refusal and partial-select reporting (src/features/identities/use-identity-cleanup.ts)
- [ ] T037 [US2] [UI-ONLY] Panel and page: summary, limit text, messages, hint (src/features/identities/IdentityCleanup.tsx, src/features/identities/IdentitiesPage.tsx, src/features/identities/identities.css)
- [ ] T038 [P] [US2] [UI-ONLY] Browser assertions for summary and limit message (e2e/mocked/identity-lifecycle.spec.ts)
- [ ] T039 [P] [US2] [UI-ONLY] Accessibility scan of the identities page with the cleanup summary (e2e/accessibility/accessibility.spec.ts) → FR-052
- [ ] T040 [US2] [UI-ONLY] Checkpoint: foundational tests unchanged and green; US2 tests green (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-001, SC-001

---

## Phase 5: User Story 3 — Identity deletion only with the reviewed dependencies (P1) [UI-ONLY; residual risk → US7]

**Goal**: FR-040, FR-041, FR-042, FR-053. Touches the same hook as US2: run after T036 or coordinate edits.
**Independent test**: IdentitiesPage.cleanup.test.tsx US3 block.

Tests first (src/features/identities/IdentitiesPage.cleanup.test.tsx, `describe('US3')`):

- [ ] T041 [US3] [UI-ONLY] Counts unchanged → delete sent; counts changed, access mode changed, or access key differs → no delete, "changed since review, not deleted", item stays selected; summary counts it as failed (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-040
- [ ] T042 [US3] [UI-ONLY] Detail 404 → counted deleted with no delete request; readiness identity with mappings is deleted only if counts equal the reviewed ones; a 500 on delete (role resource identity) → failed, not needs-verification (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-041, FR-042
- [ ] T043 [US3] [UI-ONLY] Request sequence per item is detail read then delete (≤ 2 per item); unmount and supersede guards still hold (existing lifecycle tests stay green) (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-053

Implementation:

- [ ] T044 [US3] [UI-ONLY] Capture reviewed counts when the confirmation opens; recheck with `getIdentityProjection` by `credential_id` before each `deleteCredential` (src/features/identities/use-identity-cleanup.ts)
- [ ] T045 [US3] [UI-ONLY] Failure text for changed-since-review in the existing failure list (src/features/identities/use-identity-cleanup.ts, src/features/identities/IdentityCleanup.tsx)
- [ ] T046 [P] [US3] [UI-ONLY] Browser: changed-since-review scenario asserts no DELETE for the changed key (e2e/mocked/identity-lifecycle.spec.ts)
- [ ] T047 [US3] [UI-ONLY] Checkpoint: T013-T016, T018, and `IdentitiesPage.lifecycle.test.tsx` unchanged and green (src/features/identities/IdentitiesPage.cleanup.test.tsx, src/features/identities/IdentitiesPage.lifecycle.test.tsx, e2e/mocked/identity-lifecycle.spec.ts) → FR-001, SC-001

---

## Phase 6: User Story 4 — Progress and partial-failure guidance (P2) [UI-ONLY, shared helper; only if Q3 approved]

**Goal**: FR-030, FR-031 (FR-032 only if Q4-E5 approved).
**Independent test**: batch.test.ts + both cleanup page suites, US4 blocks.

Tests first:

- [ ] T048 [P] [US4] [UI-ONLY] `runBoundedBatch` calls an optional progress callback with (k, N) before each item; without a callback behavior and results are identical; the limit error is unchanged (src/features/operations/batch.test.ts) → FR-030
- [ ] T049 [P] [US4] [UI-ONLY] Policies page: "Deleting k of N" sequence in a polite status region; focus unchanged; confirm button keeps the dialog's pending label; verify guidance only when an item needs verification (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-030, FR-031
- [ ] T050 [P] [US4] [UI-ONLY] Identities page: same assertions (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-030, FR-031

Implementation:

- [ ] T051 [US4] [UI-ONLY] Optional progress callback (src/features/operations/batch.ts)
- [ ] T052 [P] [US4] [UI-ONLY] Policies progress and guidance (src/features/policies/use-policy-cleanup.ts, src/features/policies/ManagedPolicies.tsx)
- [ ] T053 [P] [US4] [UI-ONLY] Identities progress and guidance (src/features/identities/use-identity-cleanup.ts, src/features/identities/IdentityCleanup.tsx)
- [ ] T054 [US4] [UI-ONLY] (Only if Q4-E5 approved) Tests then implementation of failure reason categories on both pages (both cleanup test files, both hooks) (src/features/policies/ManagedPolicies.cleanup.test.tsx, src/features/identities/IdentitiesPage.cleanup.test.tsx, src/features/policies/use-policy-cleanup.ts, src/features/identities/use-identity-cleanup.ts) → FR-032

---

## Phase 7: User Story 5 — Cross-page policy count and select all matching (P3) [BACKEND-REQUIRED]

**Blocked by**: drafted backend issues BI-1 and BI-2 (Appendix B) delivered, deployed, and probed. **Goal**: FR-060-FR-063, FR-065, FR-066.

- [ ] T055 [US5] [BACKEND-REQUIRED] Re-pin the contract from the reviewed backend revision: update `contracts/admin-openapi.json`, record revision and sha256 in `contracts/backend-contract.json`, run `npm run generate:api` twice, commit `src/api/schema.d.ts` and `src/api/generated/` (contracts/, src/api/)
- [ ] T056 [US5] [BACKEND-REQUIRED] Proxy rule test and rule for any new `/admin/ui/` path (src/api/ui-proxy-contract.test.ts, vite.config.ts, nginx.conf)
- [ ] T057 [P] [US5] [BACKEND-REQUIRED] Tests: the filter parameter is sent only in the candidates view; the view uses its own query key (IdentityPolicies attach list unaffected); cursor resets on entering and leaving; 400 from an older backend falls back to the Phase 1 view; no undeclared parameter is ever sent (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-005, FR-060, FR-065
- [ ] T058 [P] [US5] [BACKEND-REQUIRED] Tests: an attached row in a filtered page is not selectable (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-062
- [ ] T059 [P] [US5] [BACKEND-REQUIRED] Tests: total with evaluation time; fallback without error banner on count failure or 404 (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-061
- [ ] T060 [US5] [BACKEND-REQUIRED] Tests: "select all N matching" selects the first batch; each next batch needs a new confirmation that shows the remaining count; no automatic continuation; 137 candidates in 7 confirmations (src/features/policies/ManagedPolicies.cleanup.test.tsx) → FR-003, FR-063, SC-004, SC-007
- [ ] T061 [US5] [BACKEND-REQUIRED] (Only if Q6 option B) Tests then implementation of typed confirmation for all-matching runs with cascading deletions (src/features/policies/ManagedPolicies.cleanup.test.tsx, src/features/policies/ManagedPolicies.tsx) → FR-066
- [ ] T062 [US5] [BACKEND-REQUIRED] Implementation: candidates view query and count query (src/features/policies/use-policy-candidates.ts, new), page wiring (src/features/policies/ManagedPolicies.tsx)
- [ ] T063 [US5] [BACKEND-REQUIRED] Browser scenarios for the filtered view, count fallback, and batch-by-batch confirmation (e2e/mocked/policy-cleanup.spec.ts)

---

## Phase 8: User Story 7 — Server-enforced review for identity deletion (P3) [BACKEND-REQUIRED]

**Blocked by**: BI-4. Depends on US3. **Goal**: FR-064.

- [ ] T064 [US7] [BACKEND-REQUIRED] Re-pin the contract for the reviewed identity delete (contracts/, src/api/)
- [ ] T065 [US7] [BACKEND-REQUIRED] Tests: the reviewed precondition from the recheck is sent; a precondition refusal is reported as changed since review and stays selected (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-064, SC-005
- [ ] T066 [US7] [BACKEND-REQUIRED] Implementation (src/features/identities/use-identity-cleanup.ts)

---

## Phase 9: User Story 6 — Cross-page identity count and select all matching (P4) [BACKEND-REQUIRED]

**Blocked by**: BI-3. **Goal**: FR-067 (with FR-061-FR-063, FR-065 equivalents).

- [ ] T067 [US6] [BACKEND-REQUIRED] Re-pin the contract (contracts/, src/api/)
- [ ] T068 [US6] [BACKEND-REQUIRED] Tests: filtered identity view, count with time, readiness shown separately and never used as the count, batch-by-batch confirmation, fallback (src/features/identities/IdentitiesPage.cleanup.test.tsx) → FR-067
- [ ] T069 [US6] [BACKEND-REQUIRED] Implementation (src/features/identities/use-identity-candidates.ts, new; src/features/identities/IdentitiesPage.tsx)

---

## Phase 10: Polish and cross-cutting

- [ ] T070 [UI-ONLY] Full gate: `make check`, coverage thresholds unchanged, no axe exclusions, `npm run test:e2e:cross-browser:container` scope unchanged (vite.config.ts unchanged thresholds)
- [ ] T071 [UI-ONLY] Update the design doc status to point to this spec and record owner decisions (docs/bulk-cleanup-design-and-plan.md)
- [ ] T072 [UI-ONLY] After deploy: smoke both pages on disposable data only (`UI_E2E_DISPOSABLE=1 npm run test:e2e:live` against a local disposable backend); the dev AKS live Job only with explicit per-run owner approval (docs/testing.md)

---

## Dependencies and execution order

```text
G1 → G2 → G3 → Setup (T001-T004) → Foundational (T005-T019)
Foundational → US1 (T020-T031)  ─┐
Foundational → US2 (T032-T040)  ─┼→ Polish (T070-T072)
US2 hook (T036) → US3 (T041-T047)┘
US1 + US2 → US4 (T048-T054, only if Q3)
BI-1 + BI-2 → US5 (T055-T063)
US3 + BI-4 → US7 (T064-T066)
BI-3 (+ US5 patterns) → US6 (T067-T069)
```

- Within each story: tests → see them fail → implementation → checkpoint.
- US1 and US2 are independent (different files). US3 shares `use-identity-cleanup.ts` with US2.
- `[P]` examples: T002, T003, T004 together; T017 with T018; in US4, T048, T049, T050 together, then T052 with T053.

## Implementation strategy

MVP = Foundational + US1. Then US2 and US3 (both P1). US4 after Q3. Phase 2 stories only after their backend issues are delivered.

## Traceability (story → FR → task → test)

| Story | Requirements | Tests (first) | Implementation |
|---|---|---|---|
| Foundational | FR-001, FR-002, SC-001 | T005-T018 | — |
| US1 | FR-004, FR-010, FR-012-FR-018, FR-020, FR-050-FR-053; SC-002, SC-003, SC-004, SC-006 | T020-T025, T029, T030 | T026-T028 |
| US2 | FR-004, FR-011-FR-016, FR-020, FR-050-FR-053 | T032-T035, T038, T039 | T036, T037 |
| US3 | FR-040-FR-042, FR-053; SC-005 | T041-T043, T046 | T044, T045 |
| US4 | FR-030-FR-032 | T048-T050, T054 | T051-T054 |
| US5 | FR-005, FR-060-FR-063, FR-065, FR-066; SC-007 | T057-T061, T063 | T055, T056, T062 |
| US7 | FR-064; SC-005 | T065 | T064, T066 |
| US6 | FR-067 | T068 | T067, T069 |
| All | FR-003, FR-021 | T009, T023, T024, T060 | (constraints; no code beyond the above) |

## Issue mapping and delivery

Standard SDD flow, applied after the owner gates:

1. **Owner review gates** before any implementation: G1 approve spec (and answer Q1-Q6) → G2 approve plan and tasks → G3 analysis re-run clean.
2. **Epic issue** for the feature (Appendix A, draft).
3. **One story issue per user story** (US1-US7, Appendix A). Each story issue carries its tasks as a checklist; sub-issues only for separately owned work.
4. **Backend-required work** = separate drafted issues for `cloudinfraz/s3proxy-rs` (Appendix B: BI-1 to BI-4), **draft text only, not filed**. US5 is blocked by BI-1 and BI-2, US7 by BI-4, US6 by BI-3.
5. **Trace IDs** in every issue and change: story → FR → task → test (table above).
6. **Delivery default**: one change request per story; closely related stories may share one (US2 and US3 touch the same hook and are candidates to share). A change closes its story issue and reports evidence per acceptance scenario, plus what was not verified. Characterization tests on the old code (Foundational tasks relevant to that story) are the **first commits inside the story's change**, not a separate change. Security or contract changes, dependency or CI changes, and unrelated small fixes stay separate. Final delivery slicing is decided by the owner after G2.

---

## Appendix A — Drafted epic and story issues (NOT filed)

### Epic: Bulk cleanup of unattached policies and obsolete identities

> **Goal.** Operators clean up managed policies and virtual identities in bounded, confirmed batches with honest scope, safe per-item rechecks, and (after backend support) cross-page totals and select-all-matching.
> **Spec.** `specs/001-bulk-cleanup/spec.md` (stories US1-US7, FR-001-FR-067, SC-001-SC-007).
> **Stories.** US1 Policies page-scoped cleanup (P1, UI-only) · US2 Identities page-scoped cleanup (P1, UI-only) · US3 Identity recheck before delete (P1, UI-only) · US4 Progress and partial-failure guidance (P2, UI-only, owner decision Q3) · US5 Policy totals and select all matching (P3, backend-required) · US7 Server-enforced identity review (P3, backend-required) · US6 Identity totals and select all matching (P4, backend-required).
> **Gates.** G1 spec approved, G2 plan and tasks approved, G3 analysis clean.
> **Not verified.** Deployed backend behavior; query plans; real browsers.

### Story issues (template applied to each)

> **US1 — Clean up unattached managed policies on the current page, with honest scope** (P1, UI-only). Parent: epic. Requirements: FR-004, FR-010, FR-012-FR-018, FR-020, FR-050-FR-053. Acceptance: spec US1 scenarios 1-8. Tasks: T005-T012, T017, T019 (characterization, first commits), T020-T031. Evidence required: each acceptance scenario's test name and result; MNC tests unchanged; what was not verified.

> **US2 — Clean up obsolete virtual identities on the current page, with honest scope** (P1, UI-only). Requirements: FR-004, FR-011-FR-016, FR-020, FR-050-FR-053. Acceptance: spec US2 scenarios 1-6. Tasks: T013-T016, T018, T019, T032-T040.

> **US3 — Delete an identity only with the dependencies the operator reviewed** (P1, UI-only; residual risk tracked by US7). Requirements: FR-040-FR-042, FR-053. Acceptance: spec US3 scenarios 1-4. Tasks: T041-T047. Visible behavior change: one extra detail read per identity before delete.

> **US4 — See progress during a run and know what to do after a partial failure** (P2, UI-only; shared `runBoundedBatch`; owner decision Q3). Requirements: FR-030-FR-032. Tasks: T048-T054.

> **US5 — Know the total number of unattached policies and select all that match** (P3, backend-required). Blocked by BI-1, BI-2. Requirements: FR-005, FR-060-FR-063, FR-065, FR-066. Tasks: T055-T063.

> **US7 — Server-enforced review for identity deletion** (P3, backend-required). Blocked by BI-4; depends on US3. Requirements: FR-064. Tasks: T064-T066.

> **US6 — Know the total number of obsolete identities and select all that match** (P4, backend-required). Blocked by BI-3. Requirements: FR-067. Tasks: T067-T069.

## Appendix B — Drafted backend issues for `cloudinfraz/s3proxy-rs` (BACKEND-REQUIRED, NOT filed)

Details and source references: [contracts/backend-proposal.md](contracts/backend-proposal.md), [research.md](research.md).

> **BI-1 [BACKEND-REQUIRED] Optional `attachment_state=unattached` filter on `listAdminPolicies`.**
> Problem: the UI can find unattached policies only on the loaded page (observed: 2 of 100). Evidence at `fb15a240`: list query `src/db/repository/policy_ui.rs:13-39` has no filter; `ListAdminPolicies` accepts only `after_id`, `limit` with `deny_unknown_fields` (`src/db/models/policy_ui.rs:12-17`).
> Scope: optional parameter, same `AdminPolicyPage` schema (no new fields), definition identical to the summary fields (`deletable` and both attachment counts zero), 400 on invalid values. Document existing ascending-id order, strict `id > after_id` cursor and backfill after deletes, and 400 on unknown parameters.
> Acceptance: tests for filter correctness, order, cursor after deletes, invalid values; `EXPLAIN` evidence of a bounded plan using `idx_policy_attachments_policy_id` and `idx_role_policy_attachments_policy_role`; OpenAPI published; callers without the parameter unchanged.
> Out of scope: bulk delete; changes to the reviewed single delete.

> **BI-2 [BACKEND-REQUIRED] New operation for the unattached policy count.**
> Scope: e.g. `GET /admin/ui/policies/cleanup-summary` → `{ unattached_deletable_count, evaluated_at }`, `additionalProperties: false`, computed in one statement like the readiness summary (`src/api/routes/admin_readiness.rs:626-634`). Not a new field on `AdminPolicyPage` or `AdminOverviewSummary` (deployed UIs reject unknown fields).
> Acceptance: count equals the number of rows BI-1 returns across all pages in the same snapshot (test); OpenAPI published; deployed endpoint probed before the UI re-pin.

> **BI-3 [BACKEND-REQUIRED] Identity `mapping_state=unmapped` filter and count.**
> Scope: optional filter on `listIdentityProjectionPage` (virtual with no virtual buckets) and a count operation analogous to BI-2. Note: no index on `credential_mappings.access_mode`; plan evidence required.

> **BI-4 [BACKEND-REQUIRED] Reviewed (conditional) identity delete; 409 for role-owned identities; declare 404.**
> Problem: `DELETE /admin/credentials/{access_key}` deletes without a precondition and cascades virtual buckets, policy attachments, bucket policies, and STS sessions (`src/db/repository.rs:1524-1577`; FKs `migrations/0001_schema.sql:100-102,201-203`, `0004…:70-74`, `0005…:113-115`), so mappings created after an operator's review can be deleted. A role-owned identity fails with a generic 500 (`ON DELETE RESTRICT`, `0005…:47-50`; `src/core/credentials.rs:503-506`).
> Scope: either a reviewed delete operation with an impact token mirroring `policy_impact_token` (`src/db/repository/policy_ui.rs:876-894`) and 409 on mismatch, or `If-Match` with an entity tag and 412; additive only (no new fields on `IdentityProjection`). Return 409 for the role restriction. Declare 404 on `deleteCredential`.
> Acceptance: tests for match, mismatch, concurrent mapping creation, role restriction; OpenAPI published and probed.

Delivery slicing (how many changes, which order) is deferred to the owner after gate G2.
