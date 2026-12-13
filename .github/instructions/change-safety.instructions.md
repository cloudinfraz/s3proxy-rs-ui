---
name: "Change Safety"
description: "Use when changing, refactoring, or reviewing code that already works, and when handling regression reports. Covers existing-behavior inventory, blast radius, safety-net tests, destructive actions, post-deploy smoke, and evidence honesty."
applyTo: "**"
---

# Changing existing behavior

Existing behavior is a requirement. These rules apply to every change that touches code that already works, and belong in every task brief.

1. **Inventory first.** Before changing anything, list the user-visible behavior of each page or component the change can reach: controls, states, counts and labels, destructive actions, navigation, and error paths. This is the "must not change" list.
2. **Name the blast radius.** List every caller and page that uses a shared piece (hook, component, helper). Verify each one, not only the one the change targets.
3. **Safety net first.** Where existing tests do not cover a listed behavior, add user-level tests (rendered page, real interactions) and show they pass on the OLD code. Then change the code; the new tests and all old tests stay unchanged and green. A refactor is accepted only on that basis.
4. **Test at the level the user sees.** Hook tests and mocked `useQuery` do not prove page behavior. Use realistic fixtures: several pages of rows, selection across pages, many items, empty and error states.
5. **Destructive actions are the top risk tier** (delete, bulk delete, revoke, rotate, cleanup). Assert the exact request (ids sent equal ids selected), the count label, that unselected rows are untouched, and behavior on page change, filter change, refresh, and after create or delete. Never test against real data.
6. **Review the impact.** Reviewers ask "what existing behavior can this change affect?", not only "is the new code right?". End-to-end checks exercise the old features of the touched pages.
7. **Smoke after deploy.** After a behavior-affecting deploy, smoke the critical existing user journeys on the deployed target. Run destructive ones only on disposable data.
8. **Honest evidence.** "Tests pass" claims only what the tests exercise. Every report and issue closure states what was NOT verified. Do not close an issue on hook-level or mocked evidence when page-level behavior is unproven.
9. **Regression reports.** Contain first: say what to avoid, identify the last good commit and image digest, offer rollback. Then find the root cause and the introducing commit, write the regression tests first (see the bug-fix rule in [`docs/testing.md`](../../docs/testing.md)), fix, and add the missing coverage to the lists above.
