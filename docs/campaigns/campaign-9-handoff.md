# Campaign 9 handoff (2026-12-01, about 6:10 PM EST)

Campaign 9 is **not finished**. The swarm was wound down because the operator's account budget ran out. This is the brief for the next CTO session. Specification: `campaign-9-live-proof-and-visual-quality.md`. Audit findings: issue #387.

## 1. Where the campaign stands

| Gate | State |
|---|---|
| G1 one live run completes | Met (live runs 5 and 7-resume) |
| G2 two consecutive live runs complete, both judges report | **Not met.** Run 8 failed in `site-quality-check`. The visual judge returns mostly inconclusive verdicts on real replies |
| G3 operator has seen screenshots and approved or named changes | Partly. Gallery 3 was seen; the operator chose the "Get AI Here" call to action (D15) and visual changes 2 to 5 (D16). New screenshots are owed after the design stack merges |
| G4 cost report matches provider records | Not checked. Known defects: prints "0 repairs"; prints "CAP NOT FULLY ENFORCED" on resume (AUD2-D4) |

Live runs used: 6 of the 10 allowed under D9. Four replays of saved content on 2026-12-01 cost about 1.70 USD more.

## 2. Why each live run found one new failure

The read-only audit (issue #387, finding AUD2-D3) found the cause. Website-Bot's `site-quality-check` applies six rules to written copy that SEO-Bot never checks: run-on text in body copy and in controls, controls as body copy, heading equals business name, the route word-count floor, and cross-client literals. SEO-Bot accepts the copy, the build fails at the end, and nothing can repair it there. The fix is to run the same rules inside SEO-Bot's existing single repair, with a parity test (lane LIVE-F-14).

**Do not run another full live build until the items in section 3 are merged and a replay of saved content passes.** The operator asked for audit-first work, not one fix per run.

## 3. Open work, in priority order

| Rank | Finding (issue #387) | Lane | State at wind-down |
|---|---|---|---|
| 1 | AUD2-D3, D2: late content rules with no earlier check | LIVE-F-14, SEO-Bot then Website-Bot | In progress, see section 4 |
| 2 | AUD2-S1, S2: a spec fact repeated on one page is terminal | LIVE-F-13, SEO-Bot | Just assigned |
| 3 | AUD2-F2, D1, F11: templates fall back to a component name or the business name | #379, #386, one more stacked PR | #379 and #386 published; D1 and F11 not published |
| 4 | AUD2-F10: one blank judge field fails the build; judge mostly inconclusive; no per-evaluation report | VQA-2, #388 | Published, checks failing |
| 5 | AUD2-F9: one 429 or 5xx from SEO-Bot ends the run | VQA-2 | Not started |
| 6 | AUD2-S3 to S8, D4, F12 | LIVE-F-13, VQA-2 | Not started |
| - | AUD2-F6, F7, F8 | Unassigned | Not started |

Replay evidence for rank 3 (CTO integration, main plus #379 at `98493dc`, content from live runs 7 and 8): `site-quality-check` failed with `internal-label-visible` on 3 and 6 sections, plus `heading-equals-business-name` and `controls-as-body-copy`. Content from runs 5 and 6 completed on the same code. On those two completed builds the visual judge gave 15 and 14 inconclusive verdicts out of 17.

## 4. Open pull requests at wind-down

Snapshot taken at wind-down, while the agents were still publishing their last work. Each agent was told to publish what it had and end with a `CTO-STATUS: stood-down` line listing its pull requests and anything unfinished; read those lines in the sessions of section 8 for the final state. Audit verdicts for #379, #386 and #388: UNKNOWN at the time of writing. Pull requests titled as dependency updates are Dependabot's.

| Pull request | Head | Base | Checks | Title |
|---|---|---|---|---|
| SEO-Bot #190 | `dfbeccd` | `main` | neutral=1 skipped=6 success=21 | chore(deps): Bump the npm-minor-patch group across |
| SEO-Bot #204 | `74b4ac9` | `main` | failure=7 neutral=1 skipped=3 success=14 | chore(deps): Bump zod, @infisical/sdk and openai |
| Website-Bot #366 | `25641ad` | `main` | neutral=1 skipped=4 success=23 | chore(deps): Bump undici from 8.12.4 to 8.13.1 in |
| Website-Bot #379 | `000cb17` | `main` | cancelled=1 skipped=3 success=30 | DES-1 PR 2: one hero system, brand lockup, section |
| Website-Bot #382 | `b31f1b0` | `main` | neutral=1 skipped=4 success=23 | chore(deps): Bump minimatch and eslint |
| Website-Bot #386 | `fc5c727` | `agent/des-1/visual-system` | cancelled=1 skipped=2 success=12 | fix(template): eyebrows are labels and heading-les |
| Website-Bot #388 | `a697c0b` | `main` | cancelled=1 failure=3 skipped=3 success=27 | VQA-2: every visual judge failure mode is recorded |

Merge order for the design stack: #379, then #386, then the D1/F11 pull request. None of these three has an audit verdict at wind-down unless the table says so.

## 5. Merged in Campaign 9

SEO-Bot: #189, #191 to #203, #205. Website-Bot: #367 to #376, #378, #380, #381, #384, #385.

## 6. Waiting on the operator

- The Cognito Forms URL for the contact form (D15). One offline replay re-record is due when it arrives.
- Approval of the six guardrail phrase lists (D17), and a go-ahead to audit the other ten guardrails.
- Issue #377 for the Infisical keeper: `DAILY_SPEND_CAP=10`, `SEO_BOT_URL`, the empty folder for boot case 3c, pruning unused secrets.
- Dependabot pull requests SEO-Bot #190 and Website-Bot #366: held until two clean runs.

## 7. How to resume

1. Activate CTO mode from the governance clone and read this file, issue #387 and the Campaign 9 specification.
2. Agents and their last lanes are in section 8. Their sessions keep their context; send `CTO ASSIGN` or `CTO REMEDIATE` to continue a lane, or launch new agents with `cto_mode.py launch-spec`.
3. Send each open pull request to an audit agent before merging. Pool cap is four coding agents and one audit agent.
4. After the design stack merges: run `npm run visual:gallery:qap` and send the operator the screenshots (plan step 2).
5. Before any full live run: replay saved content through the new code. A resume refuses when the spec changed (`RESUME_INPUT_CHANGED`), so a replay of older content needs the spec it was built from. The committed harness from #385 is under `scripts/acceptance/`; it has not yet been run live.
6. Then two consecutive live runs (G2), the operator's design decision (G3), the visual-regression baseline (VIS-2), and the final build.

Standing rules: no DataForSEO; judges stay advisory and must give reasons; no gate is weakened; the content repair bound stays one; no force-push, no `.gitleaksignore`, no skipped tests; every build run is recorded under `docs/evidence/`; secrets are never printed.

## 8. Pool record

| Agent | Session | Last lane |
|---|---|---|
| Design | `session_01X2K62GZXaUPvwXez5pRMTJ` | DES-1: #379, then D1/F11 stacked on #386 |
| Repair | `session_01X2K62GbvwR41idFroEpqzG` | LIVE-F-12 (#386), then LIVE-F-13 |
| Cost | `session_01X2K62Jm5ujpn2SHyAadsEQ` | VQA-2 (#388) |
| Screenshots and harness | `session_01X2K62KCxPy7WE2xwj2F29E` | LIVE-F-14 |
| Audit | `session_01X2K62JdguwGBGkXQPwjZkn` | AUD-2: findings in #387; audit of #379, #386, #388 |
| CTO | `session_01X2K62HFQRsA8xiS9Sp3fsP` | This handoff |

The first auditor (`session_01X2K62Jm6Qdy2yuQ4v2V1Th`) is archived.

## 9. Not recorded in the repository

The CTO's scratch copies of live-run and replay state (built sites, quality reports, scrubbed logs) lived in the session container and are lost when it is reclaimed. Evidence records for live runs 3 to 8 are under `docs/evidence/campaign-9/`. The four replays of 2026-12-01 have no evidence record beyond section 3 of this file.
