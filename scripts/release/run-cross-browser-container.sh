#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Playwright v1.66.0-resolute (must match @playwright/test in package.json)
readonly image="mcr.microsoft.com/playwright@sha256:b12142793c89073ba625e38174cb5b5b3229b67ab03748cba8e304acf352029b"

docker run --rm --init --ipc=host --network none \
  --user "$(id -u):$(id -g)" \
  --workdir /work \
  --mount "type=bind,src=${repository_root},dst=/work" \
  --env HOME=/tmp \
  --env CI=true \
  "$image" \
  npm run test:e2e:cross-browser
