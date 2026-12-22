# Live local-proof acceptance harness

Proves Campaign 9 definition-of-done item 5, "Repeatable"
([campaign document](../../../docs/campaigns/campaign-9-live-proof-and-visual-quality.md), lane LIVE-H).
The live run is a committed, hand-run harness that writes its own evidence
record. It does not depend on a scratch script.

It is run by hand. It spends real money on live DeepSeek calls from both bots,
and it needs Docker and both runtime identities. It is not part of
`repo-test-fast`, `Repo.mk` or any CI workflow.

## What it does

1. **Checks preconditions** before anything starts. `--dry-run` stops after this step and prints the plan; it spends nothing.
   - The six bootstrap variables are present (checked by name only).
   - The Docker daemon answers. After a container resume it is often down, and the harness says so.
   - The SEO-Bot checkout is clean and has `docker/Dockerfile`.
   - The Website-Bot checkout is clean, except for new files under `docs/evidence/`.
   - The spec does not set `market_research: requested`, and no flag names DataForSEO.
   - The client has a compile request: its only committed one, or the one `--compile-request` names (the QAP client has several, so it must be named).
   - The cap is not below `LLM_BUILD_BUDGET_USD`, which preflight would refuse after the stack is already up.
   - No evidence record would be overwritten.
2. **Boots SEO-Bot once.** The stack ([`../infisical-boot/lib/stack.mjs`](../infisical-boot/lib/stack.mjs)) uses the same technique as the Infisical boot harness:
   - a private network, with a relay for a loopback HTTPS proxy and the egress CA mounted;
   - the image built from `$SEO_BOT_CHECKOUT/docker/Dockerfile`;
   - `redis:7-alpine` and `postgres:16-alpine` under the aliases `redis` and `postgres`;
   - migrations run;
   - the server started with only its Infisical bootstrap plus egress variables, on `127.0.0.1:3100`.

   It waits until `/health` reports healthy; it never waits on a marker file.
3. **Runs N builds back to back** against that one stack. Each build runs `scripts/preflight-website.ts --spec=<QAP> --compile-request=<request> --mode=local-proof --redesign --build-cap-usd=<cap> --budget-usd=<cap>` with its own evidence and output directories, in the private work directory.
   - The child process gets only system basics, the egress variables, `NO_PROXY` for loopback, and the un-prefixed website-bot bootstrap with `INFISICAL_REQUIRED=true`.
   - With `--resume-once`, a failed build is resumed once (`--resume=<id>`, same directories), and both passes are recorded.
   - A build that still fails stops the series, so no further money is spent on a known defect.
   - SEO-Bot's `/health` is checked again before every build.
4. **Tears everything down** on success, failure or interrupt, and verifies that nothing named with the run's prefix remains.
5. **Writes one `outcome.md` per build** in the [`docs/evidence/README.md`](../../../docs/evidence/README.md) format, from the build's own records:
   - the revisions of both repositories;
   - the result and the furthest completed stage, and the stage that stopped it;
   - the exact failure lines, scrubbed;
   - wall time, stage attempts and passes;
   - the combined cost report from `build-economics.json`, exactly as `scripts/build-economics-report.ts` prints it: Website-Bot by class, SEO-Bot by provider and operation, measured against unresolved;
   - the site-quality verdict, with counts by rule and severity;
   - for each judge, a summary: verdict, enforcement and effect, per-trial counts, per-evaluation reason counts, verdict reason codes, and finding counts by severity.

   Each record states whether the acceptance target was met: N consecutive completed builds, with no resume.

## Run

```bash
npm ci
bash scripts/c11/install-semantic-compiler.sh   # then export L9_SEMANTIC_COMPILER_ROOT
SEO_BOT_CHECKOUT=/path/to/SEO-Bot npm run acceptance:live-local-proof -- --dry-run --runs=2 --cap-usd=10 \
  --compile-request=semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml
SEO_BOT_CHECKOUT=/path/to/SEO-Bot npm run acceptance:live-local-proof -- \
  --runs=2 --cap-usd=10 --resume-once \
  --compile-request=semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml \
  --build-id-prefix=c9-live --first-number=8 \
  --evidence-dir=docs/evidence/campaign-9/20261201-live-{n}
```

| Flag | Meaning |
|---|---|
| `--runs=N` | Number of consecutive builds (1 to 10; decision D9). Default 1 |
| `--cap-usd=X` | Per-build cap, passed as both `--build-cap-usd` and `--budget-usd`. Default 10. Refused below `LLM_BUILD_BUDGET_USD` |
| `--resume-once` | Resume a failed build once |
| `--build-id-prefix=P`, `--first-number=K` | Build ids are `P-K`, `P-(K+1)`, … |
| `--evidence-dir=D` | Where each build's `outcome.md` is written. Must contain `{n}` (replaced by the build's number) when `--runs` > 1. Without it, records stay in the work directory |
| `--spec=S` | Spec path. Default: the QAP spec |
| `--compile-request=R` | The compile request to build. Required when the client has more than one |
| `--seo-bot-checkout=C` | Overrides `SEO_BOT_CHECKOUT` |
| `--dry-run` | Check preconditions and print the plan; spend nothing |

Any other flag is refused, including any flag that names DataForSEO. Exit status:
- 0: the acceptance target was met;
- 1: it was not met, or a dry-run precondition failed;
- 2: refused before starting.

Variables are the same as the [Infisical boot harness](../infisical-boot/README.md):
- the six bootstrap variables;
- optionally `INFISICAL_BOOT_DOCKER`, `INFISICAL_BOOT_GIT`, `INFISICAL_BOOT_WORKDIR`, `INFISICAL_BOOT_CA_FILE` and `HTTPS_PROXY`.

## Secret handling

The same rules as [`../infisical-boot/README.md`](../infisical-boot/README.md#secret-handling):

1. **Values stay in memory.** Both projects are read in-process, only to build the scrubber and the postgres credentials. The postgres credentials reach only the `docker run` for postgres, passed by name.
2. **Containers and the build process get values by name, never on a command line or in a file.** Containers get them with `-e NAME`; the build process gets them through its environment. No environment is ever printed.
3. **Build output is never written raw.**
   - It is captured in memory.
   - Only scrubbed logs are written, to the private (0700) work directory outside both repositories.
   - Progress lines are scrubbed before they are printed.
4. **Every `outcome.md` is scrubbed before it is written, then checked.** If any registered secret value would remain, the write is refused (`writeScrubbed`).
5. **No model output reaches evidence.** Judge reports are summarised as counts, verdicts and reason codes only. No observed text, no received excerpt and no raw model output is copied into a record.
