# M5-R15: correct the stale DesignIntelligenceStage citations in the legacy-responsibility inventory

Campaign `wb-c11-sce-gdr-02`, sub-campaign M5 (legacy retirement), record `wb-c11-sce-gdr-02-m5`. Master CTO ASSIGN, decision M5D-2. Fix-first lane.

Brief-SHA256: a056f2e958c7b17b28bc6518d245d24ea56a759af814ea9b1bc0f473aabb66ed

Base: Website-Bot `main` at `d253e1dde2aa815f7c0b264ccaaba644bc850566`.

## Defect

`tests/unit/c11-integration-inventory.test.ts` test 4, "legacy-responsibilities: shape, classification and citations", is red on `main`. #430 (`82cb339`, C11 L8 presentation authoring through `DesignIntelligenceStage`) inserted lines into `src/stages/DesignIntelligenceStage.ts`, so two citations in `integration/legacy-responsibilities.yaml` that point into that file no longer hold their anchor at the cited line.

| Row | Anchor | Cited line | Actual line on `main` (and on #442 head) |
|---|---|---|---|
| R-15 | `ctx.designTokens = { ...ctx.designTokens, ...layout }` | 657 | 674 |
| R-16 | `private async generateTokens(` | 834 | 858 |

The test aborts at the first failing assertion, so on `main` only R-15 is reported; R-16 surfaces once R-15 is corrected. A scan of every `{path, line, anchor}` citation in `integration/*.yaml` found no other stale citation.

## Change

Only the `line` value of those two citations changes. No row, classification, path, anchor or other citation changes. The citation grammar (`Citation = { path; line; line_end?; anchor }`, `checkCitation` requires an integer `line >= 1`) has no symbol-only form, so the line is updated rather than dropped.

Scope note: the brief names R-15 only. R-16 is the same defect from the same commit in the same file; without it the brief's own acceptance criterion (the test passes in full) cannot hold, and FIX-FIRST forbids reporting ready over a red check. The R-16 line fix is recorded here and raised to the CTO.

No test is edited. No `src/**` change. No file of open PRs #439, #442 or #443 is touched. #442 edits `src/stages/DesignIntelligenceStage.ts` but leaves both anchors at 674 and 858, so this lane does not wait on it.

## Evidence

On `main` `d253e1dd`, `L9_MEMORY_MODE=disabled node --import tsx --test tests/unit/c11-integration-inventory.test.ts`:

```
not ok 4 - legacy-responsibilities: shape, classification and citations
  error: 'R-15[1]: anchor "ctx.designTokens = { ...ctx.designTokens, ...layout }" not in src/stages/DesignIntelligenceStage.ts:657-657'
# tests 9
# pass 8
# fail 1
```

With R-15 alone corrected:

```
not ok 4 - legacy-responsibilities: shape, classification and citations
  error: 'R-16[2]: anchor "private async generateTokens(" not in src/stages/DesignIntelligenceStage.ts:834-834'
# tests 9
# pass 8
# fail 1
```

At the PR head (R-15 and R-16 corrected), same command:

```
# tests 9
# pass 9
# fail 0
```

`make test-fast`: NOT RUN in this lane (the inventory test is not part of it; adding it is a non-goal).
