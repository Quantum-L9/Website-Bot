# Replay build: WB-2a baseline on main

| Field | Content |
|---|---|
| Run | `replay-build` (replay build ID), 2026-11-29 about 16:00Z UTC (exact start not captured; the run's `build/` evidence was overwritten by the next run), lane WB-2a (pool agent G) |
| Purpose | Baseline for WB-2a acceptance: shows the committed replay passes on unmodified `origin/main` before any lane change |
| Revisions | Website-Bot `242632f` (`origin/main`). No SEO-Bot revision: recorded replay fixtures |
| Mode and input | `local-proof` via `npm run quality:replay`; spec `fixtures/replay/replay-spec.yaml`; overlay `tests/quality/replay-overlay`; recorded providers only |
| Result | First attempt failed before any stage ran: `better-sqlite3` had no native binding because the local install used `npm ci --ignore-scripts` without `npm rebuild better-sqlite3` (environment defect in this container, not the code; `repo-setup` rebuilds it). After the rebuild: completed, pipeline exit 0; quality check STATUS PASS |
| Failure | Attempt 1: `Could not locate the bindings file` (better-sqlite3), pipeline exit 1, no stage reached. Attempt 2: none |
| Measurements | Not captured for attempt 2: the next run overwrote `build/site-quality/replay/evidence`. No live provider was reached |
| Gates | Attempt 2: site-quality checker PASS, `/` 375/300 words, `/contact` 87/60 words, 0 findings |
| Judge reports | None; no LLM judge ran |
| Follow-up | None |
