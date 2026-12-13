# s3proxy-rs UI

[![UI CI](https://github.com/cloudinfraz/s3proxy-rs-ui/actions/workflows/ci.yml/badge.svg)](https://github.com/cloudinfraz/s3proxy-rs-ui/actions/workflows/ci.yml)
[![CodeQL](https://github.com/cloudinfraz/s3proxy-rs-ui/actions/workflows/codeql.yml/badge.svg)](https://github.com/cloudinfraz/s3proxy-rs-ui/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An optional web admin interface for
[s3proxy-rs](https://github.com/cloudinfraz/s3proxy-rs), built with React and
TypeScript. It runs separately from the proxy and needs the backend admin API;
this repository contains the browser app, an Nginx container image, and
Kubernetes manifests. The backend owns the API.

- Identities, Azure backends, and virtual bucket mappings
- Bucket policies, IAM roles, and temporary credentials
- Administrator keys and audit events
- Service health, capabilities, and configuration readiness

## Quick start

You need Node.js **24.18.0** and npm **11.16.0** (see `.node-version` and
`engines` in `package.json`), plus a separately running
[s3proxy-rs backend](https://github.com/cloudinfraz/s3proxy-rs) at
`http://127.0.0.1:8080`.

```bash
npm ci --ignore-scripts --registry=https://registry.npmjs.org/
npm run generate:api
npm run dev
```

Open <http://localhost:5173/admin/ui/>. Vite proxies API requests to the
backend; it does not start the backend for you.

Dependencies are third-party code: always install from the committed lockfile
with `npm ci --ignore-scripts` and the official registry, as above.

## Everyday commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run lint` | Lint the code |
| `npm test` | Run unit and component tests |
| `npm run build` | Generate API types, type-check, and build to `dist/` |
| `npm run test:e2e` | Run mocked browser tests (build first) |
| `make check` | Run the full local gate (needs Docker for the cross-browser step) |

Everything else (accessibility, Firefox/WebKit, deploy and release script
tests, coverage, live and deployed suites, CI, troubleshooting) is in the
**[testing guide](docs/testing.md)**. **Live tests are destructive: run them
only against a disposable backend, or against the dev AKS cluster through the
approved live Job with the environment owner's approval for that run; never
against shared services or data you must keep.**

## Architecture

```text
Browser -> UI / Nginx :8080 -> s3proxy-control :8081
```

The image serves the app at `/admin/ui/` and proxies admin API requests to
`http://s3proxy-control:8081`, so the browser stays same-origin for session
cookies and CSRF protection. It contains neither the backend nor Node.js.
`/healthz` is a local liveness check; `/health` is readiness and depends on the
control service (details in [docs/deployment.md](docs/deployment.md)).

Browser routes and API paths share the `/admin/ui/` prefix but are different
things: the Azure backends page is `/admin/ui/azure-backends`, while its API
path is `/admin/ui/backends`. Browser routes are defined in
`src/ControlApp.tsx`. When adding a route or API path, keep the Vite
(`vite.config.ts`) and Nginx (`nginx.conf`) proxy rules aligned.

`/admin/ui/readiness` is on-demand configuration analysis, not a health probe.
Use backend `/health` or `/admin/health` for probes.

## API contract

- The backend contract is pinned in `contracts/admin-openapi.json` and
  `contracts/backend-contract.json`.
- Never hand-edit `src/api/schema.d.ts` or `src/api/generated/`; run
  `npm run generate:api`.
- Features call named operations only; follow
  [CONTRIBUTING.md](CONTRIBUTING.md#updating-the-backend-contract) to update
  the contract.

## Container and deployment

```bash
npm run build
docker build -t s3proxy-ui:local .
```

The Kubernetes manifests (`deploy/k8s/`) deploy the UI in the `s3proxy`
namespace next to the `s3proxy-control` Service on port `8081`. They create no
Ingress; routing and TLS are operator-managed.

**Deployment is CI/CD-only** through the protected **Publish UI image** and
**Deploy UI** GitHub workflows. Do not apply local source images manually. See
[docs/deployment.md](docs/deployment.md) and [docs/releasing.md](docs/releasing.md).

## Help and contributing

- [CONTRIBUTING.md](CONTRIBUTING.md): development and pull-request guidelines
- [docs/testing.md](docs/testing.md): testing guide
- [docs/bulk-cleanup-design-and-plan.md](docs/bulk-cleanup-design-and-plan.md): bulk cleanup design and plan (proposed)
- [SUPPORT.md](SUPPORT.md): questions and usage help
- [CHANGELOG.md](CHANGELOG.md): release history
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): community expectations
- [SECURITY.md](SECURITY.md): report vulnerabilities privately, not in public issues

## License

Licensed under the [MIT License](LICENSE).
