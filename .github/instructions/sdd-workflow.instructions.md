---
name: "SDD Workflow"
description: "Use when planning, specifying, splitting into issues, implementing, or delivering a feature or change. Covers spec-driven development with Spec Kit, local-only specs, owner gates G1 and G2, issue model, PR delivery, spec/issue consistency, hygiene, and definition of done."
applyTo: "**"
---

# Spec-driven development (SDD)

Specs drive the work. Pull request size never does.

## 1. Principles

1. Scope is set by people. Agents never widen it. When the done-criterion is met, stop; report extras, do not fix them.
2. Decompose by user value, never by PRs. PR size never shapes stories, phases, or tasks.
3. The spec is the single source of truth for intent. GitHub issues are the shared record of execution. They must always agree.
4. No scattered state: no spec branches, no draft PRs for specs, no long-lived worktrees, no second tracking system. Orca items are coarse progress notes only, not a task tracker.
5. Existing behavior is a requirement and destructive actions are the top risk tier: follow [Change Safety](change-safety.instructions.md).
6. Owner gates come before implementation. Keep it small, review once, justify complexity.
7. Quality, performance and user experience are never lowered to save cost on committed scope: follow [Core Principles](core-principles.instructions.md).

## 2. Where artifacts live

- `specs/NNN-name/` (spec, plan, tasks, research, contracts, checklists, analysis, drafted backend issue text) exists **only in the local `dev` checkout**. It stays gitignored. It is never committed, never pushed, never on a branch or in a PR.
- Only the spec worker edits `specs/`, and only on owner direction.
- Execution state lives in GitHub issues in this repository. Code and tests live in short-lived branches that become PRs to `dev`.
- Because the spec is local, every issue must be self-contained (see section 4) so other people and agents never need the spec.

## 3. Stages and owner gates

1. **Intake**: decide whether to do it at all (impact, cost). The owner decides.
2. **Specify, clarify, constitution check**: prioritized, independently testable user stories with Given/When/Then scenarios; `FR-xxx` requirements; edge cases; a must-not-change list; best-practice research with cited sources; backend behavior compared read-only against a pinned revision. Resolve open questions here.
3. **G1: the owner approves the spec.**
4. **Plan, tasks, analyze, checklist**: design, contracts, blast radius; tasks grouped by story in test-first order, `[P]` for parallel, each marked `UI-only` or `BACKEND-REQUIRED`, with dependencies, requirement ids, and issue draft text. Analyze must be clean.
5. **G2: the owner approves plan and tasks.**
6. **Create issues** from the approved tasks, only after G2, so issues never describe unapproved scope. Record the issue numbers in the sync table (section 6).
7. **Implement** per story (section 5), then **close** (section 8).

No implementation before G1 and G2.

## 4. Issue model

- **Epic** (one per feature): goal, links to its stories, spec version, status.
- **Story issue** (one per user story, P1..Pn): the parent. States the user value, acceptance scenarios, and lists its task issues. Closed by the lead when all tasks are closed and its scenarios are evidenced (see section 5).
- **Task issue** (one per task): self-contained body with what to do, files, test-first note, acceptance scenarios and `FR-xxx` it satisfies, dependencies as issue numbers, `UI-only` or `BACKEND-REQUIRED`, and its parent story. Closed by the lead after the PR that completes it merges to `dev` (see section 5).
- **BACKEND-REQUIRED task**: the task issue is *blocked by* the backend change; no UI work starts before the pinned contract declares it. The backend issue text stays drafted in the local spec and is filed in the backend repository only after the owner approves. Then link it from the task issue. See the contract rule in [Repository Instructions](../copilot-instructions.md).
- Labels (same names as the backend repository): every epic issue gets `epic`, every story issue `story`, every task issue `task`; research tasks also get `spike` and test-only tasks also get `test`. Each issue gets exactly one `priority:P0`..`priority:P4` matching the story priority (P1..Pn maps to `priority:P1`..), and `enhancement` or `bug` as the issue type where it fits. Agents do not create new labels without the owner.
- Carry trace IDs (story, `FR-xxx`, task) through issues, tests, and PR descriptions.

## 5. Implementation and delivery

- Work starts from the task issue, never from the local spec.
- One short-lived branch per PR, from current `origin/dev`, in a worktree. The PR targets `dev`.
- Default: one PR per story. Closely related stories may share one PR. A very large story may be split afterwards along natural task boundaries, never by reshaping requirements.
- Closing issues: GitHub auto-closes `Closes #n` only when a PR merges into the default branch (`main`). Our PRs target `dev`, so nothing closes automatically. PR bodies therefore say `Completes #a, Completes #b` (never `Closes`). After the PR merges to `dev`, the lead closes each task issue by hand with a comment linking the PR.
- A story or epic issue is closed by the lead when all its tasks are closed and its acceptance scenarios have evidence. Closure with disclosed gaps is allowed only on an explicit owner decision, and the gaps are listed in the closing comment.
- Tests first, including characterization tests on the old code, are early commits inside the story PR, not a separate PR, unless the owner asks.
- Each PR states evidence per acceptance scenario, what was not verified, and checks run and not run.
- Independent review runs per PR, at its tier.
- Review rounds are limited to two fix rounds; after that the owner decides.
- A review finding about pre-existing behavior outside the approved scope goes to the owner as a scope question (fix now through spec change control, or track separately). It is never fixed silently.
- These never ride along with a story PR: security or contract changes, dependency or CI changes, unrelated small fixes.

## 6. Consistency between the local spec and the issues

1. **Single writer**: only the spec worker changes `specs/`, after an owner decision.
2. **Sync table** in `tasks.md`: task id, issue number, story, state (open or closed), PR number. Update it whenever an issue is created, changed, or closed.
3. **Change control**: a change to scope, a story, an `FR-xxx`, or a task is made in this order, in one step: spec (with a dated changelog entry and reason), then `tasks.md`, then the issues. Never edit issue text alone for scope. Changes touching an approved story or FR need owner approval.
4. **Close rule**: when a PR with `Completes #n` merges to `dev`, mark the task done in `tasks.md` and the sync table. The lead closes the task issues, then the story and epic per section 5.
5. **Consistency check**: run analyze and compare the sync table with the epic's issues (`gh issue list`) at G2, before starting each story, after each merge, and at epic close. A mismatch blocks the next step until fixed.
6. If implementation reveals a spec gap, stop the task and raise a spec change request. The owner decides.

## 7. Hygiene

- The main checkout stays on `dev`, equal to `origin/dev`, and is not used for feature work.
- A worktree exists only while its PR is in flight. At merge or close, remove the worktree and delete the local and remote branch.
- Only `dev`, `main`, `release/*`, and branches with an open PR remain.

## 8. Definition of done

- **Task**: its issue is closed by the lead after its PR merged; tests were written first; the must-not-change list is green.
- **Story**: all task issues closed; every acceptance scenario has evidence at the user level; the PR states what was not verified, per [Change Safety](change-safety.instructions.md). Hook-level or mocked evidence does not close a story when page-level behavior is unproven.
- **Epic**: all stories closed; sync table all closed; local spec and issues agree; one summary to the owner (what changed, evidence, gaps).
