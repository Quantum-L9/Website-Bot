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

if [[ "$workspace" == "$root"/* ]]; then
  unavailable "compiler root $root contains the repository $workspace"
fi

# Fetches the pin into a new directory beside the root, so a failed fetch leaves nothing behind.
fetch_pin() {
  local into="$1" how="without a credential" attempt
  local access=(-c credential.helper=)
  if [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" ]]; then
    local auth
    auth="$(printf 'x-access-token:%s' "$L9_SEMANTIC_COMPILER_TOKEN" | base64 -w0)"
    access=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic ${auth}")
    how="with L9_SEMANTIC_COMPILER_TOKEN"
  fi
  git -C "$into" init --quiet
  for attempt in 1 2 3; do
    # A transfer below 1 kB/s for 30 seconds is given up.
    if GIT_TERMINAL_PROMPT=0 git -C "$into" "${access[@]}" \
      -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=30 \
      fetch --quiet --depth 1 "https://github.com/${repository}.git" "$sha"; then
      git -C "$into" checkout --quiet --detach FETCH_HEAD
      return 0
    fi
    if [[ "$attempt" -lt 3 ]]; then sleep "$((attempt * 2))"; fi
  done
  unavailable "cannot fetch ${repository} at ${sha} ${how} into ${root}"
}

# Without a token an existing root is only ever read: nothing in it is replaced or deleted.
if [[ -z "${L9_SEMANTIC_COMPILER_TOKEN:-}" && ! -d "$root/.git" ]]; then
  if [[ -e "$root" || -L "$root" ]] && ! { [[ -d "$root" ]] && [[ -z "$(ls -A -- "$root")" ]]; }; then
    unavailable "$root exists, is not empty and holds no compiler checkout; it is left as it is"
  fi
  install_compiler=1
elif [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" ]]; then
  install_compiler=1
fi

if [[ -n "${install_compiler:-}" ]]; then
  mkdir -p "$(dirname -- "$root")"
  # Removed on every exit but a finished install; it only ever names what this run created.
  unfinished="$(mktemp -d "${root}.XXXXXX")"
  chmod 755 "$unfinished"
  trap '[[ -z "$unfinished" ]] || rm -rf -- "$unfinished"' EXIT
  fetch_pin "$unfinished"
  if [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" ]]; then
    rm -rf -- "${root:?}"
  elif [[ -d "$root" ]]; then
    rmdir -- "$root"
  fi
  mv -- "$unfinished" "$root"
  unfinished="$root"
  python3 -m venv "$root/.venv"
  "$root/.venv/bin/pip" install --quiet --disable-pip-version-check --retries 5 --timeout 30 \
    -e "$root" ||
    unavailable "cannot install the compiler package into $root/.venv"
  unfinished=""
fi

npx --no-install tsx scripts/c11/verify-semantic-compiler.ts "$root"
