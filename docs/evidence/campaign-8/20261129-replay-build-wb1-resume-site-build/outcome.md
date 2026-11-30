# Outcome: WB-1 resume after site-build (replay)

| Field | Content |
|---|---|
| Run | build `replay-build`, 2026-11-29 ~16:24–16:30 UTC (three consecutive runs, all passed; two earlier runs failed, see below), lane WB-1 (agent C) |
| Purpose | WB-1 acceptance: a run killed after site-build resumes to a release receipt; no CHECKPOINT_INVALID; the generated site lands in the same output directory |
| Revisions | Website-Bot `2529176` plus the PR-7 change set (this PR); SEO-Bot not run (loopback replay, baseline `2cb3838`) |
| Mode and input | `local-proof --redesign`, spec `fixtures/replay/replay-spec.yaml`, first run with `--output-dir`, resume without it; all providers replayed; no live provider, no spend |
| Result | completed: SIGKILL once `site-build` checkpointed; `--resume replay-build` reached a release receipt, no CHECKPOINT_INVALID, `Generated source:` is the original output directory |
| Failure | earlier runs on the same day failed before the PR-7 fixes: (1) image planning/generation re-stamped `generatedAt` with the resume's start time, so the assembler saw changed `image_assets` and rebuilt; (2) with no `--output-dir` the re-run assembler built into `build/sites/<client>` instead of the build's directory. Both fixed in this PR |
| Measurements | resume: 0 paid SEO-Bot requests; the SEO-Bot leg reused; site-build refused on `dependency digest changed (assembly)` and rebuilt locally (no spend); ~35 s per case |
| Gates | rendered-site validation, site-quality check and release receipt re-ran and passed; no waiver |
| Follow-up | REDESIGN always re-assembles on resume (`SiteAssemblerStage.canResume`, WB-GLUE-01), and the new assembly manifest makes site-build rebuild. The runner now fingerprints the assembler's inputs, so that rule could be lifted; `SiteAssemblerStage.ts` is outside lane WB-1 (CTO decision) |
