#!/usr/bin/env bash
# L9_META: layer=script, role=install_semantic_compiler, status=active, version=1.0.0
#
# D-20 Q-2 / D-23: install the L9 semantic compiler from git at the pin in
# config/semantic-compiler.json, then verify the checkout sha and the installed package digest
# (scripts/c11/verify-semantic-compiler.ts). There is no vendored copy and no floating ref.
#
#   L9_SEMANTIC_COMPILER_TOKEN  read access to the compiler repository (CI secret). Without it an
#                               existing, verifiable L9_SEMANTIC_COMPILER_ROOT is used as is, and
#                               where there is none the public repository is fetched anonymously
#   L9_SEMANTIC_COMPILER_ROOT   where the checkout lives (default
#                               ${RUNNER_TEMP:-${TMPDIR:-/tmp}}/l9-semantic-compiler-engine). It must lie
#                               outside this repository: E11 (Website-Bot holds no compiler copy) scans
#                               the working tree, so a root inside it is refused, typed.
#
# Fails typed (exit 2, COMPILER_UNAVAILABLE / COMPILER_REALIZATION_FAILED), never skips.
set -euo pipefail

pin_field() {
  local field="$1"
  node -e "process.stdout.write(String(require('./config/semantic-compiler.json')[process.argv[1]]))" "$field"
}
repository="$(pin_field repository)"
sha="$(pin_field sha)"
root="${L9_SEMANTIC_COMPILER_ROOT:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/l9-semantic-compiler-engine}"

unavailable() {
  local reason="$1"
  echo "COMPILER_UNAVAILABLE: ${reason} (pin ${repository}@${sha}; D-20 Q-2)" >&2
  exit 2
}

workspace="$(git rev-parse --show-toplevel 2>/dev/null || pwd -P)"
canonical_path() {
  if realpath -m -- "$1" >/dev/null 2>&1; then
    realpath -m -- "$1"
  else
    python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$1"
  fi
}
workspace="$(canonical_path "$workspace")"
root="$(canonical_path "$root")"
if [[ "$root" == "$workspace" || "$root" == "$workspace"/* ]]; then
  unavailable "compiler root $root lies inside the repository $workspace; E11 forbids a compiler copy in Website-Bot, so install it outside (L9_SEMANTIC_COMPILER_ROOT)"
fi

if [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" || ! -d "$root/.git" ]]; then
  rm -rf -- "${root:?}"
  mkdir -p "$root"
  git -C "$root" init --quiet
  access=(-c credential.helper=)
  how="without a credential"
  if [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" ]]; then
    auth="$(printf 'x-access-token:%s' "$L9_SEMANTIC_COMPILER_TOKEN" | base64 -w0)"
    access=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic ${auth}")
    how="with L9_SEMANTIC_COMPILER_TOKEN"
  fi
  GIT_TERMINAL_PROMPT=0 git -C "$root" "${access[@]}" \
    fetch --quiet --depth 1 "https://github.com/${repository}.git" "$sha" ||
    unavailable "cannot fetch ${repository} at ${sha} ${how} into ${root}"
  git -C "$root" checkout --quiet --detach FETCH_HEAD
  python3 -m venv "$root/.venv"
  "$root/.venv/bin/pip" install --quiet --disable-pip-version-check -e "$root" ||
    unavailable "cannot install the compiler package into $root/.venv"
fi

npx --no-install tsx scripts/c11/verify-semantic-compiler.ts "$root"
