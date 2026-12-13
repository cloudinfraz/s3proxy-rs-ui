# Specification Analysis Report: Bulk cleanup

**Artifacts analyzed**: [spec.md](spec.md), [plan.md](plan.md), [tasks.md](tasks.md), with [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/).
**Rule set**: no `.specify/memory/constitution.md` exists; the owner rule documents are the constitution (plan, Constitution Check).
**Mode**: read-only analysis of the artifacts as committed; findings are not auto-fixed. Coverage counts were computed with a script over FR/SC identifiers and task lines (ranges such as `FR-012-FR-018` expanded).

## Findings

| ID | Category | Severity | Location(s) | Summary | Recommendation |
|----|----------|----------|-------------|---------|----------------|
| C1 | Constitution | MEDIUM | plan.md Constitution Check; spec Q5 | No constitution file; gates are derived from owner documents. Spec Kit analysis normally treats the constitution as authoritative. | Owner answers Q5. Until then the owner documents are authoritative. |
| A1 | Ambiguity | MEDIUM | spec FR-010; data-model PageScopeSummary; contracts/ui-behavior.md summary template | A built-in policy can also be attached, so "Not deletable: K attached, B built in" can count `FullAccess` twice. | Define the non-deletable breakdown as a partition (built in first, then attached among deletable) or label the two as overlapping; settle with Q2. |
| A2 | Inconsistency | MEDIUM | spec US3 (P1) vs Clarifications default | US3 is P1 and a recorded default, but it is a visible behavior change (extra read, new failure text) not yet approved by the owner. | Owner confirms at G1; if declined, US3 moves to "report only" and US7 becomes the only fix. |
| U1 | Underspecification | MEDIUM | spec FR-018, Edge Cases | Behavior when leaving the Managed policies page mid-run is specified only if Q4-E3 is approved. | Keep characterization of the current behavior in Foundational (add an explicit assertion to T009 or T010) so the decision is visible either way. |
| U2 | Underspecification | LOW | spec Edge Cases (409 changed vs locked) | Both 409 causes are "failed"; the spec does not say whether they should be distinguishable. | Accept as same (current) unless Q4-E5 adds reason categories. |
| U3 | Underspecification | LOW | spec Edge Cases; FR-032 | 500 for a role-owned identity is covered by a scenario (US3-4) but not an FR. | Fold into FR-041 wording or accept via the scenario. |
| S1 | Change safety | MEDIUM | tasks T012, T025, T027 | T012 characterizes behavior that Q4-E1 changes; CS3 says old tests stay unchanged. | Acceptable only as an explicitly listed intentional change (T027 already requires it). Reviewers check it in the delivery description. |
| S2 | Change safety | MEDIUM | spec FR-040; contracts/ui-behavior.md | Identity runs gain one read per item (≤ 2N requests). Visible in network traces and timing. | List as a behavior change in the delivery description; T043 asserts the sequence. |
| D1 | Duplication | LOW | spec FR-004 and FR-053 | Both constrain extra requests (pages vs per-run). | Keep both; they cover different scopes. |
| T1 | Terminology | LOW | spec, tasks, contracts | "candidate", "unattached", "obsolete" are used per page; consistent with existing UI labels. | None. |
| I1 | Inconsistency | LOW | docs/bulk-cleanup-design-and-plan.md §1.1 vs source | Design doc cites `control.tsx:83` (DataTable) and `:85` (mobile); actual `:87` and `:90` at `3be1517`. | Correct in T071 when the design doc status is updated. |
| P1 | Spec purity | LOW | spec FR-040, FR-060-FR-067 | Operation names appear in the spec. | Justified by the repository rule to name exact contract operations; keep. |

No CRITICAL or HIGH findings.

## Coverage summary

| Requirement | Has task? | Task IDs | Notes |
|---|---|---|---|
| FR-001 | Yes | T005-T016, T019, T031, T040, T047 | Characterization and checkpoints |
| FR-002 | Yes | T008, T015, T016 | Exact request assertions |
| FR-003 | Yes | T009, T060 | Sequential, no auto-continue |
| FR-004 | Yes | T023, T034 | No unopened-page requests |
| FR-005 | Yes | T057 | Phase 2 gate |
| FR-010 | Yes | T020, T026, T028 | |
| FR-011 | Yes | T032, T037 | |
| FR-012-FR-014 | Yes | T021, T033, T026, T036 | |
| FR-015, FR-016 | Yes | T022, T023, T034 | |
| FR-017, FR-018 | Conditional | T025, T027 | Only if Q4-E1/E3 |
| FR-020 | Yes | T024, T035 | |
| FR-021 | Yes | T024 | |
| FR-030, FR-031 | Conditional | T048-T053 | Only if Q3 |
| FR-032 | Conditional | T054 | Only if Q4-E5 |
| FR-040-FR-042 | Yes | T041-T045 | |
| FR-050 | Yes | T021, T033 | |
| FR-051 | Yes | T024, T035 | |
| FR-052 | Yes | T030, T039 | |
| FR-053 | Yes | T023, T043 | |
| FR-060-FR-063, FR-065 | Yes (blocked) | T055-T063 | BACKEND-REQUIRED, BI-1/BI-2 |
| FR-064 | Yes (blocked) | T064-T066 | BI-4 |
| FR-066 | Conditional (blocked) | T061 | Q6 |
| FR-067 | Yes (blocked) | T067-T069 | BI-3 |
| SC-001 | Yes | T005-T019, T031, T040, T047 | |
| SC-002 | Yes | T020, T022 | |
| SC-003 | Yes | T023 | |
| SC-004 | Yes | T008, T015, T060 | |
| SC-005 | Yes | T041, T065 | |
| SC-006 | Yes | T030 | |
| SC-007 | Yes (blocked) | T060 | |

**Unmapped tasks**: none. Setup (T001-T004) and Polish (T070-T072) support all stories.

## Constitution and change-safety alignment

| Rule | Status | Where |
|---|---|---|
| Copilot: no invented endpoints; verify in backend source and OpenAPI | Aligned | Phase 1 uses declared operations only; backend facts cite source lines at the pin; Phase 2 is proposal-only and blocked |
| Copilot: cross-repo change approved, backend first, probed, UI gated | Aligned | Appendix B drafts (not filed); T055/T064/T067 re-pin after probe; FR-061 fallback |
| CS1 inventory | Aligned | MNC table and design doc §1 |
| CS2 blast radius | Aligned | plan Blast radius |
| CS3 safety net first | Aligned, with S1 exception documented | Foundational phase |
| CS4 user-level tests, realistic fixtures | Aligned | T002-T004, page-level suites |
| CS5 destructive top tier | Aligned | T008, T009, T015, T016, T041, T060 |
| CS6 review impact, e2e of old features | Aligned | T017, T018, T070 |
| CS7 smoke after deploy, disposable data | Aligned | T072 |
| CS8 honest evidence | Aligned | plan Not verified; research §1 |
| CS9 regression handling | Not applicable | No regression report in scope |
| CONTRIBUTING contract update process | Aligned | T055, T064, T067 |
| testing.md: thresholds, axe exclusions, test-first bug fixes | Aligned | T070; E1/E3 are test-first |
| SDD workflow (`.github/instructions/sdd-workflow.instructions.md`): no delivery-driven decomposition | Aligned | No delivery slicing in spec, plan, or task structure; delivery mapping only in tasks.md "Issue mapping and delivery" |

## Metrics

- Functional requirements: 34; success criteria: 7; tasks: 72.
- Coverage (requirements with ≥ 1 task): 41 of 41 (100%); 8 conditional on owner decisions; 6 blocked on backend issues.
- Ambiguity count: 1 (A1). Duplication count: 1 (D1, accepted). CRITICAL: 0. HIGH: 0.

## Next actions

- No CRITICAL or HIGH issues. Owner gate G1 can proceed.
- After G1 answers: resolve A1 with Q2, A2 with the US3 decision, U1 by adding a current-behavior assertion; re-run this analysis for gate G3.
