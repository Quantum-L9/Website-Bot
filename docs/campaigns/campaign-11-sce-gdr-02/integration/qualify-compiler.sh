#!/usr/bin/env bash
# L9_META: layer=evidence, role=compiler_qualification_reproducer, status=active, version=1.0.0
#
# Campaign 11 lane L6 part 6a. Reproduces compiler-qualification.yaml.
# It realizes the SCE-GDR-01 compile requests from a clean output root, using the compiler's
# public CLI only. It works in a fresh `git archive` export of Website-Bot HEAD, so the
# committed realized/sce-gdr-01/** tree is never written.
#
# usage: qualify-compiler.sh <compiler-sha> <work-dir> [runs]
#   <compiler-sha>  full sha to qualify, e.g. 9294e4ef50621e922fb3d68335c1f9d36a004a0a
#   <work-dir>      a directory that does not exist yet
#   [runs]          number of clean-root realizations (default 2)
# env: L9_SEMANTIC_COMPILER_REPO  a clone of Quantum-L9/l9-semantic-compiler-engine holding <compiler-sha>
#      WEBSITE_BOT_ROOT          Website-Bot checkout (default: git toplevel of this script)
#
# Prints one "<run> <file-digest-list sha256>" line per run, then the per-file sha256 lists
# against the committed tree. Exit 0 means every run completed; the verdict is read from the diff.
set -euo pipefail
SHA=${1:?compiler sha}; WORK=${2:?work dir}; RUNS=${3:-2}
REPO=${L9_SEMANTIC_COMPILER_REPO:?set L9_SEMANTIC_COMPILER_REPO}
WB=${WEBSITE_BOT_ROOT:-$(git -C "$(dirname "$0")" rev-parse --show-toplevel)}
CLIENTS="quantumaipartners_com supplementalinsurancepros_com"

if [[ -e "$WORK" ]]; then
  echo "work dir already exists: $WORK" >&2
  exit 1
fi
mkdir -p "$WORK/compiler"
# Install method: a non-editable pip install of the exported tree at the exact sha into a fresh venv.
git -C "$REPO" archive "$SHA" | tar -x -C "$WORK/compiler"
python3 -m venv "$WORK/compiler/.venv"
"$WORK/compiler/.venv/bin/pip" install -q "$WORK/compiler"
"$WORK/compiler/.venv/bin/pip" freeze > "$WORK/pip-freeze.txt"

(cd "$WB/realized/sce-gdr-01" && find . -type f | LC_ALL=C sort | xargs sha256sum) > "$WORK/committed.sha256"

for run in $(seq 1 "$RUNS"); do
  tree="$WORK/run$run"
  mkdir "$tree"
  git -C "$WB" archive HEAD | tar -x -C "$tree"
  for client in $CLIENTS; do
    # Clean root: the compiler records incremental state against an existing output root.
    rm -r "$tree/realized/sce-gdr-01/$client"
    (cd "$tree" && "$WORK/compiler/.venv/bin/python" -m l9_semantic_compiler compile \
      "semantic/sce-gdr-01/$client.compile-request.yaml" \
      | sed -e '${/^$/d}' > "realized/sce-gdr-01/$client.compile-result.yaml")
  done
  (cd "$tree/realized/sce-gdr-01" && find . -type f | LC_ALL=C sort | xargs sha256sum) > "$WORK/run$run.sha256"
  echo "run$run $(sha256sum < "$WORK/run$run.sha256" | cut -c1-64)"
done
echo "committed $(sha256sum < "$WORK/committed.sha256" | cut -c1-64)"
for run in $(seq 1 "$RUNS"); do
  echo "== committed vs run$run"
  diff "$WORK/committed.sha256" "$WORK/run$run.sha256" || true
done
