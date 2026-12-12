# Successful JSON response budgets

`requestTransport` (`src/api/client.ts`) reads every successful JSON body through a bounded stream
before `JSON.parse`; `response.json()` is not used. The budget is selected per operation from the
generated `operationMetadata[...].responseBudget` (emitted by `scripts/api/generate-operations.mjs`).
Callers pass only a budget class (`'object'` or `'document'`), never a byte count, and
`invokeOperation` always supplies the generated class.

| Class | Limit | Applies to |
| --- | --- | --- |
| `object` | 2 MiB (2,097,152 bytes) | Ordinary objects and bounded pages. Contract pages are capped at 1000 items (most at 100-500) of small summary records. |
| `document` | 8 MiB (8,388,608 bytes) | Operations whose 2xx schema can reach arbitrary JSON (`JsonValue`: policy, bucket-policy, trust and audit-detail documents) or `OpenApiDocument`, including lists of such records (for example 200 policies per page at roughly 40 KiB each). |

An operation is `document` only when the generator finds `JsonValue` or `OpenApiDocument`
reachable from a successful response schema; anything else is `object`. Changing a budget is a
reviewed code change to `responseBudgetBytes` and this page.

## Behavior

- A valid `Content-Length` above the budget is rejected before any body byte is read; the body is canceled.
- Bodies without a usable length are read chunk by chunk; the stream is canceled and rejected as soon as the running total exceeds the budget. A lying `Content-Length` does not bypass this.
- A payload of exactly the budget is accepted and proceeds to generated runtime validation; one byte more is rejected.
- Oversized, malformed, or non-JSON successful bodies all produce the same sanitized `502` `invalid-response` error ("The control service returned an invalid response."), which never includes response content.
- Caller cancellation and the 30-second request timeout abort stalled body reads (the stream is canceled), surfacing as the caller's abort reason and a `408` timeout error respectively.
- Error (non-2xx) bodies keep their separate 16 KiB bound.
