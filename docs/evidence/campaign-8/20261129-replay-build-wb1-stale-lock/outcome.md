# Outcome: WB-1 resume replay that exposed a stale evidence-index lock

| Field | Content |
|---|---|
| Run | build `replay-build`, 2026-11-29 16:20:52–16:21:48 UTC, lane WB-1 (agent C) |
| Purpose | WB-1 acceptance "a run killed after the SEO-Bot leg resumes to a release receipt with zero new blueprint requests" (`tests/e2e-replay/pipeline-replay-resume.test.ts`) |
| Revisions | Website-Bot `2529176` plus the uncommitted PR-7 change set (image `generatedAt`, resume output directory); SEO-Bot not run (loopback replay of committed fixtures) |
| Mode and input | `local-proof --redesign`, spec `fixtures/replay/replay-spec.yaml`; SEO-Bot, DeepSeek, Gemini and donor pages replayed (`fixtures/replay` + `tests/quality/replay-overlay`); no live provider, no spend |
| Result | failed: the resumed run exited 1 at its first evidence write |
| Failure | `evidence index is locked by another writer`. The first run was SIGKILLed while it held `<evidence root>/.evidence-index.lock`; the lock outlived the process, so every resume of the build would fail the same way |
| Measurements | first run killed after `redesign-content-authority` checkpointed; resume failed in under 15 s; 0 SEO-Bot POSTs in the resume |
| Gates | none reached in the resume |
| Follow-up | fixed in the PR-7 change set: the lock records its holder's pid and a lock whose holder is gone (dead pid, or no pid and older than 30 s) is broken; a live holder is still respected (`tests/unit/wb-1-evidence-lock.test.ts`) |
