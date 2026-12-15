ARG UI_RUNTIME_IMAGE="quay.io/nginx/nginx-unprivileged:stable-alpine@sha256:4d4a6da0f8f556d28219a23cf9560936a6c340575989adb5446e56847bf74829"

FROM ${UI_RUNTIME_IMAGE}

ARG OCI_SOURCE="https://github.com/cloudinfraz/s3proxy-rs-ui"
ARG OCI_REVISION="unknown"
ARG OCI_VERSION="0.0.0"

LABEL org.opencontainers.image.source="$OCI_SOURCE" \
      org.opencontainers.image.revision="$OCI_REVISION" \
      org.opencontainers.image.version="$OCI_VERSION"

# Base image lags Alpine security fixes (CVE-2026-140044); remove once the base ships busybox >= 1.37.0-r32.
USER root
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client
USER 101

COPY --chown=101:101 nginx.conf /etc/nginx/conf.d/default.conf
COPY --chown=101:101 dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
