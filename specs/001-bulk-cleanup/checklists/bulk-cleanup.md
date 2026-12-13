# Requirements Quality Checklist: Bulk cleanup (destructive flow, scope honesty, accessibility, contract)

**Purpose**: Unit tests for the requirements text of [spec.md](../spec.md), for the owner and PR reviewers at gate G1/G2. They check whether the requirements are complete, clear, consistent, and measurable, not whether code works.
**Created**: 2026-12-13
**Depth**: Formal review gate (destructive actions are the top risk tier).
**Ownership**: reviewer-owned; items are intentionally unchecked. `[x]` means the reviewer judged the requirement quality satisfied, not that work is done.

## Requirement Completeness

- [ ] CHK001 Are requirements defined for every request the UI may send during a run, including the new identity detail read? [Completeness, Spec §FR-002, §FR-040, contracts/ui-behavior.md]
- [ ] CHK002 Is every MNC behavior that a requirement intentionally changes listed with the requirement that changes it? [Completeness, Spec §Must-not-change, §FR-001]
- [ ] CHK003 Are loading, error, zero-candidate, and all-candidate states specified for the page summary on both pages? [Completeness, Spec §FR-010, §FR-011, Edge Cases]
- [ ] CHK004 Are requirements defined for what the summary shows when the readiness identity is off-page and has mappings? [Completeness, Spec §FR-011, §FR-042]
- [ ] CHK005 Is the behavior after leaving the page mid-run specified for policies independently of the Q4-E3 decision? [Gap, Spec §FR-018]
- [ ] CHK006 Are requirements defined for how 409 "changed" and 409 "locked" outcomes are presented, or is it explicit that they are presented the same? [Completeness, Spec Edge Cases, research R5]
- [ ] CHK007 Is the 500 response for a role-owned identity covered by a requirement, not only an edge case? [Gap, Spec Edge Cases, US3 scenario 4]

## Requirement Clarity

- [ ] CHK008 Is "on this page" defined precisely enough that a reviewer can reject any number describing unloaded rows? [Clarity, Spec §FR-004, §FR-010, SC-002]
- [ ] CHK009 Is "attached" defined per row (identity or role) so the attached count is exact when the two overlap? [Clarity, Spec §FR-010, Q2]
- [ ] CHK010 Is "changed since review" defined by exact fields (access key, access mode, two counts) and exact comparison (equality)? [Clarity, Spec §FR-040]
- [ ] CHK011 Is the per-run limit tied to a single shared value rather than a literal in each requirement? [Clarity, Spec §FR-012]
- [ ] CHK012 Are the new visible strings specified or explicitly delegated to the owner (Q2), with the unchanged strings enumerated? [Clarity, contracts/ui-behavior.md]
- [ ] CHK013 Is "may contain more" constrained to appear only when the server signalled another page, and is that signal defined? [Clarity, Spec §FR-015, research R1]

## Requirement Consistency

- [ ] CHK014 Are not-found semantics consistent between the two pages, or is the difference explicitly accepted pending Q4-E1? [Consistency, Spec §FR-017, §FR-041]
- [ ] CHK015 Do the result summary rules (deleted / failed / need verification) map every new outcome (already gone, changed since review) without changing the existing text? [Consistency, Spec §FR-031, data-model.md]
- [ ] CHK016 Are the Phase 2 requirements consistent with the "never send undeclared parameters" rule and the 400-on-unknown-parameter finding? [Consistency, Spec §FR-005, §FR-060, research R3]
- [ ] CHK017 Is US3's priority (P1) consistent with it being a visible behavior change that the owner has not yet approved? [Consistency, Spec Clarifications]
- [ ] CHK018 Do the story labels, FR ids, and task ids match across spec, plan, and tasks? [Consistency, tasks.md Traceability]

## Acceptance Criteria Quality

- [ ] CHK019 Can SC-002 ("0 numbers about unloaded rows") be verified objectively from rendered text? [Measurability, Spec §SC-002]
- [ ] CHK020 Is SC-005 split clearly between what Phase 1 can guarantee (change visible before the recheck) and what needs Phase 2? [Measurability, Spec §SC-005]
- [ ] CHK021 Does each acceptance scenario name the fixture shape it depends on? [Measurability, Spec US1-US3]

## Scenario Coverage

- [ ] CHK022 Are recovery scenarios (retry after failure, retry after needs-verification) specified with the expected selection state? [Coverage, Spec §FR-031, MNC-P10]
- [ ] CHK023 Are concurrent-operator scenarios (another operator deletes or attaches during a run) covered for both pages? [Coverage, Spec Edge Cases, US1-7, US3]
- [ ] CHK024 Are navigation scenarios (next, previous, view change, readiness link change, create) covered for the new messages, not only for the selection? [Coverage, Spec §FR-013-§FR-016]
- [ ] CHK025 Is mobile rendering of the summary and messages addressed? [Coverage, Spec Edge Cases]

## Non-Functional Requirements

- [ ] CHK026 Are status-message, focus, and keyboard requirements stated with the WCAG 2.2 criteria they satisfy? [Accessibility, Spec §FR-050-§FR-052, research §3]
- [ ] CHK027 Is the request budget per run (≤ 2 per item) stated and consistent with the identity recheck? [Performance, Spec §FR-053]
- [ ] CHK028 Is there a requirement that no secret or credential appears in summaries, messages, or failure lists? [Security, Gap]

## Dependencies and Assumptions

- [ ] CHK029 Is the assumption that the deployed backend matches the pinned source flagged as unverified, with a probe requirement before Phase 2? [Assumption, Spec Assumptions, plan Not verified]
- [ ] CHK030 Is each BACKEND-REQUIRED requirement linked to a drafted backend issue and marked as blocking its story? [Dependency, tasks.md Appendix B]
- [ ] CHK031 Is the absence of a constitution file and the substitute rule set documented? [Assumption, plan Constitution Check, Q5]

## Ambiguities and Conflicts

- [ ] CHK032 Does "select next batch" conflict with MNC-P4's button label, or is it an additional affordance? [Ambiguity, Spec §FR-016]
- [ ] CHK033 Is it clear whether the summary for identities counts candidates by `credential_id` deduplication like the predicate? [Ambiguity, Spec §FR-011, MNC-I2]
