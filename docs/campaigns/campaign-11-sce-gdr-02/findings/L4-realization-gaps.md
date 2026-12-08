# L4 findings: what blocks W5, and one W4 fidelity defect

Lane L4 (W4, W5). Templates and the compilation profile are frozen for this lane (`CAMPAIGN.yaml` `frozen_paths`), so none of these is fixed here (I07). Each is a typed finding with an owner. Template evidence was first read from L3's PR #431 at `c17037c14dbd106de1549574f58fc92b37270ddc`. #431 merged as `ab352284` without the L4-G2 and L4-G3 fixes, and the cited template lines are unchanged on `main`, so both findings stand against the frozen templates.

**Status at publication.** W4 is realized (`realized/sce-gdr-02/quantumaipartners_com.v2/`, `tests/unit/c11-variation.test.ts`). W5 is not: the presentation spec is committed, but the compile and build wait on L4-G1 (L2) and L4-G2 (L3), and the DomainSpec envelope waits on L4-G5 (L7). The variation test asserts that the plumbing spec fails on the identifier grammar and nothing else, so it fails once L4-G1 is fixed, which is the cue to realize W5.

| Id | Typed failure | Owner | Blocks |
|---|---|---|---|
| L4-G1 | `presentation_spec_identifier_grammar` | L2 (presentation schema) | W5 |
| L4-G2 | `bare_host_site_url_unnormalized` | L3 (templates) | W5 build |
| L4-G3 | `contrast_scale_token_mismatch` | L3 (templates) | W4 fidelity |
| L4-G4 | `brand_mark_absence_unexpressible` | L2 (presentation schema) | none; recorded |
| L4-G5 | `enforcement_client_count_hardcoded` | L7 (enforcement tests) | committing a third client's DomainSpec envelope |

## L4-G5: an enforcement test fixes the number of clients at two

- **Failure.** On #435 at `88817e91`, Analyze (central Core) failed on `tests/unit/c11-enforcement-authoring.test.ts` test 31, "E5 positive", at line 173: `both authored clients contribute identity literals: 3 !== 2`.
- **Cause.** `clientIdentities` (`scripts/validate-l9-boundaries.mjs:459`) derives one identity per client from every `semantic/**/*.semantic-spec.yaml`. Adding `semantic/replay-plumbing.semantic-spec.yaml` adds a third client, which W5 requires. The identity scan itself passes with three clients: no template carries a Replay Plumbing literal. Only the hard-coded count fails.
- **Handling in L4.** The envelope is held back until the W5 realization (it regenerates byte for byte from the unchanged source), so W4 merges green with no test weakened. This is recorded in `W5-content-provenance.md`.
- **Smallest fix (L7).** Assert at least two identities, or derive the expected count from the envelopes. Keep the per-identity literal floor and the template scan.

## L4-G1: the presentation schema cannot name a hyphenated client

- **Failure.** `scripts/generate-presentation-envelope.ts` refuses `semantic/sce-gdr-02/presentation/replay-plumbing.v1.presentation.yaml`:
  - `/spec_id: "replay-plumbing.v1" does not match ^[a-z0-9][a-z0-9_]{0,62}\.[a-z0-9][a-z0-9-]{0,30}$`
  - `/client_id: "replay-plumbing" does not match ^[a-z0-9][a-z0-9_]{0,62}$`
  - `/domain_spec/ref: "website-bot.domain-spec/replay-plumbing" does not match …`
- **Cause.** `schemas/presentation-spec.schema.json` (L2, #427) narrows `client_id` to `[a-z0-9_]`. The DomainSpec accepts any non-empty `client_id` (`schemas/domain-spec.schema.json`), and `fixtures/replay/replay-spec.yaml` uses `replay-plumbing`. No other field of the spec fails.
- **Reproduction.** `npx tsx scripts/generate-presentation-envelope.ts --spec semantic/sce-gdr-02/presentation/replay-plumbing.v1.presentation.yaml`.
- **Smallest fix.** Admit a hyphen in the three identifier patterns (`^[a-z0-9][a-z0-9_-]{0,62}$`), through a new L2 PR with its test. Still a closed, anchored pattern with no markup or template character.

## L4-G2: a bare-host `site_url` breaks the build

- **Failure (expected, not run).** `templates/sce-gdr-02/src/layouts/BaseLayout.astro.template:28` computes `new URL(currentPath, siteConfig.siteUrl)`, and `astro.config.mjs.template` passes `site_url` as Astro's `site`. Both need an absolute URL.
- **Cause.** `validateDomainSpec` accepts "an HTTPS URL or bare hostname" (`src/pipeline/validateDomainSpec.ts:176-181`). The replay spec's `site_url` is `replay-plumbing.example`. `new URL("/", "replay-plumbing.example")` throws `TypeError: Invalid URL`, and Astro rejects a non-URL `site`.
- **Smallest fix.** The templates normalize a bare host to `https://<host>`, the same normalization the validator's `isHttpsNormalizableUrl` accepts. This must land in L3 (#431) before the templates freeze for L4. Editing the input spec instead would hide a template defect (I06).

## L4-G3: two of three contrast tokens fall back silently

- **Failure.** `templates/sce-gdr-02/src/lib/presentation.ts.template` maps `contrast` through `{ subtle, moderate, dramatic }`. The schema's values are `restrained | standard | dramatic`. `pick()` falls back to `moderate` for `restrained` and `standard`, so the two specs that choose them render the same ratio without any error.
- **Impact.** QAP-v1 and QAP-v2 both choose `dramatic`, so W4 is unaffected today. Replay Plumbing chooses `standard` and silently gets the fallback, which is an unknown coerced to a default (L9-UNKNOWN-001).
- **Smallest fix.** Key the table by the schema's enum in L3 (#431). A test can assert that every token table covers its schema enum exactly.

## L4-G4: "no brand mark" cannot be stated

- **Observation.** `visual_system.brand_mark.asset` is required. Replay Plumbing has no logo (`assets.providedImages` absent), so its spec must name `global:logo`, and `Mark.astro.template` renders nothing when no image matches. The output is correct, but the spec declares an asset that does not exist.
- **Smallest fix.** Make `brand_mark` optional in the L2 schema, with absence meaning no mark. It can go in the same L2 PR as L4-G1. It does not block W5.
