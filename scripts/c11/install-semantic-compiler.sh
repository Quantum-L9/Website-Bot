#!/usr/bin/env bash
# L9_META: layer=script, role=install_semantic_compiler, status=active, version=1.0.0
#
# D-20 Q-2 / D-23: install the L9 semantic compiler from git at the pin in
# config/semantic-compiler.json, then verify the checkout sha and the installed package digest
# (scripts/c11/verify-semantic-compiler.ts). There is no vendored copy and no floating ref.
#
#   L9_SEMANTIC_COMPILER_TOKEN  read access to the compiler repository (CI secret). An existing root
#                               that verifies is used as is; with a token, one this script made at
#                               another pin is replaced. Anything else in its place is refused.
#                               Without a token the public repository is fetched anonymously
#   L9_SEMANTIC_COMPILER_ROOT   where the checkout lives (default
#                               ${RUNNER_TEMP:-${TMPDIR:-/tmp}}/l9-semantic-compiler-engine). It must lie
#                               outside this repository: E11 (Website-Bot holds no compiler copy) scans
#                               the working tree, so a root inside it is refused, typed.
#
# Fails typed (exit 2, COMPILER_UNAVAILABLE / COMPILER_REALIZATION_FAILED), never skips.
set -euo pipefail

# A git hook runs with these set, and every git call below would then work on that repository.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY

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
if [[ "$root" == "/" ]]; then
  unavailable "compiler root / is the whole file system; name a directory of its own (L9_SEMANTIC_COMPILER_ROOT)"
fi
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

verify() {
  npx --no-install tsx scripts/c11/verify-semantic-compiler.ts "$root"
}

# Whether the root is a checkout this script made and nobody worked in since: fetched from the compiler
# repository, still at the commit it was fetched for, with no branch, tag or stash, and with no file
# beside the repository's own but what the install and the compiler leave there.
is_own_checkout() {
  local head fetched state
  [[ -d "$root/.git" && ! -L "$root/.git" ]] || return 1
  head="$(git -C "$root" rev-parse --verify --quiet HEAD)" || return 1
  fetched="$(cat -- "$root/.git/FETCH_HEAD" 2>/dev/null)" || return 1
  [[ "$fetched" == "$head"[[:space:]]*"/${repository}" ]] || return 1
  [[ -z "$(git -C "$root" for-each-ref || echo unread)" ]] || return 1
  state="$(GIT_OPTIONAL_LOCKS=0 git -C "$root" status --porcelain --ignored --untracked-files=all)" || return 1
  [[ -z "$(grep -vE '^!! (\.venv/|(.*/)?[^/]+\.egg-info/|(.*/)?__pycache__/)' <<<"$state")" ]]
}

is_empty_or_absent() {
  [[ ! -e "$root" && ! -L "$root" ]] || { [[ -d "$root" ]] && [[ -z "$(ls -A -- "$root")" ]]; }
}

# One rename, which takes the place of an empty directory and refuses any other (mv would move into it).
rename_to() {
  python3 -c 'import os, sys; os.rename(sys.argv[1], sys.argv[2])' "$1" "$2" 2>/dev/null
}
inode() {
  ls -di -- "$1" 2>/dev/null | awk '{ print $1 }'
}

# One install at a time beside this root: the next one waits here, and then finds this one's checkout.
mkdir -p "$(dirname -- "$root")"
{ exec 9<"$(dirname -- "$root")" && python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX)'; } ||
  unavailable "cannot lock $(dirname -- "$root") against a second install"

# What is there is read before anything is replaced: a checkout at the pin is used as it is, and only
# with a token is one at another pin replaced, if this script made it.
if is_empty_or_absent; then
  install_compiler=1
elif [[ ! -d "$root/.git" ]]; then
  unavailable "$root exists, is not empty and holds no compiler checkout; it is left as it is"
elif [[ -n "${L9_SEMANTIC_COMPILER_TOKEN:-}" ]] && ! verify >/dev/null 2>&1; then
  is_own_checkout ||
    unavailable "$root holds a checkout this script did not make, or that was worked in; it is left as it is"
  install_compiler=1
fi

if [[ -n "${install_compiler:-}" ]]; then
  # Every exit but a finished install, an interrupt included, removes what this run made and puts back
  # what it moved aside. A root is known as this run's own by its inode, not by its name.
  finished=""
  unfinished=""
  made=""
  aside=""
  settle() {
    if [[ -z "$finished" ]]; then
      if [[ -n "$unfinished" && -e "$unfinished" ]]; then rm -rf -- "$unfinished"; fi
      if [[ -n "$made" && "$(inode "$root")" == "$made" ]]; then rm -rf -- "${root:?}"; fi
    fi
    if [[ -n "$aside" && -d "$aside" ]] && ! rmdir -- "$aside" 2>/dev/null; then
      if [[ -n "$finished" ]] || ! is_empty_or_absent; then
        rm -rf -- "$aside"
      elif ! rename_to "$aside" "$root"; then
        echo "the old checkout is kept in $aside" >&2
      fi
    fi
  }
  trap settle EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  unfinished="$(mktemp -d "${root}.XXXXXX")"
  made="$(inode "$unfinished")"
  chmod 755 "$unfinished"
  # Without the lock: what git leaves running must not hold it.
  fetch_pin "$unfinished" 9<&-
  if ! is_empty_or_absent; then
    is_own_checkout || unavailable "$root changed while the compiler was fetched; it is left as it is"
    aside="$(mktemp -d "${root}.XXXXXX")"
    rename_to "$root" "$aside" || unavailable "cannot move the old checkout $root aside"
  fi
  rename_to "$unfinished" "$root" ||
    unavailable "$root was filled while the compiler was fetched; it is left as it is"
  python3 -m venv "$root/.venv"
  "$root/.venv/bin/pip" install --quiet --disable-pip-version-check --retries 5 --timeout 30 \
    -e "$root" ||
    unavailable "cannot install the compiler package into $root/.venv"
  verify
  finished=1
else
  verify
fi
