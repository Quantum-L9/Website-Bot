# L9_META: layer=build_sandbox, role=trusted_build_image, status=active, version=1.0.0
#
# Trusted image of the Website-Bot build sandbox (ADR-0023 §3, campaign-10
# CREATIVE_REALIZATION_PLAN.md PR 1; operator approval OD-6, 2026-12-04).
#
# Stage `deps` is the ONLY stage with network. It installs the template's
# pinned dependencies from the committed lockfile, with no lifecycle scripts.
# A proxy CA, where a build host needs one, is passed as a BuildKit secret
# (`--secret id=npm_ca,src=<ca.pem>`); a secret mount is never written to a
# layer, and `required` defaults to false, so hosts without a proxy omit it.
# The runtime stage carries no network configuration, no CA and no npm entry
# points; its tree is root-owned and read-only for the build uid 65534.
#
# Build:  docker build -t website-bot-build-sandbox build-sandbox/image
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS deps
WORKDIR /opt/shell
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm_ca \
    if [ -s /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca npm_config_cafile=/run/secrets/npm_ca; fi \
 && npm ci --ignore-scripts --no-audit --no-fund \
 && sha256sum package-lock.json > package-lock.sha256

FROM ${NODE_IMAGE}
ENV ASTRO_TELEMETRY_DISABLED=1 CI=true NODE_ENV=production
WORKDIR /opt/shell
COPY --from=deps /opt/shell/package.json /opt/shell/package-lock.json /opt/shell/package-lock.sha256 ./
COPY --from=deps /opt/shell/node_modules ./node_modules
COPY entrypoint.sh /opt/shell/entrypoint.sh
RUN chown -R root:root /opt/shell \
 && chmod -R go-w /opt/shell \
 && chmod 0555 /opt/shell/entrypoint.sh \
 && rm -f /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
USER 65534:65534
ENTRYPOINT ["/opt/shell/entrypoint.sh"]
