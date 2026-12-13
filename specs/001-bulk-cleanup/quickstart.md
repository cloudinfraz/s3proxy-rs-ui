# Quickstart: validating bulk cleanup

**Feature**: [spec.md](spec.md). Use synthetic data only; never run destructive checks against shared or retained data.

## Prerequisites

- Node 24.18.0, npm 11.16.0; `npm ci --ignore-scripts --registry=https://registry.npmjs.org/`; `npm run generate:api`.
- Playwright Chromium for the mocked and accessibility suites (`docs/testing.md`).

## 1. Characterization on the unchanged code (before any change)

```bash
npx vitest run src/features/policies/ManagedPolicies.cleanup.test.tsx
npx vitest run src/features/identities/IdentitiesPage.cleanup.test.tsx
npm run build && npm run test:e2e -- e2e/mocked/policy-cleanup.spec.ts e2e/mocked/identity-lifecycle.spec.ts
```

Expected: all pass with no production file changed (tasks T005-T019).

## 2. Per-story validation (after each story)

| Story | Command | Expected |
|---|---|---|
| US1 | `npx vitest run src/features/policies -t US1` | Summary, limit, refusal, hint, next-batch scenarios pass; characterization tests unchanged and green |
| US2 | `npx vitest run src/features/identities -t US2` | Same for identities |
| US3 | `npx vitest run src/features/identities -t US3` | No DELETE for changed identities; 404 counted deleted |
| US4 | `npx vitest run src/features/operations/batch.test.ts` and `-t US4` on both pages | Progress sequence; callers without a callback unchanged |
| All UI | `npm run test:e2e` and `npm run test:e2e:a11y` | Both projects green; 0 axe violations, no new exclusions |
| Gate | `make check` | Green; coverage thresholds unchanged |

## 3. Manual check on the dev server with a local disposable backend (optional)

1. `npm run dev`, open `http://localhost:5173/admin/ui/`, sign in to a **disposable** local backend.
2. Create run-owned policies (some attached, some not) and virtual identities.
3. Managed policies: confirm the summary counts match the page, the limit text, "select unattached" selecting at most 20, the refused 21st selection message, and the other-pages hint only when Next is enabled.
4. Run a cleanup; confirm the result and the next-batch flow.
5. S3 identities (All view): same checks; add a mapping to a selected identity in another tab before confirming; expect "changed since review, not deleted".
6. Clean up all run-owned data.

## 4. Phase 2 (only after the backend issues are delivered and the contract re-pinned)

- Probe the deployed endpoints with an authenticated request and reject missing routes or unexpected statuses before merging the UI re-pin.
- Validate the filtered view, the count with its time, the fallback on count failure, and batch-by-batch confirmation (tasks T057-T063).
