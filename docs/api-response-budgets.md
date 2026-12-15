# Successful JSON response budgets

`requestTransport` (`src/api/client.ts`) reads every successful JSON body through a bounded stream
before `JSON.parse`; `response.json()` is not used. The budget is selected per operation from the
generated `operationMetadata[...].responseBudget` (emitted by `scripts/api/generate-operations.mjs`).
Callers pass only a budget class (`'object'` or `'document'`), never a byte count, and
`invokeOperation` always supplies the generated class. `responseBudgetBytes` is frozen, and an
any invalid class (unknown or non-string value, `undefined`/`null`, or an inherited key such as `constructor`, `toString` or `__proto__`) is resolved with an own-property check and falls back to the smaller `object` budget (fail closed).

| Class | Limit | Applies to |
| --- | --- | --- |
| `object` | 2 MiB (2,097,152 bytes) | Operations whose success schema cannot reach arbitrary JSON. |
| `document` | 8 MiB (8,388,608 bytes) | Operations whose success schema can reach `JsonValue` (policy, bucket-policy, trust, audit-detail documents) or `OpenApiDocument`. |

An operation is `document` only when the generator finds one of those schemas reachable from a
successful response schema; everything else is `object`. Changing a budget is a reviewed code change
to `responseBudgetBytes` and this page.

## What is proven, estimated, and a compatibility limit

The OpenAPI contract bounds item *counts* in places but, apart from a few simulation inputs, declares
no `maxLength` on response strings. The budgets are therefore **client-side compatibility limits**, not
values derived from a proven server maximum.

### Proven by the contract

- `listAdminPolicies` (`GET /admin/ui/policies`, the only policy list used by the UI): `limit` is
  `1..200` (default 100) and `max_page_size` is the constant 200, so a page has at most 200 items. The
  UI always requests `limit=100`. `AdminPolicySummary` has no `document` field.
- All `AdminPolicySummary` fields except `name` and `description` are fixed-size (UUID, date-time,
  booleans, integers).

### Not proven (estimates)

- Byte size of `AdminPolicySummary.description`: no `maxLength` in the response contract (stored
  descriptions created before the 1000-character write limit may be longer). `name` is bounded by
  the contract (`^[a-zA-Z0-9_.-]{1,128}$`, at most 128 bytes). Fixed fields cost roughly 300 bytes
  per item.
- Given the 2 MiB budget, the supported range for a normal `listAdminPolicies` page is therefore:
  - requested 100-item page: about 20 KiB per item on average (mostly description, JSON-escaped);
  - maximum 200-item page: about 10 KiB per item.
  This range is verified at the exact boundary by `src/features/policies/ManagedPolicies.budget.test.tsx`
  and is a compatibility limit: a page above it is rejected, not truncated.
- Page sizes of other lists (identities, roles, mappings, audit) are likewise count-bounded only.

### Explicit compatibility limit: legacy `listPolicies`

`GET /admin/policies` (`listPolicies`) is **not paginated**: it takes no `limit`/`after_id` and returns
`{ count, items }` with every policy including its full `document`. There is no proven upper bound on
item count or document size, so the 8 MiB `document` budget is an explicit compatibility limit, not a
derived figure. A deployment whose complete policy list exceeds 8 MiB fails this call with the
sanitized invalid-response error. This client has no production route that calls it
(`ResourcePage` and `controlQueries.policies` are only referenced by tests), so the limit currently
affects no shipped screen. Options if it must be supported are listed in the PR description for the
owner; nothing in the API contract was changed here.

## Over-limit behavior

An oversized page, malformed JSON, or a non-JSON success body all produce the same sanitized `502`
`invalid-response` error ("The control service returned an invalid response."). It never includes
response content. For the managed-policy list the user sees that message in an error banner with a
Retry button; no partial rows are shown. Retrying the same page fails identically until the data
shrinks, because the limit is deterministic. Mutations treat it as an indeterminate outcome, as for
other invalid responses.

## Behavior

- A valid `Content-Length` above the budget is rejected before any body byte is read; the body is canceled.
- Without a usable length, bytes are counted as they stream and the stream is canceled and rejected as soon as the total exceeds the budget. A lying `Content-Length` does not bypass this. Counting is on decoded bytes, so compressed (`Content-Encoding`) bodies cannot expand past the budget.
- A payload of exactly the budget is accepted and proceeds to generated runtime validation; one byte more is rejected.
- Caller cancellation and the 30-second request timeout abort stalled body reads, surfacing as the caller's abort reason and a `408` timeout error.
- Error (non-2xx) bodies keep their separate 16 KiB bound.

## Reader lifecycle and retained items

- Every exit path that does not read to completion cancels the reader/body (overflow, declared
  oversize, abort, timeout, read failure). Cancel is fire-and-forget so a source whose `cancel()` never
  settles cannot delay the rejection, abort, or timeout error. A body read to completion needs no
  release; the stream is closed.
- **The byte cap is not a heap limit.** It bounds how many response bytes are accepted before parsing,
  and nothing more. Memory use while a body below the cap is buffered, decoded and parsed has not been
  measured here and is not bounded or estimated by this change; it is some multiple of the body size
  that depends on the engine and the JSON shape. Browser heap usage is out of scope of this guarantee.
- Retained, not changed: the body is fully buffered (chunks, then concatenated bytes, then decoded
  text, then the parsed value) because it must be parsed as a whole; invalid UTF-8 is replaced rather
  than rejected (same as `response.json()`); `JSON.parse` CPU time within the budget is not separately
  bounded; the budget values are not runtime-configurable by design.
