# Campaign 10: research port spec (F-003, F-006, Website-Bot side)

**Status:** builder spec for lane `c10-research-wb`. Standing hold: no paid call, recorded fixtures only.

| Field | Content |
|---|---|
| Input | Upstream repair pack at branch `claude-code-web/vibrant-brown-9m0qjq`, commit `63376e7`, `docs/campaigns/campaign-10/upstream-repair-pack/`: `HANDOFF.md` rows F-003 and F-006; `fresh-build-acceptance.md` item 1 |
| Base | Website-Bot `origin/main` `0e4b0a1` |
| Scope | `src/stages/CompetitiveIntelligenceStage.ts`, `src/intelligence/SeoBuildIntelligencePort.ts`, `src/intelligence/SeoBuildIntelligenceHttpClient.ts`, matching tests and stage-version manifest entries, `docs/campaigns/campaign-10/` |

## Defect (FACT, `origin/main` `0e4b0a1`)

- `src/stages/CompetitiveIntelligenceStage.ts:395-403`: without `seo_contract.target_keywords`, the seed queries are `` `${route.title} ${geography.primary_state}` `` for the first ten routes. Those are navigation labels, not research.
- `src/intelligence/SeoBuildIntelligenceHttpClient.ts:754-763`: the HTTP adapter maps every seed to `{ query, intent: "commercial" }`, so Website-Bot assigns search intent itself.
- No request carries the client's own domains, so SEO-Bot's already-supported `operator_exclusions` is never used. An own domain ranking first can become a donor.

## Acceptance criteria (verbatim from the CTO ASSIGN)

- **F-003:** Website-Bot stops deriving research seeds from route titles or nav labels and stops assigning intent itself. It forwards the client authority SEO-Bot needs to derive queries: verified business facts, offers, audience, route purposes and geography, all already in the DomainSpec, through the existing build-intelligence request.
  - SEO-Bot owns query derivation. The SEO-Bot research lane may propose a bot-interop field. Raise a CTO-QUESTION naming the exact field and version you need, and wait for the CTO's interface decision before changing a public shape. You may code against an internal adapter interface meanwhile.
  - Test: with a recorded fixture, no route-title or nav-label seed is sent.
- **F-006:** forward the already-supported `operator_exclusions` from verified client identity only: the canonical domain, `site_url`, source and known aliases present in the spec or verified config. Invent nothing, and hardcode nothing for QAP.
  - Test: the request carries the client's own domains, and an own domain at rank 1 cannot become a donor in an end-to-end recorded run.
- Replay fixtures: if a request shape change breaks a recorded replay seal (for example seo-bot/03 in replay-qap), raise a CTO-QUESTION before re-recording. Never edit sealed fixtures by hand.
- Nothing QAP-specific is in product code. Native tsc, Biome and targeted tests pass.

## Website-Bot design (lane-local)

1. **Research context.** The competitive-landscape request carries `research_context` (`l9.research-context/v1`), approved by the CTO on 2026-12-04 as an optional additive field, typed `CompetitiveLandscapeResearchContext` in `@quantum-l9/bot-interop` 1.8.0. Until the 1.8.0 source is copied in, the type is mirrored internally in `src/intelligence/research-context.ts`. It is built from DomainSpec authority only:
   - `offers` (1..20): `business_facts.service_lines`. With no declared offer, no context is sent and nothing is invented.
   - `audience` (0..10): `business_facts.decision_makers` and `value_proposition.target_customer`.
   - `business_facts` (0..50): the verified facts as key/value strings.
   - `routes`: each route with a purpose, as `{ route_id: slug, purpose, label: title }`. SEO-Bot uses the label only to reject nav-label seeds.
   - `service_area_model`: `business_facts.service_area_model` when it is one of `local`, `regional`, `national` or `remote_first`. It is never inferred from the niche or vertical.
2. **Seeds.** `seed_queries` carries only operator-declared `seo_contract.target_keywords`, and may be empty. The route-title fallback is deleted. SEO-Bot derives queries from the research context.
3. **Own-domain exclusions.** `operator_exclusions` is built only from verified identity in the spec: the host of `seo_contract.site_url` and the host of `assets.sourceSite.url`, lower-cased, with scheme, port and path removed. A leading `www.` is also stripped, as a normalization of the same host and not an invented alias. The spec has no alias field today, so no alias is sent. Nothing is hardcoded.
4. **Wire mapping.** The HTTP adapter sends `operator_exclusions` (bare hosts, which SEO-Bot canonicalizes; omitted when empty; already on SEO-Bot's request as `z.array(z.string()).optional()`) and `research_context` when present. With neither declared seeds nor a research context, it refuses before any request with `COMPETITIVE_INTELLIGENCE_REQUIRED`.
5. **Donor guard.** Website-Bot does not trust exclusion alone. Its existing qualification and replacement path, `qualifiedDonorCandidates`, also skips the client's own domains, including `www.` and subdomains, so an own domain is never crawled, selected or chosen as a replacement. External competitors stay eligible. Qualification is not weakened: when too few external donors remain, the build fails with `COMPETITIVE_EVIDENCE_INCOMPLETE`. This is the same filter SEO-Bot's `exclusions` already drive, not a second selection algorithm. The stage is at version 1.5.0.

## Interface decision (CTO ANSWER, 2026-12-04)

- `operator_exclusions` already exists on SEO-Bot's competitive-landscape request (`src/api/build-intelligence.ts:192`, `competitive-landscape.ts:101`). No version change is needed.
- `research_authority` was not approved as named. The approved field is `research_context`, `l9.research-context/v1`, typed `CompetitiveLandscapeResearchContext` in bot-interop 1.8.0, an additive minor bump. The SEO-Bot research lane owns the 1.8.0 source. Website-Bot copies its package files byte-identically once published, and updates `BOT_INTEROP_PARITY.json` and `WEBSITE_INTELLIGENCE_LOCK.json` with the repository's own tooling. **This PR is not ready until that parity is in place.**
- gitleaks: one exact `.gitleaksignore` fingerprint for the fake fixture in commit `7b33154`. No wildcards, and no change to the gitleaks config.

## Tests

| Test | Proves |
|---|---|
| A recorded-fixture stage run without target keywords | No route-title or nav-label seed is sent, and `research_context` carries the spec authority (offers, audience, facts, route purposes with labels). |
| A recorded-fixture stage run with an own domain at rank 1 | The request carries the client's own domains, and an own domain cannot become a selected donor |
| An exclusion builder table | Only verified spec fields contribute; no QAP literal exists in product code |

All of these are in `tests/unit/c10-research-port.test.ts`. The recorded fixture is `fixtures/replay/seo-bot/03-competitive-landscape.json`, loaded unchanged. Only the spec, the stage's input, varies: the client's `site_url` is set to the domain the recorded SERP ranks first.

## Evidence

Failing before: the same test file run against `origin/main` `0e4b0a1`'s stage, port and adapter, in a `git archive` copy with only the new builder module and the test added. It gives 6 pass and 4 fail.

| Test | Result on `origin/main` |
|---|---|
| F-003, no title seeds | FAIL: `seed Home NC derives from nav label home` |
| F-006, the request carries own domains | FAIL: `operator_exclusions` is `undefined` |
| F-006, own domain at rank 1 | FAIL: no exclusions sent |
| F-006, replacement selection | FAIL: the own domain is admitted to the pool |

Passing after, on this branch:

| Check | Result |
|---|---|
| `tests/unit/c10-research-port.test.ts` | 10/10 |
| Affected group | 83/83: `seo-build-intelligence-port`, `wb-1-seo-bot-typed-errors`, `redesign-intelligence-artifacts`, `donor-acquisition`, `spec-only-redesign`, `seo-build-intelligence-preflight`, `redesign-integrity-receipt` and the new file |
| `tsc --noEmit` | clean |
| Biome | clean on the changed files; one warning predates this lane, `CompetitiveIntelligenceStage.ts` unused `ctx` |
| `stages:manifest:check` | PASS |

## Status of the wire

- With `research_context` present, Website-Bot sends no `seed_queries` and assigns no intent (CTO decision 2026-12-04). SEO-Bot derives both.
- On the legacy path, where no context can be built because the spec declares no `service_lines`, the operator's declared `target_keywords` are sent as `{ query, intent: "commercial" }`, never titles or nav labels. With neither, the adapter refuses before any request.
- `operator_exclusions` is sent whenever the spec has verified own domains.
- bot-interop 1.8.0 is copied byte-for-byte from SEO-Bot #212 head `207d0d3f209a24d48cfa68905346ff596e8023e6`: `packages/bot-interop/src/*.ts`, `package.json`, `package-lock.json` and `contracts/BOT_INTEROP_PARITY.json`.
  - `scripts/validate-interop-parity.mjs` reports `set_digest` `57b61604b472d2c8f150ac8241a465ad401895d4d38a8916bacff2a0b3b5bb8a`, the relayed digest.
  - `contracts/WEBSITE_INTELLIGENCE_LOCK.json` is byte-identical with SEO-Bot's at that head; it pins no package version, so it needed no change.
  - `scripts/validate-contract-lock.mjs` passes.
- `research_context` uses the package type `CompetitiveLandscapeResearchContext`.
- Stage versions: `competitive-intelligence` is 1.6.0. `seo-build-intelligence-preflight` is 1.1.0, because the contract digest it requires changed.
- Replay preflight re-record (CTO approval 2026-12-04).
  - **Source:** SEO-Bot #212 head `d14a93bbf94f3ed956c325e2d00a39dba475e25c`. Its `set_digest` was re-verified as `57b61604…bb8a`, and its 13 bot-interop and contract files are byte-identical to this branch's.
  - **Tool:** `SEO_BOT_DIR=<SEO-Bot @ d14a93b> npx tsx scripts/quality/record-replay-qap.ts`, then `npx @biomejs/biome format --write fixtures/replay-qap`. It ran locally, with SEO-Bot's model calls answered only from the recorded replies, so no provider spend.
  - **`fixtures/replay-qap/seo-bot/02-preflight.json`:** sha256 `9d948f74582d47ad1e705b269b1bc9db0072b41a8a9a5f75ffa5fff844fd5634` → `ca897b06b7d63c85af0c2a710adccfc5400ee9c0874266bf1313691d04aae565`. This is SEO-Bot's own reply, reporting bot-interop 1.8.0 and `57b61604…`.
  - **`fixtures/replay/seo-bot/02-preflight.json`:** sha256 `539765312b6b0bcdbc6ebb2cc7719ebfd4c969254bf91146cdf1e8f677e2a5e2` → `54e85a78236e2a1d1cf0463edeec7873b2ac69faee9147ed92efa648eee200ed`. It takes the same two values from that recording by script, as precedent `da26faaf` did.
  - **Other recorder outputs:** after formatting, `03`, `04` and `record/` differed only in `produced_at` and `pipeline_exit`, so they were restored. Every other `seo-bot` fixture keeps its sha256, and 1.8.0 forced no sealed change.
  - **Local replay:** NOT RUN to completion. This container has Playwright Chromium build 1243, not the pinned 1255. `e2e:replay:qap` stops at `browserType.launch`, and `e2e:replay` gets 0 donor screenshots. Both pass preflight, and the recorder's `pipeline_exit: 1` has the same cause. CI, which installs the pinned browser, is the check.
