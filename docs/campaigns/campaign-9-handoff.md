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
| 1 | AUD2-D3, D2: late content rules with no earlier check | LIVE-F-14: SEO-Bot #207, Website-Bot #390 | Published, not merged; D2 not done |
| 2 | AUD2-S1, S2: a spec fact repeated on one page is terminal | LIVE-F-13: SEO-Bot #206 | Published, not merged |
| 3 | AUD2-F2, D1, F11: templates fall back to a component name or the business name | #379, #386, #391 | Published, not merged |
| 4 | AUD2-F10: one blank judge field fails the build; judge mostly inconclusive; no per-evaluation report | VQA-2: #388 | Published, green, not merged |
| 5 | AUD2-F9: one 429 or 5xx from SEO-Bot ends the run | #392 | Published, not merged |
| 6 | AUD2-S3 to S8, D4, F12 | SEO-Bot #208 (partial), #393 (D4) | Partly published; F12 not started |
| - | AUD2-F6, F7, F8 | Unassigned | Not started |

Replay evidence for rank 3 (CTO integration, main plus #379 at `98493dc`, content from live runs 7 and 8): `site-quality-check` failed with `internal-label-visible` on 3 and 6 sections, plus `heading-equals-business-name` and `controls-as-body-copy`. Content from runs 5 and 6 completed on the same code. On those two completed builds the visual judge gave 15 and 14 inconclusive verdicts out of 17.

## 4. Open pull requests at wind-down (final, about 6:45 PM EST)

Every agent has stood down and reported no unpushed work. Nothing below is merged. All have green checks unless stated. Audit verdicts are from the audit agent (AUD-2); "none" means the pull request was published after the audit stopped.

| Order | Pull request | Head | Closes | Audit | Notes |
|---|---|---|---|---|---|
| 1 | Website-Bot #379 | `000cb17` | Design changes 2 to 5 | MERGE | Base main |
| 2 | Website-Bot #386 | `fc5c727` | AUD2-F2, D2: heading-less sections, eyebrows as labels; template adversarial tests | MERGE (F1 still open) | Stacked on #379; merge #379's new head into it first |
| 3 | Website-Bot #391 | `d10d88c` | AUD2-D1, F11: no heading or label falls back to a name | none | Stacked on #386. The selector on the D1 finding is not done (it is in `checks.ts`, outside that lane) |
| 4 | Website-Bot #388 | `4fc6464` | AUD2-F10; `visual-qa-report.json` per evaluation | MERGE once green (it is) | Root cause of the inconclusive judge verdicts: see the cost agent's stood-down line |
| 5 | Website-Bot #392 | `41e88d7` | AUD2-F9: one bounded retry on a transient SEO-Bot failure | none | Stacked on #388 |
| 6 | Website-Bot #393 | `e600157` | AUD2-D4: cost-cap line on resume | none | Stacked on #392; checks were still running |
| 7 | SEO-Bot #206 | `4f41cc7` | AUD2-S1, S2: a verified fact quoted twice on one page | none | Base main |
| 8 | SEO-Bot #208 | `70ffa09` | Part of AUD2-S5, S7, S8, S4 | none | Partial. Not done: S7f, rest of S8. S6, S7a, S3 and the Website-Bot half of S4 wait on a CTO answer |
| 9 | SEO-Bot #207 then Website-Bot #390 | `78c14bd`, `dde1d1b` | AUD2-D3: the late content rules run inside SEO-Bot's repair, with the parity check | none | Merge #207 first, deploy both together (new contract digest). Two preflight fixtures were re-recorded and need a CTO decision. The D2 rule fix and the nav-label field are not in either |
| - | Website-Bot #389 | `6f5235d` and later | This handoff | - | The operator asked that it not be merged |

Held Dependabot pull requests: SEO-Bot #190 and #204 (#204 has failing checks), Website-Bot #366 and #382.

Open questions the agents left for the next CTO: where the D1 finding's selector goes; whether re-recording the two preflight fixtures is acceptable; the SEO-Bot gate items S6, S7a, S3 and half of S4; the release-receipt contract for a judge with no verdict. AUD2-F6, F7, F8 and F12 are not started.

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
