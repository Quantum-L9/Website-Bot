# Infisical boot acceptance: run 1 (harness development, failed)

| Field | Value |
|---|---|
| Run | `trial1`, 2026-11-29T22:54:15Z to 22:54:18Z (UTC), lane ACC-1 |
| Purpose | Campaign 8 definition-of-done item 5 (D4, RC7); first execution of the harness |
| Revisions | Website-Bot `56df814de6c3be92b68d331a25f301fa6c39b2d7` plus the uncommitted harness (before `d025046`); SEO-Bot `5a92d150d27fb4ccef1f2f375312e3a10201b72a` (= origin/main) |
| Mode and input | `scripts/acceptance/infisical-boot/run.mjs`; no paid provider call, no site build |
| Result | failed; furthest step: in-process Infisical read of both projects (succeeded) |
| Failure | `SEO-Bot image build failed`: docker reported `resolve : lstat docker: no such file or directory`. Harness defect: `-f docker/Dockerfile` resolved against the harness's working directory instead of the SEO-Bot checkout. Fixed by passing the absolute path; no bot was involved. |
| Measurements | 2.5 s wall time; no container started |
| Gates | no case ran |
| Judge reports | none: no LLM judge runs in this lane |
| Follow-up | none beyond the harness fix (run 2) |

Teardown verified: no container, network or volume named `l9acc-trial1*` remained. No secret value appears in this record.
