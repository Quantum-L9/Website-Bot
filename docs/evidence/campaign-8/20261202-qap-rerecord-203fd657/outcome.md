# Outcome

| Field | Content |
|---|---|
| Run | `SEO_BOT_DIR=…/seo-bot-cta npx tsx scripts/quality/record-replay-qap.ts` at 20:25Z, then `npm run e2e:replay:qap` 20:26–20:31Z |
| Purpose | Re-record the QAP replay after `primary_cta.destination_route` and the regex-free `routeActionPath` changed the shared contract identity, then prove the replay against the integrated code |
| Revisions | Website-Bot branch `f5b68a8` with `main` `1ebb8b0` merged; SEO-Bot branch `14d572c` (merged as `3605abc`). Shared contract set digest `203fd657e27c7795efd8561175b9a125d4fabca7d28fa139d794860c25cfd14f`, identical in both checkouts |
| Mode and input | local-proof, recorded providers only, served from `fixtures/replay-qap/` |
| Recording result | pipeline exit 0; both injected faults exercised (`structured-content-502`, `structured-content-422`); `unused` empty; `refused` 0; every SEO-Bot status 2xx |
| Replay result | 8/8 passed, 293.1 s: hygiene, seal, (a), (b), (c), (d), (e), (f) |
| Fixture drift | `04-structured-content.json` changed only in `produced_at`; `02-preflight.json` changed only its id, timestamp and contract digest; the blueprint response reflects current SEO-Bot rules (`guaranteed roi` forbidden; the guarantee topic no longer required) |
| Spend | 0 live calls, 0 USD |

The contract change is backward-compatible: `destination_route` is optional, and a contract without it resolves exactly as before. `routeActionPath` returns the same value for `/`, `//` and `/contact//`; it no longer uses a regex, so CodeQL's polynomial-scan finding does not apply.
