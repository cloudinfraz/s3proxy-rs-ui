# Data model: Bulk cleanup

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

These are UI view-model entities. No persisted data and no API schema is added by Phase 1. Field names refer to the pinned contract (`contracts/admin-openapi.json`) where they come from it.

## Contract types used (read-only, pinned)

| Contract schema | Fields used | Source operation |
|---|---|---|
| `AdminPolicySummary` | `id`, `name`, `deletable`, `built_in`, `credential_attachment_count`, `role_attachment_count` | `listAdminPolicies` (page), `getAdminPolicy` (`.policy`) |
| `AdminPolicyPage` | `items`, `next_after_id`, `max_page_size` | `listAdminPolicies` |
| `AdminPolicyDetail` | `policy`, `impact_token` | `getAdminPolicy` |
| `IdentityProjection` | `credential_id`, `s3_access_key`, `access_mode`, `virtual_bucket_count`, `policy_attachment_count` | `listIdentityProjectionPage` (page), `getIdentityProjection` |
| `IdentityProjectionPage` | `items`, `next_after_id` | `listIdentityProjectionPage` |

## Entities

### CleanupCandidate
- Policy: a row with `deletable && credential_attachment_count === 0 && role_attachment_count === 0` (MNC-P2). Key: `id`.
- Identity: a row with `access_mode === 'virtual'` and (`virtual_bucket_count === 0` or it is the readiness identity), deduplicated by `credential_id` (MNC-I2). Key: `s3_access_key`.
- Derived on every render from the loaded page; never cached across pages.

### PageScopeSummary (FR-010, FR-011, FR-015)
| Field | Policies | Identities |
|---|---|---|
| `rowCount` | `items.length` | `items.length` |
| `candidateCount` | candidates on page | candidates on page, including an off-page readiness identity |
| `attachedCount` | rows with `credential_attachment_count > 0 \|\| role_attachment_count > 0` | — |
| `identityAttachedCount` | rows with `credential_attachment_count > 0` | — |
| `roleAttachedCount` | rows with `role_attachment_count > 0` | — |
| `builtInCount` | rows with `!deletable` | — |
| `hasMorePages` | `next_after_id !== null` | `next_after_id !== null` |
| `limit` | `batchOperationLimit` | `batchOperationLimit` |

Validation: present only after the page loaded successfully; every count labelled "on this page". `attachedCount` and `builtInCount` can overlap (a built-in policy may be attached); the wording must not present them as a partition unless computed as one (see spec Q2).

### Selection
- Set of candidate keys, size ≤ `limit`.
- Transitions: `select-batch` replaces with the first `limit` candidates; `toggle` adds (if size < limit, else emits `limitReached`) or removes; `clear` on navigation/view change; after a run becomes failed + indeterminate + changed-since-review keys.
- Derived `selected` = candidates on the current page whose key is in the set (MNC-P6, P12).

### ReviewedImpact
- Policy: zero attachments (display) and, per item at run time, the `impact_token` from the fresh `getAdminPolicy` (existing).
- Identity (new, FR-040): `{ access_mode, virtual_bucket_count, policy_attachment_count }` captured from the row shown in the confirmation; compared with `getIdentityProjection` at run time.

### Run and ItemOutcome
- `Run`: `{ total: N, completed: k, outcomes[] }`; sequential; `k` advances per item (FR-030).
- `ItemOutcome`: `deleted` | `already-gone` (counted as deleted) | `changed-since-review` (no delete sent) | `failed` (HTTP response other than not-found) | `needs-verification` (`transport`, `timeout`, `invalid-response`).
- Mapping to the existing result text: deleted = deleted + already-gone; failed = failed + changed-since-review; need verification = needs-verification (keeps MNC-P10/I8 text).

State diagram per item:

```text
queued -> rechecking -> (not candidate / changed) -> changed-since-review
                    -> (404)                      -> already-gone
                    -> (ok) -> deleting -> 2xx    -> deleted
                                        -> 404    -> already-gone
                                        -> 4xx/5xx-> failed
                                        -> transport/timeout/invalid -> needs-verification
```

### ServerCandidateCount (Phase 2, BACKEND-REQUIRED)
- `{ count: integer ≥ 0, evaluatedAt: date-time }` from a new operation (proposal only). Absent or failed → feature hidden.
