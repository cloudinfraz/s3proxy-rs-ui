# Deployment

The UI is distributed as a standalone, unprivileged Nginx image and a set of
Kustomize manifests. Images must be deployed by immutable SHA-256 digest.

## Prerequisites

- A Kubernetes namespace named `s3proxy`
- A backend Service named `s3proxy-control` on port `8081` in that namespace
- `kubectl` with Kustomize support
- Access to a registry containing the `s3proxy-ui` image

The manifests create a two-replica Deployment and a ClusterIP Service named
`s3proxy-ui` on port `8080`. They do not create an Ingress or expose the admin
interface outside the cluster. Operators own TLS termination, authentication
boundaries, and external routing.

## Deployment policy

UI deployments are performed only by the protected **Publish UI image** and **Deploy UI** GitHub
Actions workflows. Do not build and apply a local source image to AKS, run `kubectl apply` manually,
or add a local deployment wrapper. The pipeline verifies source provenance, runs release gates,
publishes and signs the immutable image, validates the requested revision and digest, applies the
manifest, and runs the in-cluster acceptance Job.

## Render a manifest for validation

The renderer remains available for local manifest review and CI contract tests. Set a registry login
server and synthetic immutable digest, then run:

```bash
ACR_LOGIN_SERVER=example.azurecr.io \
UI_DIGEST=sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
scripts/deploy/render-ui-manifest.sh
```

The manifest is written to `target/deploy/ui.yaml` by default. Set `OUTPUT_FILE` to choose another
path. Validate the rendered content locally, but leave cluster application to the protected
**Deploy UI** workflow:

```bash
kubectl apply --dry-run=client -f target/deploy/ui.yaml
```

The renderer rejects mutable tags, malformed digests, missing inputs, and an
unresolved image placeholder.

## In-cluster deployed UI test Job

Prefer the maintained Kubernetes Job over a local port-forward when validating an already deployed
UI. The Job runs beside the UI, uses the deployed digest-pinned UI image as its test runtime, and
requires no administrator credential:

```bash
EXPECTED_KUBE_CONTEXT=aks-storage-test \
  make aks-ui-test-job
```

The script schedules `s3proxy-ui-deployed-test` in the `s3proxy` namespace with the
`s3proxy.rs/access-ui=true` label required by the optional NetworkPolicy. It verifies:

- `/health` and `/healthz`;
- CSP, no-sniff, frame, and no-store response headers;
- the JavaScript asset and configuration-findings pagination controls;
- anonymous `403` responses from readiness and Overview API routes;
- the served backend OpenAPI checksum pinned by this UI;
- S3 and metrics route isolation.

The Job uses no ServiceAccount token, Secret, bearer key, database connection, or cloud identity.
It runs as non-root with a read-only root filesystem and a `0555` ConfigMap-mounted test script.
The wrapper always removes the Job and ConfigMap, and writes non-secret evidence to
`target/deploy/ui-aks-test/evidence.json`.

By default the script reads the current `s3proxy-ui` Deployment image and rejects mutable image
references. Optional controls are `S3PROXY_NAMESPACE`, `UI_DEPLOYMENT`, `UI_IMAGE`, `OUTPUT_DIR`,
`UI_TEST_JOB_NAME`, `UI_TEST_CONFIG_NAME`, and `EXPECTED_OPENAPI_SHA256`.

This Job is an HTTP/runtime contract test, not a replacement for the browser matrix. Run
`make check` before proposing a release to execute unit, Chromium, accessibility, Firefox, and
WebKit coverage. All AKS deployment remains owned by the protected GitHub workflows, signed images,
environment approvals, and main-branch revision checks described below.

## Dev AKS live authorization Job

The credential-bearing live Job is separate from the anonymous deployed Job.
Building or publishing its image does not authorize execution. Run it only
after the dev environment owner explicitly approves that specific invocation.
By default it runs only the live scenarios tagged `UI068-LIVE` and `UI078-LIVE`
(real login and session behavior, contract reads, logout revocation, and the
administrator-key lifecycle) on desktop and mobile viewports; the wrapper requires
exactly four passing tests. The backend-orchestrated `UI077-LIVE` scenario (virtual
identity, bucket mapping and policy changes with S3 allow and explicit-deny
assertions) is excluded unless `UI_E2E_BACKEND_COORDINATED=1` is set for the test
run, and this wrapper does not set it. `S3_ENDPOINT` is passed through for that
scenario but the default run does not exercise it.

`UI_E2E_LIVE_PROFILE` selects one of two allowlisted profiles: `default` (above,
also when unset) or `cleanup-smoke`, which runs only the deployed cleanup smoke
(`e2e/live/cleanup-live.spec.ts`, desktop and mobile) and requires exactly two passes
plus its fixed step manifest. Unknown or empty values, and `cleanup-smoke` together
with `UI_E2E_BACKEND_COORDINATED`, are rejected before any cluster command. The
cleanup smoke creates and removes only its own metadata fixtures (managed policies
and metadata-only virtual identities) and stops before any mutation unless the first
policy and identity pages contain no cleanup candidate it does not own. Scope, the
step manifest, what stays synthetic, and artifact handling are in
[testing.md](testing.md#cleanup-smoke-profile). A cleanup-smoke run needs its own
approval, an image built from a revision that contains the profile, and, after any
failure, operator confirmation that every run-owned fixture is gone in addition to the
key and Job checks below.

Build the test image from the pinned Playwright base image and publish it to ACR
using the repository's approved image workflow. Pass the resulting immutable
digest as `LIVE_TEST_IMAGE`; mutable tags are rejected.

The wrapper generates a random temporary administrator key locally, stores it in
a run-owned Secret labeled `s3proxy.rs/purpose=ui-live-test`, and registers its
hash through a one-off Job that uses the deployed migrator Secret
(`MIGRATOR_SECRET`, default `s3proxy-migrator-secrets`). The test Job reads the key
through `secretKeyRef`. You do not supply an administrator key.

On the normal path the wrapper revokes the key (waiting for the revoke Job), deletes
the run-owned Secrets and Jobs, and checks that the test Job is gone before reporting
success. On any failure or interruption, cleanup runs from an exit trap on a best-effort
basis with its output suppressed. An exit, even a clean-looking one, is never proof of
cleanup: after any failure the operator must confirm that the temporary key is revoked
and that the run-owned Secret and Jobs (names containing the run ID, for example
`s3proxy-ui-live-test-*`, `s3proxy-ui-live-key-*`) are deleted, and remove them
manually if not.

Record the target cluster identity from the `kube-system` namespace UID during
the approval review and pass it as `EXPECTED_CLUSTER_UID`.

After explicit approval, the invocation shape is:

```bash
UI_LIVE_TEST_APPROVAL=I_APPROVE_DEV_AKS_LIVE_MUTATION \
EXPECTED_KUBE_CONTEXT=aks-storage-test \
EXPECTED_CLUSTER_UID='<approved-kube-system-uid>' \
LIVE_TEST_IMAGE='<acr>/s3proxy-ui-live-test@sha256:<digest>' \
UI_BASE_URL='http://s3proxy-ui:8080' \
S3_ENDPOINT='http://s3proxy-data:8080' \
make aks-ui-live-test-job
```

For the cleanup smoke, add `UI_E2E_LIVE_PROFILE=cleanup-smoke` to the same
invocation. It writes only into a fresh private `OUTPUT_DIR/cleanup-smoke-<run id>`
directory and never keeps the raw Job log: on success `cleanup-summary.txt`,
`test-result.json`, and an `evidence.json` published only after key revocation and
removal of the run's Jobs and Secrets are verified; on failure a `failure-record.txt`
with the fixture intents and UUIDs needed for recovery.

The approval phrase is an execution interlock, not standing authorization.
Do not place it in a checked-in workflow, shell profile, or persistent secret.
The wrapper generates a unique Job name, requires the immutable cluster UID and
image digest, disables ServiceAccount token mounting, keeps the root filesystem
read-only, and verifies deletion of the credential-bearing Job before reporting
success.

## Network policy

Set `NETWORK_POLICY_ENABLED=true` while rendering to include the optional
`allow-ui-admin` NetworkPolicy:

```bash
NETWORK_POLICY_ENABLED=true \
ACR_LOGIN_SERVER=example.azurecr.io \
UI_DIGEST=sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef \
scripts/deploy/render-ui-manifest.sh
```

When enabled, ingress to UI pods on port `8080` is accepted from either:

- namespaces labeled `s3proxy.rs/access-admin=true`; or
- pods in the `s3proxy` namespace labeled `s3proxy.rs/access-ui=true`.

Confirm that your ingress controller, gateway, or administrative client has the
appropriate label before enabling the policy. Rendering without the policy does
not remove a previously applied NetworkPolicy, and neither does the deployment
workflow. The default `network_policy_enabled=false` leaves existing isolation
under operator control; it does not disable isolation, and the workflow does not
require a policy to exist. In the dev AKS environment no UI NetworkPolicy is in
place today, so UI pods are not network-isolated.
The cluster network plugin must enforce NetworkPolicy; operators must verify
the existing policy rules and actual allowed/denied traffic independently.

## Runtime contract

- `/health` is the readiness check. Nginx makes a subrequest to the control service's
  public, unauthenticated `GET /health` (`publicHealth` in `contracts/admin-openapi.json`)
  and returns `200 {"status":"healthy"}` only if the backend answers exactly `200`. Any
  other upstream status (including other 2xx, 3xx, 401, 4xx, 5xx) and any unreachable
  backend return `503 {"status":"unavailable"}`. The synthesized failure carries no upstream
  body or headers (including `WWW-Authenticate`), and no cookies, `Authorization` header,
  or request body are forwarded. The route is verified in the backend source and OpenAPI
  (pinned revision and `main`); the deployed artifact and route are not verified by this
  repository's tests. The backend route is a process/reachability check: it does not verify
  PostgreSQL (that is authenticated `/admin/health`, which Nginx cannot call).
- `/healthz` is the liveness check: a local Nginx `200` that never depends on the backend.
- `/admin/ui/` serves the single-page application.
- `/admin/*` is proxied to `http://s3proxy-control:8081`.

The Nginx subrequest uses `proxy_connect_timeout 2s` and `proxy_read_timeout 2s`. These are
per-operation idle limits, not a total deadline: a backend that keeps sending bytes slowly
can outlast them. The readiness probe `timeoutSeconds: 3` is the only total deadline, so it
must stay at or above the Nginx idle timeouts. With `periodSeconds: 10` and
`failureThreshold: 3`, a backend outage removes a pod from endpoints after about 30 seconds.

Kubernetes probes (`deploy/k8s/ui/deployment.yaml`): `startupProbe` and `livenessProbe` use
`/healthz` and `readinessProbe` uses `/health`. A backend-only outage therefore removes UI
pods from Service endpoints without restarting them; pods recover automatically when the
backend returns.

Backend and control-plane probes must use backend `/health` or authenticated `/admin/health`.
Never use `/admin/ui/readiness` as a Kubernetes, load-balancer, or startup probe: it performs
complete PostgreSQL configuration analysis and recomputes the global finding count on every page
request.

The pod runs as UID/GID `101`, drops all Linux capabilities, uses a read-only
root filesystem, disables service-account token mounting, and uses the runtime
default seccomp profile.

## GitHub release workflows

This project has exactly one deployment environment: the dev environment, AKS
cluster context `aks-storage-test`, namespace `s3proxy`. There is no separate
staging or production environment. In GitHub its environment is named
`staging` for historical reasons; that name is the dev AKS environment, not a
staging tier.

**Publish UI image** and **Deploy UI** run only from `main` in the canonical
repository and accept only the `staging` GitHub environment (the dev AKS
environment). Before Azure login they verify that the requested source revision
belongs to `main`. **Deploy UI** accepts only the exact Cosign identity of
**Publish UI image** at `refs/heads/main`, not signatures from arbitrary branches
or tags.

Both image publication entrypoints use `scripts/release/validate-ui.sh` for
dependency audit, pinned API contract validation, lint, unit/deployment/release
tests, build, and browser acceptance. ACR validation runs in a separate job with
only `contents: read`, no GitHub environment, and no OIDC permission. Only
after success does the environment-scoped publisher download the validated static assets,
build the image without npm execution, scan it, and sign its immutable digest.
GitHub Release also reuses its validation job's static assets instead of
rebuilding them in the privileged publishing job.

The `staging` GitHub environment requires:

| Type | Name | Purpose |
| --- | --- | --- |
| Secret | `AZURE_CLIENT_ID` | Federated Azure identity client ID |
| Secret | `AZURE_TENANT_ID` | Microsoft Entra tenant ID |
| Variable | `S3PROXY_AZURE_SUBSCRIPTION_ID` | Target Azure subscription |
| Variable | `S3PROXY_ACR_NAME` | Azure Container Registry name |
| Variable | `S3PROXY_AKS_NAME` | AKS cluster name |
| Variable | `S3PROXY_AKS_RG` | AKS resource group |

The Azure identity must trust the environment-specific GitHub OIDC subject:

```text
repo:cloudinfraz/s3proxy-rs-ui:environment:staging
```

The `staging` GitHub environment is protected server-side:

- a required reviewer approves each deployment job;
- the deployment branch policy allows only the `main` branch, with no tag rules;
- administrators cannot bypass these rules.

Verify the configured protection with:

```bash
gh api repos/cloudinfraz/s3proxy-rs-ui/environments/staging
gh api repos/cloudinfraz/s3proxy-rs-ui/environments/staging/deployment-branch-policies
```

Expected: a `required_reviewers` protection rule, `can_admins_bypass: false`,
`deployment_branch_policy.custom_branch_policies: true`, and exactly one branch
policy, `main` of type `branch`, with no `tag` entries.

These server-side protections are required: workflow checks alone cannot stop an
actor who can modify a workflow on another branch from removing those checks.
Protect workflow and release-script changes through review. Grant only the ACR
and AKS permissions required by the workflows; prefer separate publishing and
deployment identities. These settings are managed outside this repository and
are not provisioned by the workflows.

If the environment protection or configuration ever has to change, never leave an
unprotected window:

1. Pause publication: stop both the manual dispatch and the reusable-workflow
   (`workflow_call`) entry points of **Publish UI image** and **Deploy UI**, and
   let queued or running jobs drain or cancel them.
2. Before resuming, verify the required reviewer, that the actual deployment
   branch allowlist is `main` only with no tags, that the required variables and
   secrets are present, and that the Azure OIDC federated credential subject
   matches the environment name.
3. Keep the current protected environment and its credentials until any
   replacement configuration is verified.
4. To roll back, stay paused until `main` again references the original protected
   environment, re-verify its protection and configuration, then resume.
5. If protection cannot be kept, stay paused. Never restore service by removing
   protection rules.

The workflows accept only the `staging` environment name. **Publish UI image**
checks it in the validation job, which has no GitHub environment, before the
environment-bound publish job starts. **Deploy UI** called as a reusable workflow
binds its job to the passed environment name first (GitHub creates a missing
environment without protection) and only then rejects a wrong name, before Azure
login, so no cloud credential is requested.

## Rollback

Redeploy a previously verified image digest and its matching full source
revision through **Deploy UI**. Do not retag an image or bypass signature and
revision verification. Run the workflow from `main`; older revisions already
merged into `main` remain eligible, but images signed from another branch or tag
are intentionally rejected. Rebuild those revisions through the trusted release
process instead of widening the signature identity allowlist.