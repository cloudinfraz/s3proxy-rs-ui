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
  (including the live-Job interlocks), and workflow security rules.
- **Release**: `npm run test:release` runs `node --test scripts/release/*.test.mjs`:
  release preparation and source verification, the validation scripts, and
  `browser-quality.test.mjs`, which asserts that the Playwright configs and CI
  keep their fixed scope, retry-free settings, artifact policy, and no axe rule exclusions.
- **API generator**: `node --test scripts/api/generate-operations.test.mjs`
  (not part of `npm test`; run it whenever you touch the generator).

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

## Which suite proves what

| Suite | Backend | Proves |
| --- | --- | --- |
| Vitest, mocked Playwright, a11y, smoke | none (synthetic fixtures) | UI behavior, accessibility, and contract handling in the browser |
| Live | real, disposable, local | UI works with a real backend session and key lifecycle |
| Deployed / anonymous Job | real, deployed | The released artifact serves correctly (headers, routes, checksum) |
| AKS live Job | real, dev cluster | By default only `UI068-LIVE` (login, session, logout revocation) and `UI078-LIVE` (administrator-key lifecycle), with approval; not S3 allow/deny |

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
