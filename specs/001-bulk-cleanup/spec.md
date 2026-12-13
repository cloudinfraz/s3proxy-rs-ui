# Feature Specification: Bulk cleanup of unattached policies and obsolete identities

**Feature Branch**: `zhangchl007/docs-tier1-planning-specs` (spec directory `specs/001-bulk-cleanup`)
**Created**: 2026-12-13
**Status**: Draft: awaiting owner approval (gate G1)
**Input**: Owner design: "select in batches of 20 or select all; if fewer than 20, select the maximum", for Policies > Managed policies and S3 identities. Source plan: [`docs/bulk-cleanup-design-and-plan.md`](../../docs/bulk-cleanup-design-and-plan.md). Owner additions: design to industry best practice, mark what the pinned contract cannot support as BACKEND-REQUIRED and phase it; decompose by user value, not delivery.

**Legend**: **[UI-ONLY]** can ship against the pinned contract (`contracts/admin-openapi.json`, backend `fb15a240…`). **[BACKEND-REQUIRED]** cannot ship until a backend change is deployed, probed, and the contract re-pinned. Phase 1 = all UI-ONLY stories. Phase 2 = BACKEND-REQUIRED stories.

**Evidence base**: backend behavior below is from the backend source at the pin ([research.md](research.md) R1-R8), not from a running backend.

## Target design in one paragraph

Operators clean up in bounded, explicitly confirmed batches. The page always says what it knows and labels its scope: how many cleanup candidates are on the loaded page, why the others are not candidates, the per-run limit, and whether other pages exist. Each item is rechecked against the server immediately before deletion and is deleted only if it is still exactly what the operator reviewed. Runs show determinate progress and end with a per-item result that separates "failed" from "outcome unknown, verify first". When the backend can filter and count candidates (Phase 2), the page adds the cross-page total with its evaluation time and a "select all N matching" path that still deletes in confirmed batches of the per-run limit, never automatically continuing.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clean up unattached managed policies on the current page, with honest scope (Priority: P1) [UI-ONLY]

An operator opens Policies > Managed policies, sees how many policies on this page can be cleaned up and why the rest cannot, selects up to the per-run limit (or all candidates if fewer), reviews, deletes, and repeats on the same page until no candidates remain, then pages on.

**Why this priority**: It is the owner's core request and the most common cleanup. With the observed data shape (2 candidates among 100 rows) operators cannot tell whether the page is complete or what the limit is.

**Independent Test**: Render the Managed policies page with synthetic pages (2/55/43 shape; 34 candidates; 0 candidates; multi-page) and drive it with real interactions; assert visible text, selection, the exact delete requests, and results. No identity page involvement.

**Acceptance Scenarios**:

1. **Given** a loaded page of 100 policies with 2 unattached, 55 attached to identities, 43 attached to roles, **When** the page renders, **Then** a summary reads that 2 of 100 policies on this page can be deleted, states how many are attached (without adding identity and role counts together) and how many are built in, and states the per-run limit of 20.
2. **Given** a page with 34 candidates, **When** the operator activates "Select unattached", **Then** exactly the first 20 candidates in page order are selected and a message says 20 of 34 candidates on this page are selected and the rest can be selected after this run.
3. **Given** 20 selected, **When** the operator tries to select a 21st, **Then** it stays unselected and a message announces that the per-run limit is reached.
4. **Given** 20 selected and confirmed, **When** the run finishes and the page refetches with 14 candidates remaining, **Then** the operator can select the next batch from the refetched page only, and only those 14 can be selected.
5. **Given** the page has a next page, **When** the summary renders, **Then** it says other pages may contain more candidates and shows no number about other pages; **Given** no next page, **Then** that hint is absent.
6. **Given** a page with 0 candidates, **When** it renders, **Then** the summary says no policies on this page can be deleted, and no Select column or "Select unattached" control appears (unchanged).
7. **Given** a selected policy that gained an attachment after the page loaded, **When** the run reaches it, **Then** no delete request is sent for it and it is reported as changed since review; other items proceed.
8. **Given** a confirmed run, **When** requests are inspected, **Then** delete requests go only to the selected and confirmed ids, each preceded by a detail read, and each carries the token from that read.

---

### User Story 2 - Clean up obsolete virtual identities on the current page, with honest scope (Priority: P1) [UI-ONLY]

An operator opens S3 identities (All view), sees how many identities on this page are cleanup candidates (virtual with no mappings, plus a readiness-selected identity), selects up to the limit, reviews the consequences, deletes, and repeats.

**Why this priority**: Same need as US1 on the second cleanup surface; it shares the limit and must stay consistent.

**Independent Test**: Render the S3 identities page with mixed direct/virtual rows, 0 and >0 mappings, >20 candidates, and an off-page readiness identity; drive with real interactions; assert summary, selection, requests, and results. No policy page involvement.

**Acceptance Scenarios**:

1. **Given** the All view with 100 identities of which 7 are candidates, **When** the page renders, **Then** a summary reads that 7 of 100 identities on this page are cleanup candidates and states the per-run limit.
2. **Given** the Direct view, **When** the page renders, **Then** no cleanup summary, panel, or Select column appears (unchanged).
3. **Given** 25 candidates, **When** "Select listed candidates" is activated, **Then** the first 20 are selected with a message that 20 of 25 are selected; a 21st toggle is refused with an announced message.
4. **Given** a readiness-selected identity that is not on the current page, **When** the summary renders, **Then** it is counted as a candidate and the existing "Readiness candidate" line remains.
5. **Given** a next page exists, **Then** the summary says other pages may contain more candidates, without a number.
6. **Given** a selected identity whose key no longer exists, **When** the run deletes it, **Then** it counts as deleted (unchanged).

---

### User Story 3 - Delete an identity only with the dependencies the operator reviewed (Priority: P1) [UI-ONLY, residual risk closed by US7]

The confirmation lists each identity's mappings and policy attachments. The operator expects deletion to remove exactly those, not mappings created after the review.

**Why this priority**: The backend deletes an identity with no precondition and cascades all of its mappings, attachments, bucket policies, and sessions ([research.md](research.md) R6). Today a mapping added after the page loaded is silently deleted. This is a data-loss path in a destructive flow (change-safety rule 5).

**Independent Test**: On the S3 identities page, select a candidate, change the synthetic backend so the identity's detail shows a new mapping, confirm; assert no delete request for it and a "changed since review" result; unchanged items are deleted.

**Acceptance Scenarios**:

1. **Given** a selected identity whose current detail shows the same mapping and policy-attachment counts as the confirmation, **When** the run reaches it, **Then** it is deleted.
2. **Given** a selected identity whose current detail shows different counts or is no longer virtual, **When** the run reaches it, **Then** no delete request is sent and it is reported as changed since review and stays selected.
3. **Given** the identity's detail is not found, **When** the run reaches it, **Then** it counts as already deleted and no delete request is sent.
4. **Given** the identity is the resource identity of a role, **When** the delete is refused by the server, **Then** it is reported as failed (not as needing verification).

---

### User Story 4 - See progress during a run and know what to do after a partial failure (Priority: P2) [UI-ONLY, touches a shared helper]

During a run of up to 20 sequential deletions the operator sees "Deleting k of N". Afterwards the result separates deleted, failed (with a reason category), and outcome-unknown items, and tells the operator to refresh and verify unknown items before retrying.

**Why this priority**: Improves confidence and recovery, but the existing result summary is already correct; it changes a helper shared by both pages.

**Independent Test**: On either page, run a batch with a deferred synthetic backend; assert progress text advances 1..N in a polite status region, then a mixed result (success, 409, timeout) with reason categories and the verify-before-retry guidance.

**Acceptance Scenarios**:

1. **Given** a confirmed run of 5, **When** item 3 is in flight, **Then** a status region reads that 3 of 5 are being deleted, and the dialog confirm button keeps its existing pending label.
2. **Given** a run ends with 1 deleted, 1 failed (409), 1 timeout, **Then** the existing summary text is unchanged, the failure list keeps its existing wording, and a guidance line says items needing verification should be checked by refreshing before retrying.
3. **Given** a run is in progress, **When** progress updates, **Then** focus does not move.

---

### User Story 5 - Know the total number of unattached policies and select all that match (Priority: P3) [BACKEND-REQUIRED]

The operator sees "137 unattached policies in total (as of 10:42)" and can switch to a view that lists only candidates, select the first 20 matching, and continue with "select the next 20 of 117 matching", confirming each batch.

**Why this priority**: Best-practice target for large cleanups; impossible on the pinned contract (no filter, no count). Depends on a backend change and a contract re-pin.

**Independent Test**: With a re-pinned contract that declares the filter and the count operation, render the page with synthetic filtered pages and counts; assert the count, its time, the filtered view, batch confirmation per 20, fallback when the count fails, and that no parameter is sent before the contract declares it.

**Acceptance Scenarios**:

1. **Given** the count operation returns 137 with an evaluation time, **When** the page renders, **Then** it shows 137 total candidates labelled with that time, and selection counts still come from the selected ids.
2. **Given** the operator chooses "select all 137 matching", **Then** the first 20 of the filtered view are selected and the confirmation states 20 of 137, and after the run the next batch requires a new explicit confirmation (no automatic continuation).
3. **Given** the filtered page unexpectedly contains an attached policy, **Then** it is not selectable (client predicate still applied).
4. **Given** the count operation fails or is not found, **Then** the Phase 1 page-scoped view is shown with no cross-page numbers and no blocking error.

---

### User Story 6 - Know the total number of obsolete identities and select all that match (Priority: P4) [BACKEND-REQUIRED]

Same as US5 for virtual identities with no mappings.

**Why this priority**: Lower volume than policies in the observed data; depends on a separate backend change.

**Independent Test**: As US5, on the S3 identities page with a re-pinned contract.

**Acceptance Scenarios**:

1. **Given** the identity count operation returns N with a time, **Then** the All view shows N total candidates labelled with the time, and the readiness candidate is shown separately (different predicate).
2. **Given** "select all N matching", **Then** batches of at most 20 are confirmed one at a time.

---

### User Story 7 - Server-enforced review for identity deletion (Priority: P3) [BACKEND-REQUIRED]

The server refuses an identity deletion if the identity changed since the operator reviewed it, closing the remaining window that US3 can only narrow.

**Why this priority**: US3 reduces the window to the time between recheck and delete; only the server can make it atomic, as it already does for policies (R5).

**Independent Test**: With a re-pinned contract declaring the precondition, assert the UI sends the reviewed precondition and reports a refusal as changed since review.

**Acceptance Scenarios**:

1. **Given** an identity gained a mapping after review, **When** the delete is sent with the reviewed precondition, **Then** the server refuses it and the UI reports changed since review, keeping it selected.

---

### Edge Cases

- Page with 0 candidates; page where every row is a candidate (100 > limit); exactly 20 candidates; 21 candidates.
- Candidate removed from the page by a refresh while selected (drops out of the count silently, unchanged MNC-P12) and candidate added by refresh (not auto-selected).
- Policy deleted concurrently by another operator (detail read 404) — see Clarification Q4/D-E1.
- Policy reviewed-delete conflicts: token mismatch and lock contention both return 409 (R5); both reported as failed, item stays selected.
- Built-in `FullAccess` is never a candidate and the server refuses it (400) even if sent.
- Identity referenced by a role: server returns 500 (R6); reported failed.
- Transport error, timeout, or invalid response during a delete: outcome unknown ("needs verification"), item stays selected.
- Page change, view change, or readiness deep-link change during selection: selection cleared and dialog closed without sending (unchanged).
- Leaving the page during a policy run (no unmount guard today, extra E3) and during an identity run (guarded today).
- List request fails: existing error banner; no summary is shown for a page that did not load.
- Loading: no summary until the page has loaded.
- Mobile layout: table rendered as definition lists; summary and messages still present.
- Rows created after the cursor passed them are not shown on later pages (random UUID order, R2); the UI never claims completeness.
- Phase 2: older backend rejects the new parameter with 400 (R3); count operation missing (404) or failing.

## Requirements *(mandatory)*

### Must-not-change behavior (existing behavior is a requirement)

Full inventory with sources and current coverage: design doc section 1 (`P1`-`P15`, `I1`-`I10`). Referenced here as **MNC-P1..P15** and **MNC-I1..I10**. Summary:

| ID | Behavior that must stay | Changed by this spec? |
|---|---|---|
| MNC-P1 / I1 | Page size 100, server cursor only, page validation | No |
| MNC-P2 / I2 | Candidate predicates (policies: deletable and both counts zero; identities: virtual and no mappings, or the readiness identity) | No |
| MNC-P3 / I3 / I10 | Select controls appear only with candidates; identities only in All view | No |
| MNC-P4 / I4 | "Select unattached" / "Select listed candidates" replace the selection with the first 20 in page order | No (adds a message, FR-013) |
| MNC-P5 / I5 | Toggle limited to 20; toggle clears result and failures | **Yes, additive**: refusal is announced (FR-014) |
| MNC-P6 | "Delete selected (N)" always visible; disabled at 0 or pending | No |
| MNC-P7 / I6 | Dialog titles, descriptions, confirm labels, impact lists | No |
| MNC-P8 | Per-policy recheck and reviewed token | No |
| MNC-P9 | Sequential, no retries, failed vs indeterminate classification | No |
| MNC-P10 / I8 | Result text "X deleted, Y failed, Z need verification.", failure list, retained selection, invalidation | No (US4 adds a separate guidance line) |
| MNC-P11 / I9 | Navigation clears selection | No |
| MNC-P12 | Refresh keeps selection; vanished ids drop out | No |
| MNC-P13 | Attachments and Protection columns | No |
| MNC-P14 | Single reviewed delete via detail dialog | No |
| MNC-I7 | `deleteCredential` per key, 404 counted as deleted, run through the reviewed-mutation lifecycle | **Yes, additive**: a detail recheck precedes each delete (FR-040) |
| Shared | `DestructiveDialog`, `DataTable`, `useCursorHistory`, `batchOperationLimit` value 20, `policyKeys.managedList` | Not changed; `runBoundedBatch` gains an optional, additive progress callback only if Q3 is approved (FR-030) |

### Functional Requirements

**Safety invariants (all stories)**

- **FR-001** [UI-ONLY]: The system MUST keep every MNC behavior above unless a requirement here explicitly changes it, and each change MUST be listed in the delivery description.
- **FR-002** [UI-ONLY]: The system MUST send delete requests only for items the operator selected and confirmed, and MUST NOT send any request that changes rows that were not selected.
- **FR-003** [UI-ONLY]: The system MUST process at most the per-run limit (the shared `batchOperationLimit`, currently 20) per confirmation, sequentially, without automatic retries and without automatically continuing to another batch.
- **FR-004** [UI-ONLY]: The system MUST NOT fetch pages the operator did not open, and MUST NOT compute or display any number that describes pages the operator has not loaded, unless it comes from a server count (FR-061).
- **FR-005** [UI-ONLY]: The system MUST NOT send any request parameter or call any operation that the pinned contract does not declare.

**Page-scope summary and limits (US1, US2)**

- **FR-010** [UI-ONLY]: The Managed policies page MUST show, once the page has loaded, a summary of the loaded page: number of candidates and total rows on the page, number attached (computed per row as attached to an identity or a role), with identity-attached and role-attached counts shown without being summed, and number built in. Every number MUST be labelled as applying to this page.
- **FR-011** [UI-ONLY]: The S3 identities page MUST show, in the All view only and once loaded, the number of cleanup candidates and the number of identities on the page, labelled as this page; a readiness candidate not on the page MUST be counted and remain shown on its own line.
- **FR-012** [UI-ONLY]: Both pages MUST state the per-run limit, using the shared limit value (never a separate literal).
- **FR-013** [UI-ONLY]: When the select action selects fewer candidates than exist on the page because of the limit, the page MUST state how many of how many are selected and that the rest can be selected after this run.
- **FR-014** [UI-ONLY]: When a manual selection is refused because the limit is reached, the page MUST announce that the limit is reached.
- **FR-015** [UI-ONLY]: When the loaded page has a next page, the summary MUST say that other pages may contain more candidates, without any number; when it has none, the hint MUST be absent.
- **FR-016** [UI-ONLY]: After a run, the select action MUST select only from the refetched page; a "select next batch" affordance MAY be shown only when candidates remain on the refetched page.
- **FR-017** [UI-ONLY, owner decision Q4-E1]: On the Managed policies page, a not-found result for an item's detail read or delete SHOULD be reported as already deleted rather than failed, matching identities.
- **FR-018** [UI-ONLY, owner decision Q4-E3]: A policy cleanup run SHOULD NOT update the page after the page is left, and a superseded run SHOULD NOT overwrite newer state, matching identity cleanup.

**Confirmation (US1, US2, US3)**

- **FR-020** [UI-ONLY]: The confirmation MUST keep its title, description, confirm label with the count, and per-item impact list (MNC-P7, I6), and MUST state that the items were selected from this page.
- **FR-021** [UI-ONLY]: Phase 1 MUST NOT add typed confirmation. (Typed confirmation is proposed only for Phase 2 all-matching runs, FR-066.)

**Identity recheck (US3)**

- **FR-040** [UI-ONLY]: Before deleting each identity, the system MUST read the identity's current detail by its stable credential id (`getIdentityProjection`, declared in the pinned contract) and send the delete only if the detail still has the same access key, is still virtual, and its mapping and policy-attachment counts equal the counts shown in the confirmation; otherwise it MUST report the item as changed since review, send no delete for it, and keep it selected.
- **FR-041** [UI-ONLY]: A not-found result from the identity detail read or the delete MUST count as deleted (extends MNC-I7 to the recheck).
- **FR-042** [UI-ONLY]: The readiness-selected identity MUST be rechecked by the same rule (counts equal to those reviewed), not by "no mappings".

**Progress and results (US4)**

- **FR-030** [UI-ONLY, shared helper, owner decision Q3]: During a run the page MUST show "Deleting k of N" in a polite status region, updating per item, without moving focus.
- **FR-031** [UI-ONLY]: The existing result summary and failure list MUST stay unchanged; when any item needs verification, a separate guidance line MUST say to refresh and verify before retrying.
- **FR-032** [UI-ONLY, owner decision Q4-E5]: Failure list items SHOULD carry a reason category (changed since review, conflict, refused, other) derived from the HTTP status and recheck outcome, without exposing server messages verbatim.

**Accessibility and performance (all UI stories)**

- **FR-050** [UI-ONLY]: Summary, limit messages, and progress MUST be exposed as status messages (polite) that do not move focus and are separate from the existing result status; limit messages MUST be programmatically associated with the select controls.
- **FR-051** [UI-ONLY]: Every new control MUST be keyboard operable with a visible label; after the confirmation closes focus MUST return to the control that opened it (existing dialog behavior, to be verified by test).
- **FR-052** [UI-ONLY]: The cleanup summary and the policy cleanup confirmation MUST be included in the accessibility scan with no new rule exclusions.
- **FR-053** [UI-ONLY]: Summary and selection updates MUST be computed from the already loaded page without additional requests; a run MUST make at most two requests per item (read, then delete).

**Phase 2 (US5, US6, US7)**

- **FR-060** [BACKEND-REQUIRED]: The policies page MUST offer a candidates-only view backed by a server-side filter on the policy list, with the same page schema, documented id order, documented cursor behavior under deletes, and 400 for invalid values (proposal in [contracts/backend-proposal.md](contracts/backend-proposal.md)).
- **FR-061** [BACKEND-REQUIRED]: The page MUST show the cross-page candidate total from a new count operation, labelled with its evaluation time; if that operation fails or is absent, the page MUST fall back to the Phase 1 view without a blocking error.
- **FR-062** [BACKEND-REQUIRED]: The client predicate MUST still be applied to every row of a filtered page.
- **FR-063** [BACKEND-REQUIRED]: "Select all N matching" MUST select the first batch of the filtered view and require a separate confirmation for each following batch, showing remaining count.
- **FR-064** [BACKEND-REQUIRED]: Identity deletion MUST carry a reviewed precondition that the server enforces atomically; a precondition failure MUST be reported as changed since review.
- **FR-065** [BACKEND-REQUIRED]: The candidates-only view MUST use its own cache key and start from the first page when entered or left.
- **FR-066** [BACKEND-REQUIRED, owner decision Q6]: An all-matching run whose batches include cascading deletions MAY require typed confirmation.
- **FR-067** [BACKEND-REQUIRED]: The identities page MUST offer FR-060/061/063 equivalents for "virtual with no mappings" when the backend declares them; the readiness predicate MUST NOT be used as the candidate source or count.

### Key Entities

- **Cleanup candidate**: a row on the loaded page meeting the page's predicate (policy or identity). Identified by policy id or identity access key.
- **Selection**: ids chosen by the operator on the loaded page; at most the per-run limit.
- **Reviewed impact**: what the confirmation showed for each item (policy: zero attachments and the token from the recheck; identity: mapping and attachment counts).
- **Run**: one confirmed, sequential pass over the selection, producing per-item outcomes: deleted, failed (with category), changed since review, needs verification.
- **Page-scope summary**: counts derived only from the loaded page.
- **Server candidate count** (Phase 2): a total with an evaluation time, from a server operation.

See [data-model.md](data-model.md).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of MNC behaviors have page-level tests that pass on the code before any change and, unchanged, after every change.
- **SC-002**: In every test fixture, no displayed number describes rows outside the loaded page unless it is labelled as a server total with a time (0 violations).
- **SC-003**: On a page with 34 candidates, an operator removes all 34 in 2 confirmed runs without leaving the page.
- **SC-004**: Across all destructive-flow tests, 0 delete requests target an item that was not selected and confirmed, and 0 runs continue to another batch without a new confirmation.
- **SC-005**: In tests where an identity gains a mapping after review, 0 such identities are deleted (Phase 1, change visible before the recheck) and 0 are deleted in any window (Phase 2).
- **SC-006**: Accessibility scans of both pages with the summary, a limit message, and the confirmation open report 0 violations with no new exclusions.
- **SC-007** (Phase 2): With 137 candidates spread across pages, the operator sees the total on the first page load and removes all of them with 7 confirmations and no manual paging.

## Assumptions

- The per-run limit stays 20 and page size stays 100 (owner decision required to change either).
- "Unattached" and "obsolete" predicates stay as today (MNC-P2, I2).
- Observed backend behavior at the pin (R1-R8) holds for the deployed backend; this was not probed.
- No server bulk-delete endpoint is wanted; per-item deletes remain the safety mechanism.
- No project constitution file exists (`.specify/memory/constitution.md` absent); the owner rule documents act as the constitution (see [plan.md](plan.md)).

## Out of scope

- Server-side bulk delete; changing page size; type-to-confirm in Phase 1; any change to `DestructiveDialog`, `DataTable`, or `useCursorHistory`; any change to the pinned contract in Phase 1; walking pages in the background.

## Clarifications

### Session 2026-12-13 (recorded by the planner; owner answers pending)

Decisions taken by default (reversible by the owner):

- Q: Should identity cleanup recheck each item before deleting? → A (default, recommended): yes, compare counts with the reviewed ones (FR-040), because the backend has no precondition and cascades (R6). Reason it is a default and not a question: it is a safety fix inside the destructive flow; it is still listed as a visible behavior change.
- Q: How should a not-found during delete be treated? → A: identities unchanged (deleted). Policies: open (Q4-E1).
- Q: Do unknown query parameters risk silently unfiltered pages? → A: not at the pin; the backend returns 400 (R3). Phase 2 still gates on the re-pinned contract.

Open questions for the owner (each changes what is built):

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Pursue Phase 2 backend-first? | A: policies only (US5, US7 for identities' safety); B: policies and identities (US5, US6, US7); C: no, Phase 1 is the end state | **A** then reassess: policies are the observed pain (2 of 100); US7 closes a data-loss window; identity totals (US6) have lower demand |
| Q2 | Wording for attached counts that overlap | A: for the observed page, "On this page: 2 of 100 policies can be deleted. Not deletable: 98 attached (55 to identities, 43 to roles; a policy can be attached to both), 0 built in" (attached computed per row as identity-or-role, so it is exact even when the two overlap); B: list identity and role counts only, with a note that they overlap; C: show only "attached" | **A**: every number is exact for the page and nothing is summed incorrectly |
| Q3 | Add run progress (changes the shared `runBoundedBatch`, both pages)? | A: yes, optional callback, both pages; B: no | **A**: additive and optional; existing callers unchanged; tests on both pages |
| Q4 | Which of the extras to handle | E1 policy detail/delete 404 → already deleted (FR-017); E2 shared `policyKeys.managedList` with `IdentityPolicies.tsx:22`; E3 policy run without unmount/supersede guard (FR-018); E4 silent refusal at the limit (FR-014); E5 failure reason categories (FR-032, new) | **Adopt E4, E1, E3 now** (E4 is the owner's ask; E1 and E3 align the two pages to idempotent and lifecycle-safe behavior). **E2: report only** in Phase 1 (no query change); fix as part of FR-065 in Phase 2. **E5 later** (text change, low urgency) |
| Q5 | Ratify a Spec Kit constitution? | A: create `.specify/memory/constitution.md` from the owner rule documents; B: keep owner documents as the reference | **B** for this feature; a constitution is a governance change for its own review |
| Q6 | Typed confirmation | A: never; B: only for Phase 2 all-matching runs that include cascading deletions; C: for every bulk run | **B**: matches Cloudscape and Azure severity practice without adding friction to the common low-severity case |

Best-practice items, adopt now vs later:

| Best practice (source in [research.md](research.md) §3) | Now (Phase 1) | Later (Phase 2) | Why |
|---|---|---|---|
| Explicit selection scope and count | Yes (FR-010..015) | Extend with server total | Only page data is known now |
| Select all matching with a server total | No | Yes (FR-060..063) | Needs filter and count |
| Per-run limit visible; refusal announced | Yes | Yes | UI-only, owner ask |
| Simple confirmation naming items and consequences | Keep existing | Keep | Already present (MNC-P7, I6) |
| Typed confirmation for high-severity deletes | No | Q6 option B | Avoid habituation on low-severity deletes |
| No auto-continue between batches | Yes (FR-003) | Yes (FR-063) | One consent per batch |
| Determinate progress | Q3 (FR-030) | Yes | Shared helper change |
| Partial-failure results with retry guidance | Yes (FR-031) | Yes | Small, additive |
| Per-item reason categories | Later (FR-032) | Yes | Changes result text |
| Optimistic concurrency per item | Policies: existing; identities: client recheck (FR-040) | Server precondition (FR-064) | Only the server can make it atomic |
| Idempotent not-found handling | Identities: existing; policies: Q4-E1 | Yes | Consistency across pages |
| Undo disclosure ("not rolled back") | Keep existing | Keep | No undo exists |
| Status messages, focus return, keyboard | Yes (FR-050..052) | Yes | WCAG 2.2 AA |
| Documented order, cursor, unknown-parameter behavior | Rely on observed (R1-R3) | Document in backend contract | Contract silent today |
| Additive contract evolution, deprecation headers | n/a | Yes (proposal) | AIP-180, RFC 9745/8594 |
