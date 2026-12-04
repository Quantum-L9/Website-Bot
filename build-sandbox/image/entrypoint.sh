#!/bin/sh
# L9_META: layer=build_sandbox, role=trusted_entrypoint, status=active, version=1.0.0
#
# TRUSTED entrypoint of the build sandbox (ADR-0023 §3). Runs as uid 65534 in a
# container with no network, a read-only root, and these mounts:
#   /trusted  the assembled Astro project, read-only
#   /work     a noexec tmpfs, the only writable project location
#   /tmp      a noexec tmpfs for tool caches
#
# usage: entrypoint.sh check|build <timeout-seconds>
#
# All Astro output goes to stderr. On a successful `build`, stdout carries
# exactly one tar stream of dist/. The host treats that stream as untrusted:
# it caps its size and extracts it with a copier that refuses links and
# special files (src/build-sandbox/copy-out.ts).
set -eu

MODE="${1:-build}"
LIMIT="${2:-600}"
case "$MODE" in check | build) ;; *) echo "entrypoint: unknown mode $MODE" >&2; exit 2 ;; esac
case "$LIMIT" in '' | *[!0-9]*) echo "entrypoint: bad timeout $LIMIT" >&2; exit 2 ;; esac

WORK=/work
# Copy the project without anything a previous build left behind; the image's
# dependency tree is the only one Astro may load.
tar -C /trusted --exclude=./node_modules --exclude=./dist --exclude=./.astro --exclude=./.l9 -cf - . \
  | tar -C "$WORK" --no-same-owner -xf -

# node_modules: one link per installed package into the read-only image tree,
# plus writable cache directories Astro and Vite create under node_modules.
mkdir "$WORK/node_modules"
for entry in /opt/shell/node_modules/* /opt/shell/node_modules/.bin; do
  ln -s "$entry" "$WORK/node_modules/$(basename "$entry")"
done
mkdir -p "$WORK/node_modules/.astro" "$WORK/node_modules/.vite"

cd "$WORK"
# The container-side clock (the host also kills the container on its own timer).
timeout -s KILL "$LIMIT" node /opt/shell/node_modules/astro/bin/astro.mjs "$MODE" 1>&2

if [ "$MODE" = build ]; then
  [ -d "$WORK/dist" ] || { echo "entrypoint: astro build produced no dist/" >&2; exit 3; }
  tar -C "$WORK/dist" -cf - .
fi
