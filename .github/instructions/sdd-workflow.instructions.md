---
name: "SDD Workflow"
description: "Use when planning, specifying, splitting into issues, implementing, or delivering a feature or change. Covers spec-driven development with Spec Kit, owner review gates, issue mapping, PR delivery, and definition of done."
applyTo: "**"
---

# Spec-driven development (SDD)

Specs drive the work. Pull request size never does.

## 1. Decompose by user value

- Split requirements into user stories by user value. Never split by PRs.
- PR size or slicing must not shape stories, phases, or tasks.

## 2. Spec Kit artifacts are the source of truth

Artifacts live in `specs/NNN-name/`. Produce them in this order:

1. **Constitution check** against the project constitution.
2. **Specify**: prioritized, independently testable user stories with Given/When/Then acceptance scenarios; numbered requirements (`FR-xxx`); edge cases; a must-not-change list (see [Change Safety](change-safety.instructions.md)).
3. **Clarify**: resolve open questions in the spec before planning.
4. **Plan**: design, contracts, blast radius.
5. **Tasks**: grouped by story, test-first order, `[P]` marks parallel tasks, each task marked `UI-only` or `BACKEND-REQUIRED`.
6. **Analyze**: cross-artifact consistency (stories, FRs, plan, tasks). Must be clean.
7. **Checklist**: requirement-quality checklist for the spec.

## 3. Owner review gates

1. Owner approves the spec.
2. Owner approves plan and tasks, with analyze clean.

No implementation starts before both gates pass.

## 4. Issue mapping

- One epic issue per feature.
- One issue per user story. Its tasks are a checklist in that issue; use sub-issues only for separately owned work.
- Each `BACKEND-REQUIRED` task is a separate issue in the backend repository. The story issue is blocked by it (see the contract rule in [Repository Instructions](../copilot-instructions.md)).
- Carry trace IDs (story, `FR-xxx`, task) through issues, tests, and PR descriptions.

## 5. Delivery

- Default: one PR per story. Closely related stories may share one PR.
- The PR closes its story issue (`Closes #n`) and states evidence per acceptance scenario.
- Test-first and characterization tests on the old code are early commits inside the story PR, not a separate PR, unless the owner asks.
- PR size is a review-quality signal only. If a PR is too large, split it afterwards along natural task boundaries. Never reshape requirements to fit a size.

## 6. Separate PRs

These never ride along with a story PR:

- Security or contract changes.
- Dependency or CI changes.
- Unrelated small fixes.

## 7. Definition of done

A story is done only when its acceptance scenarios pass at the user level and the PR states what was not verified, per [Change Safety](change-safety.instructions.md).
