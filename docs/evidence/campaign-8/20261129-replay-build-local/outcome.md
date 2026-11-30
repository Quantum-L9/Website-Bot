# Outcome

| Field | Content |
|---|---|
| Run | `replay-build` (existing two-route replay, `npm run e2e:replay`), twice, 2026-11-29 15:58 UTC; lane V-1a (agent J) |
| Purpose | V-1a baseline: prove the existing harness runs in this container before reusing it |
| Revisions | Website-Bot `242632f`; SEO-Bot and l9-ci-core not involved |
| Mode and input | local-proof, `--redesign`, `fixtures/replay/replay-spec.yaml` with the `tests/quality/replay-overlay` content overlay, recorded providers |
| Result | failed both times at `competitive-intelligence` |
| Failure | `REDESIGN_IMPROVE requires exactly 10 qualified usable donors; bounded selection produced 0 from a pool of 10`; every donor logged `donor failed minimum evidence policy` |
| Measurements | about 2 s per run; 0 live provider calls; 0 spend |
| Gates | none reached |
| Judge reports | none: no judge ran |
| Follow-up | Environment, not product: the same revision is green in CI (E2E Replay on `242632f`, push run, success). Not investigated further; the QAP path buys no landscape and fetches no donor. |
