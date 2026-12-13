# Mutation lifecycles in administration pages

Inventory for issue #40 (PR-D1). It records what the five priority workflows do
today, which differences are intentional, and which shared pieces D1 extracts.
D1 migrates only `BackendsPage`; D2 migrates the rest. Nothing here changes an
API method, path, query, request or response shape.

## 1. Lifecycle building blocks in use today

| Concern | Mechanism today | Where |
| --- | --- | --- |
| Completion generation | `completionGuard()` (`begin`, `cancel`, `current`) held in a `useRef`; each submit takes a number and every continuation re-checks `current(n)` | all five |
| Unmount cancellation | `useEffect(() => () => guard.cancel(), [])` | all five (+ `RolesPage`) |
| Pending | `useState(false)`; set before `await`, cleared in `finally` only if still current | all five |
| Error | `useState<Error \| null>`; cleared on `begin`; set by `report()` only if still current | all five |
| Immutable review snapshot | `review` state set only after authoritative reads/validation; persisted from the snapshot, not from live form state | see §2 |
| Stale / conflict recovery | HTTP 409 on a reviewed write | see §2 |
| Dialog reset | `dismiss()` = `guard.cancel()` + clear every piece of page state | Identities, VirtualMappings, Backends; `changeDraft()` in ManagedPolicies; close-by-unmount in RoleDialog |
| One-time credential material | `oneTime` state in `IdentitiesPage` only | §3 |
| Cursor history | `useState<Array<string \| null>>([null])`, last entry is the active `after_id` | §4 |

`pending` and `stale` are independent booleans everywhere, so
"pending + actionable stale review" is representable today and is only avoided
by guards at call sites (`if (pending || stale) return`).

## 2. Per-workflow states and transitions

### BackendsPage (migrated in D1)

States: closed, create form, edit form, **impact review** (snapshot
`impactRequest`), delete confirmation, detail, **stale** (`reviewRequired`),
pending (create/update/delete/reload).

- Form submit: edit with impact-relevant change -> impact review snapshot
  (no request sent); otherwise write directly (create/edit/delete have no
  separate review request).
- Write success: wait for `invalidateControl`, then `dismiss()` if still current.
- Write failure (non-409): error shown in the open dialog, review snapshot kept,
  retry allowed.
- 409 on **edit**: review dropped, "Backend changed" dialog, only
  `Reload backend`/`Cancel` are actionable. 409 on create/delete is an ordinary
  error (no expected token was sent for create; delete has no review).
- Reload: reads `getBackendProjection`; if current, replaces the edited backend,
  clears review/stale/error; if it fails stays stale and shows the error (the
  previous error remains visible while reloading).
- Back from impact review: discards the review and clears the error; the form
  keeps the last reviewed values as defaults (draft retention).
- Every open/dismiss cancels the guard first.

### VirtualMappingsPage (D2)

Open (read `getVirtualMapping`) -> prepare (validate, optional
`reviewMappingBackend`, snapshot `{draft, revision, context}`) -> persist from the
snapshot. 409 sets `stale` and keeps the error; while `stale`, prepare/persist
are inert and the user must close and reopen. A deep-link intent cancels the
guard and resets the whole workflow. Success resets the cursor history.

### RoleDialog (D2)

Prepare (refetch owners/policies/role detail) -> `review` snapshot -> persist.
Failure clears the review (user must re-review). 409 additionally invalidates,
refetches the role and publishes the fresh detail to the parent
(`changed(latest)`). `retire` keeps a `retired` result after clearing the review.
Dialog reset is by unmount (parent owns visibility), plus unmount cancellation.

### ManagedPolicies / PolicyDialog (D2)

`changeDraft()` cancels, clears pending, review, validation and error whenever an
input changes (input-change cancellation, A->B->A safe because the generation is
bumped on every change). Prepare validates server-side then reads authoritative
detail; persist from `review.request`. Failure drops the review; 409 sets `stale`
and invalidates. Batch cleanup is a separate flow (`runBoundedBatch`).

### IdentitiesPage (D2)

`begin()` clears error and the indeterminate marker. Operations: create (one-time
material), edit, delete, rotate (one-time material), replace (create flow), bulk
cleanup. Indeterminate transport errors on create/rotate show recovery text
instead of a plain failure. `dismiss()` cancels and clears everything including
one-time material.

## 3. One-time credential material (security surface)

Today only `IdentitiesPage` holds secrets: `oneTime` (`accessKey`, `secretKey`,
optional `endpoint`) in component `useState`.

- Created by: `createCredential` and `rotateCredentialSecret` completions, only
  after the guard check and response validation.
- Cleared by: `dismiss()` (guard cancelled + `setOneTime(null)`); acknowledgement
  uses `flushSync(dismiss)` so the DOM no longer contains the secret before
  navigation to the mapping workflow; unmount discards the state.
- Never in: query cache (mutation result is not returned from a
  `useMutation`), URL, storage, logs, errors. Error messages are fixed strings.

D1 extracts this as `useOneTimeCredential` (see the lifecycle module doc and
section 6). The page is migrated in D2.

## 4. Cursor history

All lists (`IdentitiesPage`, `VirtualMappingsPage`, `RolesPage`,
`ManagedPolicies`, `RoleDialog` policy options, backend selector) keep a stack of
`after_id` values; Next pushes the backend-provided `next_after_id`, Previous
pops, and Previous is disabled while fetching. The list pages reset to `[null]`
after a successful mutation or a filter change (page-owned `setCursors([null])`).
The backend selector wrapper (`useBackendSelectorPage`) does not pass a
`resetKey` and never calls `reset()`: its history is kept across dialog
dismissal and reopening on the same page, and is discarded only when the owning
component unmounts. The helper's `reset()`/`resetKey` exist for callers that
need them. Cursors are opaque and only ever come from the server response of the
page being displayed; nothing prefetches or walks pages.

## 5. Differences that are intentional

| Difference | Why it stays |
| --- | --- |
| Backends has no separate review request; others read authoritative state first | The impact token is on the projection already loaded; the extra read would add a request |
| RoleDialog drops the review on any failure; Backends keeps it on non-409 failure | Role mutations are destructive/non-idempotent and re-review is required; backend update retry reuses the same impact token |
| Policy 409 only flags stale, Role 409 also refreshes parent detail | Parent owns the displayed detail in roles |
| Identities uses `flushSync` on acknowledge | Secret must leave the DOM before navigation |
| Identity create/rotate have an indeterminate-outcome state | A lost response means the one-time secret may have been issued; unique to those two operations |
| Validation drafts in ManagedPolicies cancel on every input change | Server validation findings describe a specific document |

Accidental differences found: `pending` plus `stale` representable; error is
kept while recovering only in Backends; `dismiss()` is hand-written five times.

## 6. Extracted in D1 (`src/features/lifecycle/`)

- `mutation-state.ts`: pure discriminated state `idle | reviewed | pending |
  failed | stale` plus a transition function. `stale` carries no review and no
  pending flag; `pending` carries an optional prior error only while recovering.
  Ignored events return the same state object.
- `use-reviewed-mutation.ts`: owns the completion generation, unmount and
  optional `inputKey` cancellation, frozen review snapshot, `submit`/`recover`
  and conflict classification. Callers supply the operation (generated
  `invokeOperation` calls stay in the page); the hook performs no transport.
- `use-one-time-credential.ts`: see "Secret lifetime" below.
- `use-cursor-history.ts`: stack of server-provided cursors with filter-key reset.

### Secret lifetime (`useOneTimeCredential`)

| Aspect | Rule |
| --- | --- |
| Where it lives | One `useState` slot inside the owning component. Not in context, query cache, `useMutation` data, URL, storage, logs, error text, refs or module scope |
| Admission | `begin()` returns a token; `receive(token, material)` stores only if the token is the latest and the lifecycle has not been cleared/unmounted since. Late completions are dropped and the material is never stored |
| Cleared | `acknowledge(after)` runs `flushSync(clear)` and only then calls `after` (navigation): this is the only path that removes the secret from the DOM synchronously. A plain `clear()` (cancellation, dialog dismissal, filter reset) invalidates the token immediately, so a late completion can no longer be stored, but the state update that empties the slot is queued by React and the DOM is cleared on the next render. Unmount invalidates tokens in passive effect cleanup (the state itself is discarded with the component). A newer `begin()` invalidates older tokens |
| Timing | Token invalidation is always synchronous. DOM removal is synchronous only for `acknowledge`; elsewhere it follows the normal React commit. No timers |
| Limits | JavaScript strings cannot be zeroed; references held by the caller's own closure (the response object) are the caller's responsibility and the hook never copies material elsewhere |

### Cursor helper rules

Only cursors supplied by the displayed server page are accepted
(`advance(next_after_id)`); empty, repeated (loop) or over-depth cursors are
refused, and `canAdvance` exposes the same rule so the Next control is disabled instead of
doing nothing; `reset()` and a changed `resetKey` return to the first page; the helper
stores cursors only, never items, so a selected item identity is held by id by
the caller and is unaffected by paging; no background traversal exists.

## 7. Known differences and prerequisites

- **Intentional difference (BackendsPage):** entering a new impact review now
  clears a previous direct-write error immediately (the `review` event moves
  `failed` to `reviewed`). The original code kept the old error in state until
  the next request began, so the impact dialog could show a stale failure from a
  different attempt. The migration is therefore not byte-for-byte equivalent in
  this one transition.
- **Test evidence scope:** the page-level A -> B -> A case on BackendsPage only
  covers reopening the same backend. Cross-generation late-completion evidence
  (A -> B -> A with an older request resolving) is at the hook layer
  (`use-reviewed-mutation.test.tsx`, `use-one-time-credential.test.tsx`).
- **D2 prerequisite:** `useOneTimeCredential` has no page consumer yet. Before D2
  adopts it in `IdentitiesPage`, the navigation, session-end, unmount and
  late-completion clearing boundaries must be implemented and verified at the
  page level (existing `UI070`/`UI069` e2e and `IdentitiesPage` tests must stay
  green), not only at the hook level.

## 8. D2b adoption: VirtualMappingsPage, RoleDialog, ManagedPolicies

Adopted: `useReviewedMutation` (completion generation, unmount/reset cancellation,
frozen review snapshot, pending/error) and `useCursorHistory` in all three. Each
file is split by boundary: `use-mapping-form` / `use-mapping-routing` /
`use-mapping-workflow` / `MappingDialogs`; `use-role-workflow` / `RoleForm` /
`RoleReviewDetails` / `role-operations`; `use-policy-workflow` /
`use-policy-cleanup` / `PolicyDialog` / `ManagedPolicyDetail`. Generated
operations are still invoked from these modules, never from the hooks.

Hook additions (additive, all existing call sites unchanged):

- `prepare(operation, handlers)`: the request that *produces* the review
  (authoritative reads, server validation). Success stores a frozen snapshot of the
  result as the review (`succeed` event with `review`); failure leaves no review.
  A synchronous throw from `operation` fails without an intermediate render, which
  is how client-side validation errors use the same error slot.
- `dropReviewOnFailure` and `onFailed` on `submit`: Role and Policy drop the review
  on any failure (section 5); `onFailed` runs only for a current failure.
- `isCurrent` (second argument of `submit`, first of `prepare`/`recover`
  operations): multi-step operations stop issuing requests once superseded, as the
  old per-step `guard.current(request)` checks did.

Kept different on purpose:

| Item | Why |
| --- | --- |
| VirtualMappings "Reload and review" re-opens the mapping (`reset` + load) instead of `recover` | A failed reload shows a normal error in the reopened dialog, as before, rather than returning to the stale dialog |
| Policy 409 is a non-blocking notice (`stale` flag in the workflow), not the blocking `stale` state | The draft stays editable and review can be prepared at once |
| Role persists from a stable draft plus a frozen authoritative review | The review pane has no inputs, so the draft cannot change while a review is open; the request body is built at save time from the draft and the frozen detail/policy. Trust condition values are not copied into the snapshot (no second in-memory copy of write-only values) |
| Policy persists a frozen request | The request is built when the review is prepared and stored in the snapshot; every draft edit supersedes in-flight validation and drops the review, and the test "requires revalidation after a managed create draft changes during validation" asserts that over the whole scenario exactly one `createAdminPolicy` call is sent and none contains the stale document. This covers that scenario only, not a proof for every interleaving |
| Batch cleanup in ManagedPolicies stays on `runBoundedBatch` | Separate bounded flow, not a reviewed mutation |
| Identity/one-time credential material | Not touched (sibling PR D2a) |

Intentional differences introduced:

- RoleDialog and ManagedPolicies: during 409 recovery (cache invalidation and the
  authoritative re-read) the dialog now stays on the locked review ("Applying...")
  until recovery settles, then shows the same final error state. Before, the form
  with the error banner was shown (disabled) during that window. Recovery still
  stops if the dialog was closed meanwhile.
- A repeated or empty server cursor can no longer be advanced (the shared
  `canAdvance` rule); a non-looping server is unaffected.
- VirtualMappings and Policies review snapshots are deep copies (`structuredClone`),
  so later reads of the review can no longer alias live objects.
