---
name: "React Guidelines"
description: "Use when writing, reviewing, or refactoring React 19 components (TSX). Covers hooks, state, TanStack Query, API access, accessibility, Radix Themes, secret handling, and tests."
applyTo: "**/*.tsx"
---

# React Guidelines

## Components and hooks

- Use function components and hooks only. Do not add class components.
- Follow the rules of hooks (enforced by `react/rules-of-hooks` in `.oxlintrc.json`): call hooks unconditionally at the top level of components and custom hooks. Name custom hooks `useX`.
- Keep component files exporting components only (`react/only-export-components`). Move shared helpers and constants to separate modules.
- Derive values during render instead of syncing them into state with effects. Keep one source of truth; compute filtered, sorted, or formatted data from props, state, or query data.
- Use effects only to synchronize with external systems (DOM APIs, timers, subscriptions, browser storage). Always return cleanup, and keep dependency arrays honest.
- Use stable, domain-derived `key` values (credential ID, bucket name, backend ID). Never use array indexes as keys for lists that can be inserted into, removed from, or reordered.
- Keep state as local as possible. Lift it only when siblings need it. Do not introduce a global store; server state belongs in TanStack Query.

## Server state and API access

- Fetch and mutate through TanStack Query. Build queries with `queryOptions` and mutations with `useMutation`.
- Forward the `signal` from the `queryFn` context into every request (`queryFn: ({ signal }) => ...`). `src/api/architecture.test.ts` fails production `queryFn`s that do not accept it.
- Use the stable query keys from `src/api/query-keys.ts` (`controlKeys`). Do not write inline key arrays in components; add a key factory there when one is missing.
- Invalidate or update affected queries after every mutation (for example with `invalidateControl` or a narrower `controlKeys` key).
- Call the backend only through the named operations in `src/api/operations.ts` (and the query/mutation helpers built on them). Do not use `fetch`, `src/api/client.ts` transport internals, or hand-built URLs in features. Do not invent endpoints; see `.github/copilot-instructions.md`.
- Render loading, empty, error, and success states explicitly for every async view. Ignore or cancel stale async work when inputs change or the component unmounts; never set state from a response that no longer matches the current inputs.

## Accessibility

- Use semantic HTML first. Label every control, keep full keyboard operation, preserve visible focus, and manage focus when dialogs open and close or content is replaced.
- Use ARIA only when native semantics are insufficient. Announce async status and errors in a way assistive technology can perceive.
- Do not add axe rule exclusions. Fix the underlying issue; the accessibility suite runs fixed WCAG A/AA tags.

## UI and styling

- Reuse Radix Themes components and the existing tokens and classes in `src/control.css`, and existing components in `src/components/`, before creating new primitives or custom colors.
- Do not add a UI library without explicit project approval.
- The app is served under `/admin/ui/`. Routes, links, and asset paths must work under that base (the router uses `import.meta.env.BASE_URL`).

## Secrets and sensitive data

- Never put secrets in URLs, `localStorage`/`sessionStorage`, the TanStack Query cache, logs, analytics, or user-facing errors. This covers admin keys, S3 secret keys, session cookies, CSRF tokens, and temporary credentials.
- Hold one-time secrets (newly created keys, secret access keys, STS credentials) only in the smallest component state that needs them, never in query data or shared context. Clear them on dismiss, navigation, and unmount.
- Show errors from a safe, mapped message. Do not render raw response bodies, headers, or stack traces.

## Tests

- Add or update a colocated Vitest + Testing Library test for every new or behaviorally changed component. Query by role, label, or text as a user would, and use `userEvent` for interaction.
- Assert rendered behavior (what the user sees and can do), not implementation details such as hook calls, internal state, or snapshots alone. Cover loading, empty, error, and success states the component supports.
- Mock at the API boundary, not the component internals. Use a fresh `QueryClient` per test, with retries disabled.
- Add Playwright coverage (`e2e/`) for critical user workflows; it complements, not replaces, component tests.
- Run `npm run lint`, `npm test`, and `npm run build` after relevant changes.
