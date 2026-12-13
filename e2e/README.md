# UI browser tests

The browser suites belong to this UI repository. They do not import, start, or
modify the backend test harness; a live backend is an external HTTP dependency.

For commands, prerequisites, CI, coverage, safety rules, and troubleshooting see
the [testing guide](../docs/testing.md). This file describes the Playwright
suites themselves.

## Layout

```text
e2e/
├── config/         Playwright configs for every suite
├── mocked/         desktop/mobile Chromium acceptance tests and fixtures
├── accessibility/  axe accessibility scenarios
├── smoke/          bounded Firefox/WebKit workflow
├── live/           credential-bearing live backend scenarios
└── deployed/       non-mutating deployed release checks
```

Use the npm scripts rather than Playwright's implicit config discovery so each
suite's test root, browser matrix, server, and artifact policy stay explicit.
The config-to-suite table is in the
[testing guide](../docs/testing.md#configuration-files).

## Suites

| Suite | Script | Scope |
| --- | --- | --- |
| Mocked | `npm run test:e2e` | Desktop and mobile Chromium, synthetic same-origin APIs, Vite preview on `127.0.0.1:4173` |
| Accessibility | `npm run test:e2e:a11y` | Fixed WCAG A/AA axe tags, one worker, no retries |
| Cross-browser | `npm run test:e2e:cross-browser` | One core workflow in Firefox and WebKit, one worker, no retries |
| Live | `UI_E2E_DISPOSABLE=1 npm run test:e2e:live` | Real backend, destructive (below) |
| Deployed | `npm run test:e2e:deployed` | Non-mutating checks of `DEPLOYED_UI_BASE_URL` |

Passing mocked tests does not establish compatibility with a live backend.

## Live suite

The live suite is destructive; follow the
[safety rules](../docs/testing.md#live-suite-destructive) (disposable backend
only). It starts only Vite preview at `http://127.0.0.1:4174`, runs one worker
with no retries, and requires `UI_E2E_DISPOSABLE=1`.

The default live gate (specs tagged `UI068-LIVE` and `UI078-LIVE`) covers real
browser login/session behavior, authenticated control reads, logout revocation,
and the administrator-key lifecycle. The long-running
identity/mapping/policy/S3 authorization scenario (enabled with
`UI_E2E_BACKEND_COORDINATED=1`) is intentionally excluded from the UI-owned
release gate. It requires a backend-owned E2E orchestrator to provision
deterministic fixtures, expose stable resource IDs, perform signed S3
assertions, and own cleanup. Real Azure object round trips remain backend Tier C
coverage.

For an approved dev AKS cluster, build `Dockerfile.live`, publish it under an
immutable ACR digest, and use `scripts/deploy/test-ui-aks-live-job.sh` (see the
[testing guide](../docs/testing.md#credential-bearing-aks-live-job) and
[deployment guide](../docs/deployment.md#dev-aks-live-authorization-job)). This
credential-bearing path is never part of `make check` or the anonymous deployed
Job. It provisions a random temporary administrator key through the deployed
migrator, passes it through a run-owned Secret, and revokes it only after the
Playwright Job finishes. It requires an exact cluster UID, explicit in-cluster
UI/control Service URLs, and the approval phrase documented in the deployment
guide.
