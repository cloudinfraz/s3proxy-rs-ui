# UI behavior contract: Bulk cleanup (Phase 1, UI-ONLY)

**Feature**: [../spec.md](../spec.md)

This file is the interface the operator sees and the request sequence the UI sends. It uses only operations declared in the pinned `contracts/admin-openapi.json`. It is not an API contract and does not change `contracts/`.

## Operations used (all declared in the pinned contract)

| Operation | Use | New use? |
|---|---|---|
| `listAdminPolicies` `limit=100`, `after_id` | Policies page | No |
| `getAdminPolicy` | Per-item recheck before delete | No |
| `deleteReviewedAdminPolicy` `{ expected_impact_token }` | Per-item delete | No |
| `listIdentityProjectionPage` `limit=100`, `after_id`, `access_mode` | Identities page | No |
| `getIdentityProjection` | Off-page readiness identity (existing); **per-item recheck before delete (new, FR-040)** | New call site |
| `deleteCredential` | Per-item delete | No |

No other operation or parameter is used (FR-005).

## Request sequence per confirmed run

Policies (unchanged): for each selected id in selection order: `getAdminPolicy(id)` → if still candidate, `deleteReviewedAdminPolicy(id, token)`; else no delete. Then one control-query invalidation.

Identities (new recheck): for each selected access key in selection order: `getIdentityProjection(credential_id)` → if same access key, virtual, and counts equal reviewed counts, `deleteCredential(access_key)`; if 404, count as deleted with no delete; else no delete. Then one control-query invalidation.

Maximum per run: `batchOperationLimit` items, ≤ 2 requests each, sequential.

## Visible text contract (new strings; exact wording subject to owner Q2)

| Where | Condition | Text (template) |
|---|---|---|
| Policies summary | page loaded | `On this page: {X} of {Y} policies can be deleted. Not deletable: {K} attached ({A} to identities, {R} to roles; a policy can be attached to both), {B} built in.` |
| Identities summary | All view, page loaded | `On this page: {X} of {Y} identities are cleanup candidates.` |
| Limit | candidates > 0 | `You can delete up to {limit} per run.` |
| Partial select | after select, candidates > limit | `{limit} of {X} candidates on this page selected. Delete these, then select the next batch.` |
| Refused toggle | toggle at limit | `Selection limit of {limit} reached.` |
| More pages | `next_after_id` non-null | `Other pages may contain more candidates; use Next page.` |
| Progress (Q3) | run pending | `Deleting {k} of {N}…` |
| Verify guidance | result has needs-verification items | `Refresh and check items that need verification before retrying them.` |
| Changed since review | identity recheck mismatch | `{access key}: changed since review, not deleted` (in the existing failure list) |

Unchanged strings (MNC): dialog titles, descriptions, confirm labels, impact lines, button labels, result summary, failure list wording.

## Accessibility contract

- Summary, limit, refused-toggle, and progress texts are polite status messages separate from the existing result status (`role="status"`).
- Limit texts are referenced by `aria-describedby` on the select button.
- Checkboxes keep their labels `Select {name} for cleanup`.
- Focus returns to the invoking control after the confirmation closes.
