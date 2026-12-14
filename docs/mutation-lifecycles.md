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
and invalidates.

Bulk cleanup (`usePolicyCleanup`) runs on `useReviewedMutation().submit`, like
identity cleanup (US3, FR-038). The confirmation freezes the ordered selection
(`review`); display, run and recheck all use that set. `runBoundedBatch` runs
the items sequentially; the run checks `isCurrent()` before each item and again
after each recheck read, before any delete. After unmount (navigating away) only
the one request already in flight (a read or a delete) completes: its response
starts no delete and no later item, and is dropped: no state
update, no `invalidateControl`, no error on the next visit. There are no
retries and no automatic second run. Progress ("Deleting k of N") comes from
the optional `onProgress` of `runBoundedBatch` and is shown only while pending.
After a current completion the confirmation closes, the selection becomes the
failed and indeterminate items, the control data is invalidated once, and focus
moves to the result status region (or stays with the trigger when it is enabled).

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

## 8. IdentitiesPage (D2a)

`IdentitiesPage` now uses `useReviewedMutation<never>` (pending, error, completion
generation, unmount cancellation; there is no review step, so the review slot is
unused), `useOneTimeCredential` for the one-time S3 secret and `useCursorHistory`
for the page list. Generated `invokeOperation` calls stay in the page; no request,
path, query or body changed.

### Inventory items adopted

- `pending`/`error`/generation guard/unmount cancellation: from the hook (create, edit,
  delete, rotate and bulk cleanup all go through `mutation.submit`). `pending` and an
  actionable failure can no longer be set independently.
- Indeterminate create/rotate outcome: now an `IndeterminateIdentityError` carried in
  the failed state (`identity-failures.ts`) instead of a parallel flag. Its message is
  fixed text. The list refresh for a lost create response still runs only for the
  current request.
- `dismiss()`: `mutation.reset()` + `credential.clear()` + page-owned dialog state.
- Cursor history: `useCursorHistory` with a filter `resetKey`.

### Inventory items that stay different

- Edit/delete call `invalidateControl` inside the operation, not in `onSuccess`: a write
  that reached the server refreshes the list even when the user has left the dialog
  (previous behavior; `onSuccess` is skipped for superseded requests).
- Pre-request validation ("Select an enabled backend...") is page state (`formError`),
  because no request exists and the mutation state has nothing to represent.
- Bulk cleanup has no review and shows its outcome as page state; it is not a reviewed mutation.

### Intentional behavior differences introduced by this migration

- A changed view filter arriving through the URL (deep link, back button) now returns the
  list to page 1 (`resetKey`). Before, a cursor issued for one filter could be sent with
  the other.
- Next is disabled when the server offers a cursor already in the history (loop) or past
  the depth cap (`canAdvance`). A well-behaved server is unaffected.
- A same-path router change of the view filter or readiness deep link now invalidates the mutation and credential lifecycles and clears displayed material (previously only pagination reacted). See the secret table.
- A rejected bulk-cleanup completion (for example `invalidateControl` failing) is now
  handled instead of an unhandled promise rejection. The cleanup dialog does not display
  the error, as before.
- `acknowledge` empties the secret slot with `flushSync`; the rest of `dismiss()` (dialog
  state) is applied in the same event batch right after, then navigation runs. Before,
  the whole of `dismiss` was inside `flushSync`.

### Secret lifetime on this page

Where it lives: one `useState` slot inside `useOneTimeCredential`, called from `useIdentityWorkflow` (D3; before D3 directly in `IdentitiesPage`).
The values are copied from the response into that slot once and are not held by any ref,
context, query data (`invokeOperation` is called directly, not through `useMutation`; the
page never calls `setQueryData`), URL (`navigate` receives only the credential id), storage,
log or error text (`identityFailure` builds messages from fixed text and the HTTP status).
The response object is only referenced by the completion closure until it returns.

| Boundary | What happens | Timing |
| --- | --- | --- |
| Acknowledge | `credential.acknowledge(after)`: `flushSync(clear)`, then `after` runs `dismiss()` and, for the virtual mapping workflow, `navigate` | DOM synchronous, before navigation |
| Plain dismissal: cancel, filter change, paging, opening another row dialog | `dismiss()` calls `credential.clear()`: token invalidated immediately; the queued state update empties the slot at the next render | Token synchronous, DOM at next commit |
| Same-route navigation (view filter, readiness deep link: router search/history state) | A page-level semantic key (`[direct mode, readiness credential id]`; the mapping flow's own `create`/`return` params and their normalization are excluded) is compared in a layout effect. A change runs the full `dismiss()`: mutation generation cancelled, credential token invalidated, displayed material cleared and the dialogs `dismiss()` owns closed (create/replace, edit, rotate/delete confirmation, details; plus, in the same effect, the bulk-cleanup selection is reset and its confirmation closed; only this boundary closes it, since the confirmation is modal for the other `dismiss()` callers), before paint | Token synchronous; slot emptied by a state update committed before paint |
| Path change, session end, sign-out | The page unmounts (the shell keys the outlet by pathname, renders nothing after a 403 session, and stops rendering the outlet while signing out). The mutation hook cancels in a layout cleanup, `useOneTimeCredential` invalidates its token in passive cleanup; the state is discarded with the component. An unmount is not itself a logout: it is the mechanism by which these events remove the material | Unmount is passive cleanup for the token; the slot disappears with the component |
| Cancellation while a request is pending | `dismiss()` cancels the mutation generation and the credential token | Token synchronous; the DOM is not touched synchronously (only acknowledgement uses `flushSync`) |
| Late completion (after any boundary above that calls `dismiss()` or unmounts, or after a newer attempt) | Dropped by the mutation generation before `onSuccess`; `credential.receive(token, ...)` is a second guard, so a late response is never stored. A newer `credential.begin()` invalidates older tokens (A -> B -> A) | Synchronous |

Page-level evidence, stated as asserted. Two different claims are kept apart throughout:
(a) clearing of a value that is already displayed, and (b) a late result never being shown or stored.

| Boundary | (a) displayed value cleared | (b) late result never shown |
| --- | --- | --- |
| Acknowledge | rotate (unit); create in the virtual mapping flow (existing unit test, secret absent when `navigate` runs); create and rotate in `UI070-01`/`UI070-02` (e2e) | not applicable |
| View filter select | rotate | create, rotate |
| Opening another dialog (Edit) | rotate | rotate |
| Next page | not tested | rotate |
| Cancel (dialog Close) | not applicable (no cancel on the secret dialog) | create |
| Direct `unmount()` | rotate | create, rotate |
| Router-state change on the same route (filter, readiness deep link) | rotate | rotate result and failure (filter changed and restored) |
| A -> B -> A newer attempt (mock router; same route and mounted page, not a real history stack) | not applicable | create, rotate |

Everything not listed is untested: for example a late create after a router-state change or after
Next page, a late rotate after Close, and clearing a displayed create secret by any boundary other
than acknowledge. All use synthetic values and assert no secret in URL, storage, query-cache
arguments (`setQueryData`/`invalidateQueries`), console output or error text.

- `IdentitiesPage.lifecycle.test.tsx` "one-time credential lifetime" rows above. A direct
  `unmount()` is not a logout and not a route change; it proves only the unmount guard.
- "semantic navigation boundary" tests: the router is a mock (`useSearchParams` returns a different
  value on re-render, with `navigate`/`setSearchParams` assertions). It is **not** a real same-route
  history stack: no real push/back/forward on one pathname is exercised at page level. They also
  assert that the mapping flow's own `create`/`return` normalization leaves its dialog open.
- `UI070-04` (mocked Playwright, real browser history): `goBack` leaves the page for a different
  pathname (unmount), so it covers the path-change row, not same-route navigation. "Session end"
  **simulates** the session endpoint returning 403 after expiry while the secret is displayed; the
  shell then stops rendering the page. It does not click `Sign out`, so it does not prove a direct
  sign-out.
- `UI070-03` (existing): a late replacement-secret response after logout is not shown. It first
  navigates away (unmount) and **then** signs out, so on its own it proves late-response rejection
  after unmount plus logout, not clearing of a displayed secret by logout. The delayed-rotation
  `UI070-03` covers a late response after history navigation (different pathname).

Not covered: clicking `Sign out` while the secret dialog is displayed (the modal dialog makes the
control inert), so clearing of a displayed secret by an explicit sign-out is not directly tested; the
shell's sign-out path removes the outlet (`signingOut`), which is covered only indirectly through the
unmount tests above. A real same-route history stack at page level is likewise not tested.

## 9. D2b adoption: VirtualMappingsPage, RoleDialog, ManagedPolicies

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
| Identity/one-time credential material | Not touched in D2b (D2a; split in D3, section 10) |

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

## 10. D3: IdentitiesPage split into workflow and presentation units

`IdentitiesPage.tsx` (283 lines, one component) is now composition only. Behavior, requests,
copy, roles/labels and CSS are unchanged; no change under `src/features/lifecycle/`.

| File | Owns |
| --- | --- |
| `IdentitiesPage.tsx` | Reads the URL view/readiness params, wires the hooks, renders. Passes the one-time material only to `EphemeralCredentials` |
| `use-identity-workflow.ts` | Dialog state, `dismiss()`, create/rotate/update/delete requests, `useOneTimeCredential` (owns the one state slot that holds the material), `acknowledgeCredentials`, the semantic navigation layout effect |
| `use-identity-cleanup.ts` | Bulk-cleanup selection, result and confirmation; runs on the page's shared mutation (`mutation` is created by the page and passed to both hooks) |
| `use-identity-data.ts` | Read-only queries and cursor history; no mutation, secret or dialog state |
| `use-backend-choice.ts` | Selected default backend and the submit-able options |
| `identity-view.ts` | `Identity`/`IdentityAction` types, dependency count text |
| `IdentityTable.tsx`, `IdentityCleanup.tsx`, `IdentityDialogs.tsx` | Presentation only (props in, callbacks out) |

Secret ownership after the split: the material is returned by the workflow as `oneTime` and is
rendered only by `EphemeralCredentials`. No presentation component, `use-identity-data`,
`use-identity-cleanup` or `use-backend-choice` receives it. It is not placed in props of the
dialogs, context, refs, query data, URLs, storage, logs or errors. What the code guarantees is
ownership and lifetime of that state slot: the page does not copy the material into any other
state, and the slot is emptied at the boundaries listed above. This says nothing about other
references the runtime may hold for a moment (the completion closure, the rendered element tree
or the response object) and nothing about erasing memory; neither is claimed or tested.

Clearing semantics (unchanged; do not read all of them as synchronous DOM clearing):
only acknowledgement clears the DOM synchronously (`flushSync`); a plain cancel or any other
`dismiss()` invalidates the token immediately and the DOM clears with the commit; a same-route
semantic change clears before paint (layout effect, now inside `useIdentityWorkflow`, which calls
the cleanup reset and then `dismiss()` exactly as before); unmount discards component state; a late
response is not accepted (mutation generation, then token).

Evidence per item after the split (all existing tests unchanged and green):

| Item | Page-level (`IdentitiesPage.lifecycle.test.tsx`, mocked router/API) | Hook-level only | Not covered |
| --- | --- | --- | --- |
| Acknowledge clears synchronously | rotate; virtual-mapping create (secret absent when `navigate` runs); e2e `UI070-01/02` | `use-one-time-credential.test.tsx` | |
| Same-route semantic change clears before paint | rotate, via mock `useSearchParams`; closes the bulk confirmation | | Real history stack (push/back/forward) |
| Late response after cancel/unmount/filter/page/other dialog | create, rotate (late create after Next page added for #40 criterion 9) | token admission in `use-one-time-credential.test.tsx` | |
| A -> B -> A newer attempt, create | page-level: a response from an attempt that was dismissed (view select `dismiss()`) is rejected and the newer attempt's result stays | | Real history; the semantic navigation key is not changed (the router is a mock, `setSearchParams` does not alter the params) |
| A -> B -> A newer attempt, rotate | page-level (added in D3), same mechanism and same limits as create: only "after dismiss, a stale result is rejected" | | Same as create |
| A -> B -> A newer attempt, replace | page-level (added for #40 criterion 9), same mechanism and same limits as create | | Same as create |
| A stale failure entering a newer dialog | page-level, existing test "does not report a stale failure into a newer dialog" | | |
| Session end / sign-out | unmount only (not a logout) | | Shell-level sign-out is outside this page |
| Layout-effect timing (cleared before paint) | indirectly: material absent after the router rerender; not a paint measurement | | Actual paint timing |

### Lifecycle x scenario matrix (#40 acceptance criterion 9)

Each cell names the test that is the evidence. **H** = hook-level (`src/features/lifecycle/*.test.*`),
**P** = page-level (page rendered with mocked API, mocked or in-memory router, synthetic
non-sensitive values), **n/a** = the scenario does not exist for that lifecycle (reason given),
**not covered** = applies but has no test (reason given). Tests marked *(new)* were added for this
matrix; every other test predates it and is unchanged.

Files: RM `use-reviewed-mutation.test.tsx`, OTC `use-one-time-credential.test.tsx`,
CH `use-cursor-history.test.tsx`, MS `mutation-state.test.ts`, BP `BackendsPage.test.tsx`,
VM `VirtualMappingsPage.test.tsx`, RD `RoleDialog.test.tsx`, MP `ManagedPolicies.test.tsx`,
IL `IdentitiesPage.lifecycle.test.tsx`, IP `IdentitiesPage.test.tsx`.

Shared n/a reasons:
- **[locked]** Cancel, Close, Back and the other row actions are disabled while a request is pending
  (`Modal`/`DestructiveDialog` `pending`), so a user cannot cancel or switch to B during an in-flight
  write; only unmount (and, on IdentitiesPage, a same-route semantic change) can interrupt it.
- **[no-conflict]** The lifecycle has no conflict state: it admits or drops a value; conflict
  handling belongs to the mutation that produced it.
- **[read-only]** A cursor is a read-only list position: no write, so no conflict state exists.
  (Retry is not n/a for the lists: a failed page is retried through its query with the same cursor.
  Only the pure cursor hook has nothing to retry, because it makes no request.)
- **[no-key]** The list has no filter, so no `resetKey` exists and A -> B -> A cannot be expressed.
- **[pure]** `transitionMutation` is a pure function: it holds no lifetime and no request identity;
  unmount, input change and generations live in `useReviewedMutation` (RM row).

| Lifecycle | Success | Rejection | Conflict / stale | Retry | Cancellation | Unmount | Input change | A -> B -> A | Late completion |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Reviewed mutation | H RM "submits the reviewed snapshot, applies success once, then returns to idle" | H RM "keeps the review after an ordinary rejection and allows retry" | H RM "moves to stale on conflict…", "stays stale with the new error when recovery fails" | H RM "exposes pending, rejects a concurrent submit, and clears the error on retry" | H RM "drops a late success after reset (cancellation)…" | H RM "drops a late completion after unmount without throwing" | H RM "cancels and resets when the input key changes, including A -> B -> A" | H RM "does not let an old request complete a new one (A -> B -> A superseding)" | H RM "drops a late rejection and late conflict after reset"; prepare: "drops a late preparation after reset, input change (A -> B -> A) and unmount" |
| One-time credential | H OTC "stores material from the current token" | H OTC "stores nothing for a rejected attempt and admits only the retry token" *(new)* | n/a [no-conflict] | H OTC same *(new)*; "a newer begin supersedes an older token" | H OTC "clear removes material and cancels outstanding tokens" | H OTC "drops a late completion after unmount" | n/a at hook: no input key; callers call `clear()` at their boundary (page rows) | H OTC "drops a late completion after cancellation then A -> B -> A reuse" | H OTC same; "does not accept a token twice after material was replaced by clear" |
| Cursor history | H CH "advances only to the server-supplied cursor and walks back one page at a time" | H CH "refuses a cursor that repeats the current or an earlier page (loop)", "bounds history depth" | n/a [read-only] | n/a at hook: it makes no request (page rows cover list retry) | H CH "reset returns to the first page" | H CH "does not survive unmount: a remounted list starts on the first page" *(new)* | H CH "resets when the filter key changes, including A -> B -> A, never reusing old cursors" | H CH same | n/a at hook: synchronous, holds cursors only and no response; page-level in MP |
| Mutation-state model | H MS "moves idle -> reviewed -> pending -> idle on success" | H MS "keeps the review on an ordinary failure so retry is possible", "drops the review on failure only when asked" | H MS "conflict drops the review and carries no pending flag" | H MS "keeps the review on an ordinary failure…", "recovers from stale…" | H MS "reset always returns to idle" | n/a [pure] | n/a [pure] | n/a [pure] | H MS "ignores completions that arrive when not pending" |
| BackendsPage, reviewed mutation | P BP "creates a backend, invalidates queries, and closes the form" | P BP "keeps the create form open and reports API failures" | P BP "requires reload after a 409…", "stays on the stale dialog with the reload error…" | P BP "reports a failed delete and succeeds when the user retries", "keeps the impact review after a failed update and retries…" | P BP "cancelling the impact review sends nothing and a reopened edit starts without the review" *(new)*; in flight: n/a [locked], BP "ignores a second confirmation while the update is pending" | P BP "does not apply a late completion after the page unmounted" | P BP "saves the input changed after Back, not the earlier review" *(new)* (no `inputKey`; Back discards the review) | P BP "switching from one backend action to another (A -> B -> A) discards the previous error"; in flight: n/a [locked] | P BP unmount test; after cancel or B: n/a [locked] |
| VirtualMappingsPage, reviewed mutation | P VM "reviews and creates a mapping with a reviewed backend revision" | P VM "keeps the form open when backend review fails", "shows a rejected load and recovers by opening again" | P VM "requires authoritative reload after a stale mapping edit", "offers only Cancel and Reload while stale…" | P VM "retries mapping creation without recreating or deleting the identity", "reports a stale delete and succeeds after reopening…" | P VM "persists the reviewed input…, and Back discards the review and error"; stale-delete test (Cancel, reopen) | P VM "never applies a save that completes after the page unmounts…" | P VM "saves the value changed after Back, not the earlier review (input change)" *(new)*; no `inputKey` | P VM "keeps only the latest opened mapping through A -> B -> A with late older responses" | P VM same; unmount test |
| VirtualMappingsPage, cursor history | P VM "renders loading, retryable error, data, and pagination states" | P VM "does not advance to an empty or repeated cursor", "refuses a cursor the server repeats for the displayed page…" *(new)* | n/a [read-only] | P VM "retries a failed page through its query and keeps the cursor of that page" *(new)* (mocked `useQuery`: proves Retry calls `refetch` of the current cursor's query and the cursor stays; not the network retry); page-1 Retry in "renders loading, retryable error…" | P VM "returns to the first page after a successful save and not after a failed one" | H only (CH) | P VM save test (reset); no filter | n/a [no-key] | not covered at page level: the test mocks `useQuery`, so a response for an earlier cursor cannot arrive late; same mechanism as MP |
| RoleDialog, reviewed mutation | P RD "reviews and creates a role from controlled form state", "sends one request while a save is pending…, then closes once on success" | P RD "reviews a duration change and keeps the dialog open after mutation failure" | P RD "refreshes locally owned role details after a mutation conflict", "stays pending through conflict recovery…", "reports when the role changed but the refresh failed" | P RD "requires a new review after a failed save and does not resend the old review" | P RD "Back discards the review without a request, and an input changed afterwards is reviewed and saved" *(new)*; in flight: n/a [locked] | P RD "does not report a late save success or conflict recovery after unmount", "discards a late review after unmount…" | P RD same *(new)* | P RD "does not let a late save from a closed dialog reach a reopened one (A -> B -> A across unmount)" *(new)*: settings save in flight, close, open another action, reopen settings, release the save. Within one mounted dialog A -> B is not reachable (operation and role are fixed props) | P RD unmount tests; "does not re-read the role after a conflict when the dialog was closed during cache invalidation" |
| RoleDialog, cursor history (policy options) | P RD "pages policy options and persists a reviewed attachment" | H only (CH) | n/a [read-only] | NOT COVERED at page level (policy-option query retry has no test) | H only (CH) | H only (CH) | H only (CH) | n/a [no-key] | n/a at hook; not covered at page level (mocked `useQuery`) |
| ManagedPolicies, reviewed mutation | P MP "validates and creates a policy through the review step", "loads detail and completes reviewed deletion" | P MP "drops the review after a failed save…", "shows server validation findings and keeps the draft in edit mode" | P MP "flags a conflict as stale, keeps the draft, retries the review…" | P MP same | P MP "cancels an in-flight validation on every input change…" (`changeDraft` is this page's cancel path); "shows reviewed deletion impact, goes back…" | P MP "does not apply a save that completes after unmount" | P MP "cancels an in-flight validation…", "requires revalidation after a managed create draft changes during validation", "discards a delayed managed edit validation after the document changes" | P MP "cancels an in-flight validation on every input change (A -> B -> A)…" | P MP same; unmount test |
| ManagedPolicies, cursor history | P MP "advances only with the server cursor, clears the cleanup selection, and returns to page one after a create" | P MP same (Next disabled without a server cursor) | n/a [read-only] | P MP "retries a failed second page with the same cursor and stays on that page" *(new)*; real `QueryClient` | P MP same (reset after create) | H only (CH) | P MP same; no filter | n/a [no-key] | P MP "cancels the in-flight second-page request when a create returns the list to page one, and ignores its trailing response" *(new)*, real `QueryClient`. Proven path only: the exact `after_id` request is in flight, leaving page 2 aborts the `AbortSignal` it consumed and the query goes idle, then the response that still arrives is neither cached nor shown. NOT covered: a late response for a request that was not cancelled (for example a page still observed elsewhere) |
| IdentitiesPage, reviewed mutation (shared with bulk cleanup) | P IP "creates an identity…", "renders data, opens details, and deletes the selected identity" | P IL "keeps the dialog open with a fixed error after a failed write and allows a retry" | n/a: every request on this page passes `isConflict: () => false`; a 409 is an ordinary failure and no stale state exists | P IL same; "clears the previous error as soon as a retry begins"; IP indeterminate-recovery tests | P IL "drops a late creation response after cancel" | P IL "does not apply batch cleanup results after unmount", "drops a late rotation response after unmount" | P IL "does not apply a late failure from before the navigation to the new view", "closes an open bulk-delete confirmation…" | P IL "does not report a stale failure into a newer dialog (A -> B -> A)", "discards a superseded batch cleanup result…" | P IL "does not accept a late result issued before the navigation, but accepts a new attempt after it"; "still invalidates control data when a delete that reached the server completes after the dialog was left" |
| IdentitiesPage, one-time credential | P IL "removes a rotated secret synchronously on acknowledgement"; IP "creates a server-generated virtual identity…" | P IL "does not reveal an earlier secret when the later request fails with the secret in the response" | n/a [no-conflict] (and see the row above) | P IP "recovers an indeterminate rotation by explicitly rotating the same identity again" | P IL "drops a late creation response after cancel", "clears a displayed secret when another dialog is opened" | P IL "removes the displayed secret when the page unmounts…", late rotation/creation "after unmount" | P IL "clears displayed material when the view filter changes through router state", "…when the readiness deep link changes" | P IL create, rotate, and "does not let a superseded replacement response replace the newer attempt (A -> B -> A)" *(new)* | P IL "drops a late rotation response after %s" (unmount, filter, other dialog, page), "drops a late creation response after %s" (unmount, filter, cancel), "drops a late creation response after page navigation" *(new)* |
| IdentitiesPage, cursor history | P IP "moves through server-backed identity pages and resets the cursor when filtering" | P IL "refuses a repeated server cursor instead of looping", "never requests pages the user did not navigate to" | n/a [read-only] | P IL "retries a failed page through its query and keeps the cursor of that page" *(new)* (mocked `useQuery`, same limit as VM) | P IL "returns to the first page when the view filter changes through the URL" | H only (CH) | P IL same | P IL same (all -> direct -> all) | not covered at page level (mocked `useQuery`); see MP |

`backend-selector.tsx` also uses `useCursorHistory`; its tests ("pages forward and back using only
server cursors", "disables Next when the server repeats an already visited cursor…") cover success
and rejection only, and it is outside the five pages audited here.

What this matrix does not prove:
- **Hook-level only.** Unmount of every cursor history, and every cursor cell marked "H only", rests on
  CH; RoleDialog's policy cursor has page evidence for success only and its retry is not covered.
  Page-level late completion of a cursor page exists only for ManagedPolicies (real `QueryClient`),
  and only for the cancelled-request path; VirtualMappings, RoleDialog and IdentitiesPage mock
  `useQuery`, so their late-page cells are not covered, and their retry cells prove `refetch` wiring
  for the current cursor, not a network retry.
- **Criterion 9 status.** The cells marked "H only", NOT COVERED or "not covered" are gaps, not
  passes. With them, this matrix does not by itself show page-level coverage of every scenario for
  every adopting page; it shows hook-level coverage of every applicable scenario plus the page-level
  cells listed.
- **Router.** IdentitiesPage tests mock `useSearchParams`; VirtualMappings uses `MemoryRouter` without
  navigation. Neither is a real same-route history stack (push/back/forward); the e2e suite is the
  only browser evidence and is not a matrix of these scenarios.
- **Timing per boundary** (asserted state, not paint): only acknowledgement clears the DOM
  synchronously (`flushSync`); a plain cancel invalidates the token immediately and the DOM clears
  with the commit; a same-route semantic change clears before paint (layout effect; tests observe
  the DOM after the rerender, not paint); unmount discards component state; a late response is not
  accepted (generation, then token). A late cursor page may still land in its own query-cache entry;
  the matrix only shows that it is not displayed under another cursor.
