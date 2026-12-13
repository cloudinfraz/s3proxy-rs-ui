# Implementation Plan: Bulk cleanup of unattached policies and obsolete identities

**Branch**: `zhangchl007/docs-tier1-planning-specs` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/001-bulk-cleanup/spec.md`

## Summary

Make the existing page-scoped bulk cleanup on Managed policies and S3 identities honest about scope and limits (summary "on this page", visible per-run limit, announced refusal, next-batch flow, other-pages hint), close the identity data-loss window with a per-item recheck, optionally add run progress, and define the backend-first Phase 2 (server filter, count, reviewed identity delete) that reaches the best-practice "select all matching" design. Phase 1 is UI-only on the pinned contract; Phase 2 is BACKEND-REQUIRED and only proposed.

## Technical Context

**Language/Version**: TypeScript, React (versions from `package.json`); Node 24.18.0 / npm 11.16.0 (`.node-version`)
**Primary Dependencies**: TanStack Query, Radix UI (`AlertDialog` in `DestructiveDialog`), generated operations from `contracts/admin-openapi.json` (`src/api/operations.ts`, Ajv validators)
**Storage**: None in the UI (server state via TanStack Query)
**Testing**: Vitest + Testing Library (page-level), Playwright mocked suite (chromium, mobile-chromium), axe accessibility suite, `make check`
**Target Platform**: Browser SPA under `/admin/ui/`
**Project Type**: Web frontend (single project)
**Performance Goals**: No additional list requests; ≤ 2 requests per item per run; selection and summary updates computed synchronously from the loaded page
**Constraints**: Pinned contract only (no new endpoints or parameters in Phase 1); response budgets unchanged (`docs/api-response-budgets.md`); no background page walking (`src/features/lifecycle/use-cursor-history.ts:5-10`); coverage thresholds unchanged
**Scale/Scope**: Pages of 100 rows; per-run limit 20; up to 1000 pages of cursor history

All former "NEEDS CLARIFICATION" backend unknowns are resolved in [research.md](research.md) (R1-R8). Remaining owner decisions are product choices (spec Clarifications Q1-Q6), not technical unknowns.

## Constitution Check

*GATE: must pass before Phase 0 research; re-checked after Phase 1 design.*

`.specify/memory/constitution.md` does **not** exist in this repository (no `.specify/` directory). The owner rule documents are used as the constitution: `.github/copilot-instructions.md` (C), `.github/instructions/change-safety.instructions.md` (rules CS1-CS9), `CONTRIBUTING.md` (CT), `docs/testing.md` (T), `.github/instructions/sdd-workflow.instructions.md` (SDD, merged in #90). Whether to ratify a constitution file is spec question Q5.

| Gate | Rule | Pre-design | Post-design | Evidence |
|---|---|---|---|---|
| G-C1 | Never invent an endpoint, request shape, or response contract; verify against backend source and OpenAPI | Pass | Pass | Phase 1 uses only declared operations ([contracts/ui-behavior.md](contracts/ui-behavior.md)); backend facts from source at the pin (research R1-R8); Phase 2 items are proposals in [contracts/backend-proposal.md](contracts/backend-proposal.md) |
| G-C2 | Cross-repo contract change identified, approved, backend deployed and probed first; UI gated | Pass | Pass | All Phase 2 tasks are BACKEND-REQUIRED and blocked by drafted issues (tasks.md); FR-005, FR-061 fallback |
| G-CS1 | Inventory first | Pass | Pass | MNC table in spec, full list in design doc §1 |
| G-CS2 | Blast radius named | Pass | Pass | See "Blast radius" below |
| G-CS3 | Safety-net tests on old code first, unchanged after | Pass | Pass | Foundational phase (tasks T005-T019) precedes all behavior changes; SC-001 |
| G-CS4 | Test at user level with realistic fixtures | Pass | Pass | Page-level render tests and mocked Playwright; fixtures in T002-T004 |
| G-CS5 | Destructive actions: assert exact requests, count label, unselected rows untouched, page/filter/refresh/create/delete behavior; no real data | Pass | Pass | FR-002, SC-004; tasks T008, T009, T015, T016, T041, T060; synthetic data only |
| G-CS6 | Review the impact, e2e covers old features of touched pages | Pass | Pass | Polish tasks run full mocked suite and a11y |
| G-CS7 | Smoke after deploy, destructive only on disposable data | Pass | Pass | Polish task T072; live suite only with `UI_E2E_DISPOSABLE=1` |
| G-CS8 | Honest evidence, state what was not verified | Pass | Pass | "Not verified" below; research §1 |
| G-CT | Use named operations; generated schema not hand-edited; contract update process | Pass | Pass | No contract change in Phase 1; Phase 2 re-pin task follows CONTRIBUTING |
| G-SDD | Decompose by user value, artifacts in `specs/NNN-name/`, gates, issue mapping, delivery after approval | Pass | Pass | Stories by user value; no delivery slicing in spec, plan, or task structure; gates G1-G3; tasks.md "Issue mapping and delivery" and appendices |
| G-T | Coverage thresholds and axe exclusions unchanged; bug fix starts with a failing test | Pass | Pass | FR-052; T070; E1/E3 changes are test-first |

No violations; Complexity Tracking is empty.

## Blast radius

| Shared piece | Users | Effect of this plan |
|---|---|---|
| `batchOperationLimit` (`src/features/operations/batch.ts:3`) | `use-policy-cleanup.ts`, `use-identity-cleanup.ts` | Read for display only; value unchanged |
| `runBoundedBatch` (`batch.ts:12-28`) | same two hooks | Only if Q3 approved: optional progress callback; both pages tested |
| `policyKeys.managedList` | `ManagedPolicies.tsx:17`, `IdentityPolicies.tsx:22` (different `queryFn`) | Not changed in Phase 1; Phase 2 filtered view uses its own key (FR-065) |
| `DestructiveDialog`, `DataTable`, `DialogFlow` (`src/components/control.tsx:38,72,87`) | every page | Not changed |
| `useCursorHistory` | all paged lists | Not changed |
| `useReviewedMutation` | identity page workflows and cleanup | Policies use it only if Q4-E3 approved; identity usage unchanged |
| `invalidateControl` | all mutations | Not changed |
| `e2e/accessibility/accessibility.spec.ts` | a11y suite | Extended with policy cleanup summary and dialog |

## Project Structure

### Documentation (this feature)

```text
specs/001-bulk-cleanup/
├── spec.md               # stories, FRs, MNC list, clarifications
├── research.md           # backend findings R1-R9, best-practice sources, decisions
├── plan.md               # this file
├── data-model.md         # UI view-model entities and outcome states
├── quickstart.md         # validation guide
├── contracts/
│   ├── ui-behavior.md    # operations used, request sequence, visible text, a11y
│   └── backend-proposal.md  # BACKEND-REQUIRED proposals (not pinned)
├── tasks.md              # tasks by story, issue mapping, drafted issues
├── analysis.md           # cross-artifact analysis report
└── checklists/
    ├── requirements.md   # spec quality checklist
    └── bulk-cleanup.md   # requirement quality checklist (reviewer-owned)
```

### Source Code (files the tasks touch)

```text
src/features/policies/
├── ManagedPolicies.tsx            # summary, messages, progress wiring
├── use-policy-cleanup.ts          # limit feedback, next batch, (E1, E3)
├── ManagedPolicies.test.tsx       # characterization + new behavior
└── ManagedPolicies.cleanup.test.tsx   # new page-level cleanup suite (fixtures)
src/features/identities/
├── IdentitiesPage.tsx
├── IdentityCleanup.tsx            # summary, messages
├── use-identity-cleanup.ts        # recheck (FR-040), limit feedback
├── IdentitiesPage.test.tsx
└── IdentitiesPage.cleanup.test.tsx    # new page-level cleanup suite
src/features/operations/
├── batch.ts                       # (Q3) optional progress callback
└── batch.test.ts
src/features/policies/policy-cleanup-fixtures.ts      # synthetic policy page builders (new)
src/features/identities/identity-cleanup-fixtures.ts  # synthetic identity page builders (new)
e2e/mocked/
├── policy-cleanup.spec.ts         # new
├── identity-lifecycle.spec.ts     # extended
└── control-fixtures.ts            # synthetic fixtures
e2e/accessibility/accessibility.spec.ts
```

**Structure Decision**: Single web frontend; feature code stays in the existing feature folders. New cleanup tests go into dedicated `*.cleanup.test.tsx` files so the existing tests stay unchanged (CS3). Synthetic fixture builders live beside the feature they serve (no `src/test/` folder exists); they count toward coverage like any other `src` file.

## Phases

- **Phase 0, research**: done ([research.md](research.md)).
- **Phase 1, design**: done ([data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md)).
- **Implementation order** (detailed in [tasks.md](tasks.md)): Setup (fixtures) → Foundational characterization tests on the old code for both pages → US1, US2, US3 (independent; any order) → US4 (if Q3) → Phase 2 stories US5/US7/US6 only after their backend issues are delivered and the contract re-pinned.

## Owner review gates (before any implementation)

1. **G1**: owner approves [spec.md](spec.md) and answers Q1-Q6.
2. **G2**: owner approves this plan and [tasks.md](tasks.md).
3. **G3**: [analysis.md](analysis.md) re-run is clean (no CRITICAL or HIGH findings).
Only then may implementation start.

## Rollback

Phase 1 changes are UI-only and revertible; redeploy the previous image digest (`docs/deployment.md`). Phase 2: revert the UI re-pin first; the additive backend changes can stay.

## Not verified by this plan

- Behavior of the deployed backend (only source at the pin was read; no request sent).
- Query plans and timings for the proposed filter and count (no `EXPLAIN`).
- Backend HEAD (`4998953`) migrations 0005-0007 changes were not read; the pin is the contract basis.
- No UI code was run, and no tests were executed for this plan; rendering on real browsers unverified.
- Two cited web sources (Gmail Help, web.dev) were found by search but could not be fetched from this environment.

## Complexity Tracking

None.
