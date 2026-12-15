# Testing guide

This is the single reference for how the UI is tested. For the Playwright
suite layout and per-suite behavior see [e2e/README.md](../e2e/README.md); for
the AKS Jobs see [deployment.md](deployment.md#in-cluster-deployed-ui-test-job).

## Quick reference

| Goal | Command |
| --- | --- |
| Full local gate (what a PR should pass) | `make check` |
| Lint | `npm run lint` |
| Unit and component tests | `npm test` |
| Unit tests with coverage and thresholds | `npm run test:coverage` |
| Deploy script and manifest tests | `npm run test:deploy` |
| Release script tests | `npm run test:release` |
| API generator tests | `npm run test:api` |
| Build (generate API, `tsc -b`, `vite build`) | `npm run build` |
| Mocked browser suite | `npm run test:e2e` |
| Accessibility (axe) | `npm run test:e2e:a11y` |
| Firefox/WebKit smoke | `npm run test:e2e:cross-browser` |
| Firefox/WebKit smoke in a container | `npm run test:e2e:cross-browser:container` |
| Live suite (destructive) | `UI_E2E_DISPOSABLE=1 npm run test:e2e:live` |
| Deployed checks (non-mutating) | `DEPLOYED_UI_BASE_URL=<url> npm run test:e2e:deployed` |
| In-cluster anonymous Job | `make aks-ui-test-job` |
| In-cluster credential-bearing Job | `make aks-ui-live-test-job` (approval required) |

## Prerequisites

- Node.js **24.18.0** and npm **11.16.0** (`.node-version`, `engines` in
  `package.json`).
- Dependencies installed exactly as CI does:
  `npm ci --ignore-scripts --registry=https://registry.npmjs.org/`
  (`make install` runs the same command).
- Browser tests run against the **built** app (`vite preview`), so run
  `npm run build` first and again after source changes.
- Playwright engines, once per machine:
  `npx playwright install --with-deps chromium firefox webkit`. This downloads
  browser binaries and may need elevated privileges for system packages.
  CI's validate job installs only Chromium; the browser-quality job installs all
  three.
- Docker, for `make check` and the container cross-browser fallback.

## Test layers

### Unit and component tests (Vitest)

`npm test` runs `vitest run src`: `*.test.ts(x)` files next to the code under
`src/`, using jsdom and Testing Library. They cover API client and generated
operations behavior, response validation and budgets, query keys, feature
state and components, and contract checks such as
`src/api/ui-proxy-contract.test.ts` (every `/admin/ui/` path in the OpenAPI
contract is proxied by `vite.config.ts`) and `src/api/architecture.test.ts`.

```bash
npx vitest run src/api/client.test.ts        # one file
npx vitest run src -t "part of a test name"  # by name
```

**Coverage.** `npm run test:coverage` (used by `scripts/release/validate-source.sh`,
and therefore by `make check` and CI) enforces 75% statements, branches,
functions, and lines over `src/**/*.{ts,tsx}`, excluding tests, `src/api/schema.d.ts`,
and `src/api/generated/**`. The thresholds are in `vite.config.ts`. Never lower
them or widen the exclusions to make a change pass; add tests instead.

### Script tests (Node test runner)

- **Deploy**: `npm run test:deploy` runs `node --test scripts/deploy/*.test.mjs`
  and `scripts/deploy/render-ui-manifest.test.sh`. It covers the manifest
  renderer, health probes, the runtime/digest verifier, the AKS Job wrappers
  (including the live-Job interlocks, the live profile selection, and the exact
  default and cleanup-smoke pass gates, run against a stubbed `kubectl`), and workflow
  security rules.
- **Release**: `npm run test:release` runs `node --test scripts/release/*.test.mjs`:
  release preparation and source verification, the validation scripts, and
  `browser-quality.test.mjs`, which asserts that the Playwright configs and CI
  keep their fixed scope, retry-free settings, artifact policy, and no axe rule exclusions.
  `live-profile.test.mjs` lists the live suite per profile (no test runs) and checks
  the cleanup spec's output, deadline, and ownership rules at source level.
- **API generator**: `npm run test:api` runs `node --test scripts/api/*.test.mjs`
  (not part of `npm test`; part of `scripts/release/validate-source.sh`, so `make check` and CI run it).

```bash
node --test scripts/deploy/health-probes.test.mjs   # one script test file
```

### Mocked browser suite (Playwright)

`npm run test:e2e` drives the built app in **desktop Chromium** (`chromium`) and
**mobile Chromium** (`mobile-chromium`, Pixel 7) against synthetic, mocked
same-origin APIs (`e2e/mocked/`). It covers navigation, responsive layout, API
contract rejection, health recovery, credential lifecycles, stale-response
rejection, and bounded pagination. It is the full regression matrix. Passing it
does **not** prove compatibility with a live backend.

```bash
npm run build
npm run test:e2e -- --project=chromium                 # one project
npm run test:e2e -- e2e/mocked/roles.spec.ts           # one file
npm run test:e2e -- -g "part of a test title"          # by title
```

The browser-security specs also scan web storage, rendered text, the page URL, console output, and request URLs
and bodies for secret markers. `browser-security-mutation.spec.ts` tests that
**leak detector** offline: it feeds synthetic records carrying marker strings to
the detector with no browser or app involved, proving each input category
(web storage, rendered text, page URL, console output, request URL, request body) is recognized and that only the login `api_key` field is exempt. It does not reproduce
an application leak.

### Accessibility (axe)

`npm run test:e2e:a11y` scans login, authenticated navigation, a data table, and
critical dialogs in Chromium with fixed WCAG 2.0/2.1 A and AA tags, one worker,
no retries. Do not add axe rule exclusions; fix the rendered problem, or
document a narrowly scoped, expiring exception in a separately reviewed change.

### Firefox and WebKit smoke

`npm run test:e2e:cross-browser` runs one bounded core desktop workflow
(`e2e/smoke/`) in Firefox and WebKit, one worker, no retries. Keep the full
regression matrix in Chromium; add cases here only when they extend that core
contract.

On WSL or any host where WebKit system libraries cannot be installed, use the
container fallback instead of changing host packages:

```bash
npm run test:e2e:cross-browser:container
```

It runs the same smoke suite as your user in a digest-pinned official Playwright
image (`scripts/release/run-cross-browser-container.sh`) with container
networking disabled. `make check` uses this container form.

### Live suite (destructive)

Runs real browser login/session behavior, authenticated control reads, logout
revocation, and the administrator-key lifecycle against a real backend. It may
create or revoke administrator material.

- Use only a disposable local environment: separately managed disposable
  PostgreSQL and Redis, plus a built s3proxy backend at `http://127.0.0.1:8080`
  whose database permits administrator bootstrap.
- Never point it at the dev AKS environment, a shared service, or data you must
  keep. The dev AKS cluster is exercised only through the approved
  credential-bearing AKS live Job below.

```bash
npm run build
UI_E2E_DISPOSABLE=1 npm run test:e2e:live
```

`UI_E2E_DISPOSABLE=1` is a required acknowledgement of the isolation contract.
The suite starts only Vite preview on `127.0.0.1:4174` and never starts or stops
backend services. It deletes its own administrator key; you remain responsible
for cleaning up the backend, database, cache, containers, volumes, and networks.
Details and scope limits are in [e2e/README.md](../e2e/README.md#live-suite).

### Deployed checks

`npm run test:e2e:deployed` runs the non-mutating `e2e/deployed/` checks against
the URL in `DEPLOYED_UI_BASE_URL` (required): base path, assets, security headers,
route isolation, and the pinned OpenAPI checksum.

### In-cluster anonymous Job

`make aks-ui-test-job` schedules a short-lived Job beside the deployed UI that
checks health endpoints, headers, asset and pagination markers, anonymous `403`s,
the served OpenAPI checksum, and S3/metrics route isolation. It needs no
credential. It is an HTTP/runtime contract test, not a browser test. Prerequisites,
options, and evidence output are in
[deployment.md](deployment.md#in-cluster-deployed-ui-test-job).

### Credential-bearing AKS live Job

`make aks-ui-live-test-job` runs the live Playwright suite inside an approved dev AKS
cluster using the image built from `Dockerfile.live`. By default it runs only
`UI068-LIVE` and `UI078-LIVE` on desktop and mobile viewports (the wrapper requires
exactly four passes). The backend-orchestrated `UI077-LIVE` scenario (policy changes
with S3 allow/deny assertions) is excluded unless `UI_E2E_BACKEND_COORDINATED=1`,
which the wrapper does not set. It is separate from the
anonymous Job and never part of `make check`. Interlocks enforced by
`scripts/deploy/test-ui-aks-live-job.sh`: the approval phrase, an exact cluster
UID and kube context, an immutable image digest, a run-owned Secret holding a temporary
administrator key, revocation on the normal path, and a check that the test Job
is deleted. On failure cleanup is best effort: confirm the key is revoked and the
run-owned Secret and Jobs are gone; an exit is never proof of cleanup. **Building or publishing
the image does not authorize running it.** The approval phrase is an execution
interlock for one approved invocation, not standing authorization: never put it
in a workflow, shell profile, or persistent secret. Full procedure:
[deployment.md](deployment.md#dev-aks-live-authorization-job).

The live config accepts exactly two profiles through `UI_E2E_LIVE_PROFILE`:
`default` (the scope above; also the value when the variable is unset) and
`cleanup-smoke` (below). Any other value, including an empty one, and
`cleanup-smoke` combined with `UI_E2E_BACKEND_COORDINATED` (any value) fail closed:
the config refuses to load and the wrapper exits before any cluster command. The
wrapper forwards the validated profile and its run ID to the Job. It exposes no
grep, config, or expected-pass override.

### Cleanup smoke profile

`UI_E2E_LIVE_PROFILE=cleanup-smoke make aks-ui-live-test-job` runs only
`e2e/live/cleanup-live.spec.ts` (tests tagged `UICLEANUP-LIVE`): one scenario on the
desktop and one on the mobile viewport, one worker, no retries, trace, screenshot and
video off, output under `/tmp/s3proxy-ui-live-cleanup-results`, `preserveOutput: 'never'`.
It needs a live-test image built from a revision that contains this profile; an older
image runs the default scope instead and the wrapper rejects its log. The same
approval phrase and every interlock of the default run apply. Running it needs a
separate approval for that specific invocation, like any live run.

**Gate.** The wrapper requires exactly **two** passes (desktop, mobile), no failed,
skipped, flaky, interrupted, or not-run tests, no test of another profile in the
log, and a fixed structure: the 21 named steps plus the `CLEANUP-ledger-reconciled`
marker below exactly once per viewport, one creation intent and one stable-UUID
registration for each of the 13 fixture aliases per viewport (UUIDs unique across the
run), and one metric line per viewport, all carrying this run's ID. Every line that
mentions the profile tag must have one of these fixed forms. Missing, duplicate,
foreign, or mismatched IDs fail the run. The default profile still requires exactly
four passes, keeps its artifacts, and rejects a log that contains cleanup markers.

**Fixtures.** Each viewport keeps its own ledger of the stable UUIDs of the fixtures
it creates: at most 7 managed policies and 6 metadata-only virtual identities (managed
identity, no Azure key, no mappings, no containers, no S3 objects). One policy and one
identity are created through the visible UI; the others through the declared normal
operations. Helper calls are restricted to an allowlist of declared operations and to
ledger-registered IDs; their only list reads are the bounded first pages
(`limit=100`), never a page walk. Bulk selection is used only after proving that every
selectable candidate on the page is run-owned.

Fixture operations follow the backend contract confirmed at backend `d00ebd7`:
identities are created with `POST /admin/credentials`
`{"azure_account", "use_managed_identity": true, "access_mode": "virtual"}` and no
`s3_access_key` (the server generates an `AKIA` + 16 uppercase alphanumeric key; the
spec never invents one, and never sends `use_managed_identity: false`). Creation is an
upsert, so a returned ID that already existed before the run fails the smoke. The
stale-review race uses `PUT /admin/credentials/{access_key}` `{"enabled": false}`,
which bumps the metadata revision so the old review token gets 409. The attachment
race uses the legacy `POST /admin/credentials/{access_key}/policies`
`{"policy_name"}` (201, or 200 when already attached) and observes the result only
through `credential_attachment_count`. Helper calls use the bearer admin key, which
needs no CSRF token. The spec sends no `attachment_state` or `name_prefix` list filter
and reads no audit window.

**Isolation precondition.** Before creating anything, the first policy page and the
first identity page must each be the only page, hold room for the fixtures, and
contain **no** cleanup candidate (unattached deletable policy, virtual identity
without mappings) that this run does not own. Otherwise the smoke stops at
`PRE-isolation` with no mutation. A shared dev environment that does not meet this
needs an isolated, disposable metadata dataset first; the smoke never selects or
deletes a candidate it did not create.

**Steps per viewport** (IDs from the plan's acceptance matrix):

| Step | What is real (L) |
| --- | --- |
| `PRE-isolation` | Precondition above; helper fixtures; sentinel snapshots |
| `A14-policy-create`, `A14-identity-create` | Old create dialogs; the one-time S3 secret is acknowledged unread |
| `A1-policy-page-scope`, `A1-identity-page-scope` | "on this page" counts and categories, `Up to 20 per run`, no other-pages hint, ownership-checked bulk selection, owned sentinel left unselected |
| `A2-policy-cancel`, `A2-identity-cancel` | Cancel sends no request and returns focus to the trigger; opening the identity confirmation reads only the reviews |
| `A2-policy-refresh` | Refresh keeps valid selection and drops an owned policy removed meanwhile |
| `A2-identity-view-transition` | Direct view hides the cleanup summary; returning clears the selection |
| `A4-policy-recheck-refusal` | A run-owned attachment made while the confirmation is open: the recheck refuses it, no DELETE |
| `A8-policy-already-gone`, `A8-identity-already-gone` | Owned fixture removed through a normal reviewed delete before the recheck/review: 404, no DELETE, reported as already deleted |
| `A3-policy-reviewed-delete` | One authoritative read then at most one reviewed DELETE per policy, sequential, confirmed order, HTTP 200, token equal to the read (compared as a boolean), nothing sent for unselected policies, no page walk |
| `A5-identity-reviewed-delete` | One deletion review per selected identity, all five counts (one positive attachment count), the full freshness and STS description with the review time(s) the reviews returned, review payload at most 1 KiB, one reviewed DELETE per eligible identity in order with its own review token, HTTP 204, attachment removed |
| `A6-identity-stale-review`, `A6-identity-explicit-retry` | Ordinary update while the confirmation is open: 409, "changed since review", still present and selected, no automatic retry; an explicit retry reads a fresh review and deletes (204) |
| `A9-policy-result-focus`, `A9-identity-result-focus` | After the run, focus is on the result region or on a still-enabled `Delete selected (N)` trigger (nothing else counts); no automatic retry; bulk identity cleanup used no legacy delete, projection re-read, or dependency list |
| `A14-policy-single-delete`, `A14-identity-single-delete` | Old single-delete dialogs: cancel sends nothing, confirm deletes (policy reviewed 200, identity legacy `deleteCredential` 204) |
| `SENTINELS-unchanged` | Owned unselected sentinels are unchanged and never written by the browser |
| `CLEANUP-ledger-reconciled` | Every ledger fixture removed through normal reviewed deletes and proven absent (404) |

**Ownership and writes.** Before each create request the spec prints a creation
intent (kind, alias, and the non-secret policy name or Azure account) and, as soon as
the server confirms it, the stable UUID. The wrapper keeps both in its record, so a
lost create response or a crashed pod still leaves a recovery handle. An intent that
never resolves to a UUID cannot be proven owned: the run fails as cleanup pending and
the owner of the disposable dataset recovers it by that handle; nothing is ever
deleted by name prefix. Every browser write is held at the route before it is sent
and allowed only inside an explicit grant built from ledger UUIDs of the expected
kind (and, for creates, the declared body); any other write is aborted and fails the
step. Requests are continued unmodified and responses are never gated. Confirmation
dialogs are re-checked for run-owned items right before confirming, so isolation does
not rest on one list snapshot.

**Deadlines and cleanup.** Per viewport: a 120 s workflow deadline, then a stop
barrier (the browser may start nothing more, new helper requests are refused, in-flight
ones are aborted and awaited, at most one 10 s helper timeout), then reconciliation
under its own fixed 90 s budget, with a 240 s test timeout; both viewports fit the
600 s Job deadline. An aborted request may still have executed, so reconciliation
re-reads every fixture. Before deleting, it checks that the server returns exactly
the registered fixture (ID, access key or name) with only the dependencies this run
made (for identities: no mappings, scoped bucket policies, blocking roles or STS
sessions, and only the known run-owned attachment); anything else is left alone and
reported, never removed on the strength of a fresh review. Fixtures not proven absent
within the budget fail the test as cleanup pending, naming only aliases.

**Stays synthetic or unverified.** These are not exercised against the deployed
backend by this profile and are never counted as deployed passes: every review
unavailable and the report-only action (A12, existing mocked test returns 503 for each
review); the role-blocked review (A12, no supported disposable role fixture); forced
transport, timeout, or invalid-response failures and lost-response "need verification"
outcomes (A7, A8); pending-response progress and focus while held, and leaving either
page while a recheck, review, or delete is pending (A9, A10, A11: no response gating
is approved); a policy 409 between its read and delete (A7); the 21st-selection
refusal, 34/25-candidate distributions, multi-page and off-page readiness layouts
(A1, A2: they need more than 20 or 100 fixtures); capped `10000+` counts, large STS
sets, non-default `count_limit` rendering and malformed reviews (A13); enterprise-scale
performance. Their existing evidence is the mocked browser and component tests.

**Output.** The spec prints only fixed lines: step markers
(`UICLEANUP-LIVE`), fixture intents (`UICLEANUP-INTENT`) and registrations
(`UICLEANUP-LEDGER`), and one `UICLEANUP-METRIC` line per viewport (request count,
timing in ms, largest review payload in bytes). Failures are generic stage codes;
tokens are compared only as a boolean and never printed. The wrapper holds the Job
output in memory only and writes into a fresh private run directory
`OUTPUT_DIR/cleanup-smoke-<run id>` (mode `0700`, files `0600`, never reused or
overwritten; a linked output root is rejected before any cluster command):
- on success, `cleanup-summary.txt` (the allowlisted lines), `test-result.json` (the
  test pass, recorded on its own), and `evidence.json`, which is written atomically
  only after the temporary key is revoked and the run's Jobs and Secrets are verified
  absent;
- on failure, only `failure-record.txt`: the allowlisted lines (including the fixture
  intents and UUIDs for recovery), the generic stage messages and the result counts.
  No raw log is kept.

## Which suite proves what

| Suite | Backend | Proves |
| --- | --- | --- |
| Vitest, mocked Playwright, a11y, smoke | none (synthetic fixtures) | UI behavior, accessibility, and contract handling in the browser |
| Live | real, disposable, local | UI works with a real backend session and key lifecycle |
| Deployed / anonymous Job | real, deployed | The released artifact serves correctly (headers, routes, checksum) |
| AKS live Job | real, dev cluster | By default only `UI068-LIVE` (login, session, logout revocation) and `UI078-LIVE` (administrator-key lifecycle), with approval; not S3 allow/deny |
| AKS live Job, `cleanup-smoke` profile | real, dev cluster | Policy and identity bulk cleanup, old create and single delete on run-owned metadata fixtures, desktop and mobile, with approval; the synthetic-only cases listed in [Cleanup smoke profile](#cleanup-smoke-profile) are not proven |

## What CI runs

Workflows are in `.github/workflows/`.

- `ci.yml` (push and pull requests to `main` and `dev`):
  - `validate`: install, `npm audit --audit-level=high`, pinned OpenAPI checksum
    check, `npm run generate:api` plus `git diff --exit-code` on the generated
    files, `scripts/release/validate-source.sh` (lint, coverage, deploy and
    release tests, build), then the mocked suite in Chromium.
  - `browser-quality`: build, install all engines, accessibility, Firefox/WebKit smoke.
  - `image`: build the image, verify its contents, Trivy scan, SBOM.
- `publish-ui-image.yml` and `release.yml` run `scripts/release/validate-ui.sh`
  (the same install, audit, contract, source validation, and browser suites)
  before publishing; `deploy-ui.yml` deploys and runs the in-cluster acceptance Job.
  See [releasing.md](releasing.md) and [deployment.md](deployment.md).
- `codeql.yml` runs CodeQL analysis.

Live and AKS live suites do not run in CI.

## Configuration files

| File | Suite | Port |
| --- | --- | --- |
| `e2e/config/playwright.config.ts` | Mocked, Chromium and mobile | 4173 |
| `e2e/config/playwright.accessibility.config.ts` | Accessibility | 4175 |
| `e2e/config/playwright.cross-browser.config.ts` | Firefox and WebKit smoke | 4176 |
| `e2e/config/playwright.live.config.ts` | Live | 4174 |
| `e2e/config/playwright.deployed.config.ts` | Deployed | `DEPLOYED_UI_BASE_URL` |
| `vite.config.ts` | Vitest settings and coverage thresholds | |

Always use the npm scripts rather than Playwright's implicit config discovery so
each suite's test root, browser matrix, server, and artifact policy stay explicit.

## Safety rules

- Use synthetic data and credentials only, in tests, fixtures, logs, and
  screenshots. Secrets never go in URLs, storage, query cache, logs, or errors.
- Every Playwright config sets `trace`, `screenshot`, and `video` to `'off'`, and
  the live config also sets `preserveOutput: 'never'`. Its Playwright `outputDir` is
  under `/tmp` (`/tmp/s3proxy-ui-live-results`; inside the AKS Job pod `/tmp` is an
  `emptyDir`). That does not cover the wrapper's own files.
  `scripts/deploy/test-ui-aks-live-job.sh` writes, on the machine that runs it,
  under `OUTPUT_DIR` (default `target/deploy/ui-aks-live-test`):
  - `job.log`: a best-effort capture of the Job's `kubectl logs` (all containers),
    taken once the script reaches the Job status check. It holds unfiltered
    stdout/stderr, including when the Job reports failure or times out, but it does
    not cover every early exit (for example failed preflight checks or failed key
    provisioning happen before it is written). It may contain credentials.
  - `pass.txt`: written only on the Job `Complete` branch.
  - `evidence.json`: written after the result checks pass and before key revocation
    and cleanup, so none of these files proves that cleanup completed.
  - With `UI_E2E_LIVE_PROFILE=cleanup-smoke` none of these files is written; see
    [Cleanup smoke profile](#cleanup-smoke-profile) for its private run directory.

  On failure the wrapper only limits what it echoes to the terminal; filtering
  lines in a terminal is not redaction, and `job.log` stays on disk unfiltered. The
  configs do not statically show anything about saved authentication state or
  automatic page snapshots, so treat those as policy: no credential flow may be
  recorded, traced, snapshotted, or have its authentication state saved. Do not
  inspect, upload, or publish `job.log` or any browser output that may contain
  cookies, CSRF tokens, keys, private endpoints, or request data; if such an artifact exists, delete it uninspected and
  rotate potentially exposed credentials through an operator-controlled process.
- Live tests need a disposable backend, or the dev AKS cluster through the approved
  AKS live Job; never run them against shared services or retained data.
- The AKS live approval phrase is an execution interlock; run that Job only with
  the environment owner's authorization for the specific run.
- Deployment is CI/CD-only. Local scripts render and validate manifests; they do
  not replace the protected workflows.
- Never weaken, skip, or delete a check or assertion to get a green result.

## Bug fixes: regression test first

Every bug fix starts with a regression test that fails before the fix and passes
after it. Write it first, confirm it fails for the right reason, then fix. Prefer
a Vitest test; add a mocked Playwright test only when user-visible behavior or a
security boundary is touched. Boundary changes to the control API follow
Red-Green-Refactor (see [CONTRIBUTING.md](../CONTRIBUTING.md#using-the-control-api)).

After changing the pinned contract, run `npm run generate:api` twice: the second
run must leave `src/api/schema.d.ts` and `src/api/generated/` unchanged.

## Troubleshooting

- **`npm ci` fails with an `ERESOLVE` peer-dependency message** in an IDE or
  workspace setup step: that is not the project install. Use the CI command
  `npm ci --ignore-scripts --registry=https://registry.npmjs.org/` with Node
  24.18.0 and npm 11.16.0.
- **Playwright says an executable does not exist**: run
  `npx playwright install --with-deps chromium firefox webkit`.
- **E2E fails with 404s or stale UI**: rebuild with `npm run build`; the suites
  serve `dist/` through `vite preview`.
- **"Port already in use"**: the configs start their own preview server on a fixed
  port (see the table) and do not reuse an existing one; stop the process using it.
- **WebKit fails on WSL or missing system libraries**: use
  `npm run test:e2e:cross-browser:container`.
- **`test:e2e:deployed` throws `DEPLOYED_UI_BASE_URL is required`**: set it to the
  deployed UI origin.
- **Live suite refuses to start**: it requires `UI_E2E_DISPOSABLE=1` and a running
  disposable backend.
- **`make check` fails at the container step**: it needs a working Docker daemon
  and, because the container has no network, an already installed `node_modules`
  and built `dist/`.
