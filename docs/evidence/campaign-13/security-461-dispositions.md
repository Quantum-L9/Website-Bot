# Nightly security findings (issue #461): dispositions

Source: issue #461, night 2026-12-19, commit `8b9df0348932` (CodeQL 43, Semgrep 2, gitleaks 6).
Each finding was read against the code. Nothing is suppressed, waived or baselined here; a
finding recorded as "not a defect" stays open in code scanning until its owner decides.
Closure of the fixed findings is confirmed by the next central scan, not by this file.

## Fixed in this change

| Finding | File | Cause | Fix |
|---|---|---|---|
| `js/double-escaping` | `scripts/golden-safehaven/build-receipt.mjs` | `&amp;` was decoded before the other entities, so `&amp;lt;` became `<` | `&amp;` is decoded last |
| `js/bad-tag-filter` | `scripts/golden-safehaven/build-receipt.mjs` | `</script >` or `</script foo>` did not close the stripped region | closing tags accept trailing whitespace and attributes |
| `js/identity-replacement` | `scripts/golden-safehaven/collect-seo-bot-evidence.mjs` | `name.replace("-", "-")` did nothing | removed |
| `github-pat` (2) | `tests/unit/failure-evidence.test.ts` | a token-shaped literal in a redaction test | fixture assembled at run time; the test now asserts on that exact value (the old assertion matched a different string) |

## Added 2026-12-29: run 52485176721

This section replaces the `github-pat` row under "Not a defect": the four alerts came back every
night, so the log that quotes the made-up value is removed. It is a 2.8 MB lint printout that nothing reads,
and git keeps it at `2a5bf377`.

| Finding | File | Cause | Fix |
|---|---|---|---|
| `github-pat` (4) | `docs/reports_and_test_results/08-15-2026/evidence/biome-lint-full.txt` | the log quoted the old fixture | file removed |
| `Object.assign` on a parsed object (18) | `siteProduct.ts` (10), `probe.ts`, `champion-request.ts`, `templates/sce-gdr-02/src/lib/presentation.ts.template` and its six compiled copies (6) | the target is merged from data read at run time | fields are named, or spread into a new object. None was reachable: every input is a file pinned by digest or this repository's own page. The compiled copies come from the compiler |

## Real defects, fix written, not yet publishable

Each of these is in a source file that feeds a stage fingerprint, so its fix must update
`config/stage-version-manifest.json` in the same change. The publication gate refuses any change to
that file while PR #456 is open, because #456 conflicts with `main` on it. The fixes and their
regression test are in this branch's history at `a85563ff` (with the manifest entries at `fc106c99`)
and are reverted here so the rest can merge. They land once #456 is refreshed or a waiver is recorded.

| Finding | File | Cause | Prepared fix |
|---|---|---|---|
| `js/double-escaping`, `js/bad-tag-filter` | `src/ingestion/PageExtractor.ts` | same two causes as above | same two fixes |
| `js/incomplete-url-scheme-check` | `src/ingestion/PageExtractor.ts` | scheme test was case-sensitive and lacked `vbscript:` | compared lower-cased with control characters removed; `vbscript:` added |
| `js/insecure-temporary-file` | `src/recursive/storage/json-store.ts` | temp file opened without exclusive create | `flag: "wx"`, mode `0600` |
| `js/file-system-race` | `src/provisioning/SpecDeploymentWriter.ts` | `existsSync` then `writeFileSync` for the backup | exclusive create, `EEXIST` tolerated |
| `L9-TS-PROTOTYPE-POLLUTION` | `src/pipeline/SpendLedger.ts` | a `spend_class` read back from disk indexed the totals unchecked | unknown class is refused |

## Not a defect, with the reason

| Finding | File | Reason |
|---|---|---|
| `github-pat` (4) | `docs/reports_and_test_results/08-15-2026/evidence/biome-lint-full.txt` | An archived lint log that quotes the same fake fixture line from the test above (an alphabet-sequence placeholder, lines 44665 to 44671). Not a credential. Archived evidence is not rewritten |
| `js/path-injection` (3) | `src/validation/rendered-site.ts` | `resolveDistFile` resolves under `root` and skips any path that is not `root` or below `root + sep` before `existsSync`/`statSync`/`readFileSync`. The server binds loopback for local validation |
| `js/clear-text-logging` (2) | `ContextResolver.ts`, `ValidationExecutor.ts` | The logged context holds environment variable **names** (`required_credentials`), never values; see the name-only list in CI run 50453665300 |
| `js/regex/missing-regexp-anchor` | `src/validation/placeholderPatterns.ts` | A detector that searches shipped text for placeholder URLs; it must match anywhere in the text |
| `js/regex/missing-regexp-anchor` | `tests/unit/site-assembler.test.ts` | Test assertion on output text; the file is removed by #456 |
| `js/incomplete-url-substring-sanitization` (11) | `tests/unit/*.test.ts` | `includes()` used as a test assertion on a known string, not as a sanitizer guarding a request |
| `js/http-to-file-access` (8) | crawler, design-reference acquisition, replay recorder, evidence scripts, `examples/` | Writing fetched pages to disk is the purpose of these modules; paths are derived from run directories, not from the response |
| `js/file-access-to-http` (2) | evidence collector script, `examples/` smoke script | Sending a local file to a configured endpoint is the script's purpose |
| `js/file-system-race` (6) | `tests/unit/normalize-spec.test.ts` (3), `scripts/assert-llm-live.mjs`, `scripts/golden-safehaven/capture-visual.mjs`, `src/stages/PostHogSnippetStage.ts` | Single-process test and build-step file handling inside a run-owned directory; no other writer has access |
| `js/insecure-temporary-file` | `packages/validation-executor/src/core/EvidenceCollector.ts` | Writes evidence under the run's evidence root, which a test places in the system temp directory; evidence is deliberately rewritten on a rerun |
| `L9-TS-PROTOTYPE-POLLUTION` | `scripts/acceptance/infisical-boot/run.mjs` | Keys come from the constant `IDENTITIES` and `BOOTSTRAP` tables in the same file |
