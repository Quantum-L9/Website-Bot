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
| L4-G6 | `primary_action_contrast_scheme_blind` | L3 (templates) | none; **resolved by #438** (merged at `d5e74ec`) |
| L4-G7 | `fictional_flag_without_rendered_effect` | L3 (templates), L2 if a schema rule is needed | none; **resolved by #438** (merged at `d5e74ec`) |

## L4-G6: the primary action is unreadable on a light scheme

- **Failure (audit L4-A2, #435 at `943cbca`).** `templates/sce-gdr-02/src/styles/global.css.template` sets `.action-primary` to `color: var(--color-text)` on `background: var(--color-accent-strong)`. That holds on a dark scheme. With QAP-v2's light palette it is `#1C1A17` on `#3B2775`, 1.43:1, so "Get AI Here" is unreadable on every route. The auditor's axe run found 18 `color-contrast` nodes in v2, all on the primary action.
- **Owner.** L3 templates. This lane may not edit templates (frozen paths), and the spec cannot fix it without misusing a palette role.
- **Smallest fix.** Give actions an on-accent text colour that depends on the scheme in the templates, for example the ground colour on a light scheme and the text colour on a dark one, or a contrast-chosen on-accent role. If the template needs an explicit role, add it to the L2 schema. Then rerun axe on v1 and v2.
- **Resolved by #438** (merged at `d5e74ec`, AUDIT PASS): on a light scheme, text on the strong accent takes the ground colour. This PR merged `main` and recompiled QAP-v2 through the pin, so the fix is in the realized v2 tree. Confirmed in CI: the v2 build passed axe with 0 violations over 10 renders and no `color-contrast` violation (Analyze (central Core) run 48157280716, job 147799987651; cited in `realized/sce-gdr-02/quantumaipartners_com.v2.run.json`).

## L4-G7: `fictional: true` has no rendered effect

- **Observation (audit L4-A1).** `templates/sce-gdr-02/src/components/Figure.astro.template` renders a disclosure only from the optional `caption` and `caption_detail` labels. A figure marked `fictional: true` with no `caption_detail` shows fictional data with no qualifier. QAP-v2 at `943cbca` did exactly that. L2's cross-field rule requires only a `caption`.
- **Handling in L4.** QAP-v2 now carries v1's full disclosure (`caption_detail: fictional illustrative example`, `skip_label: Skip illustration`), recompiled through the pin.
- **Smallest fix.** The template renders the fictional disclosure from `fictional: true` itself (owner L3), or L2's cross-field rule requires `caption_detail` when `fictional: true` (owner L2). Routed with L4-G6.
- **Resolved by #438** (merged at `d5e74ec`, AUDIT PASS): `Figure` renders the closed OD-3 label `fictional illustrative example` from `fictional: true` when `caption_detail` is absent. QAP-v2 is recompiled with it and keeps its explicit `caption_detail` (A1).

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

## Status 2026-12-17 (Campaign 12)

- **L4-G5: resolved** by `590e47d0` on `claude/magical-bell-w94yqn`. `tests/unit/c11-enforcement-authoring.test.ts` E5 now derives the expected client count from the committed `semantic/*.semantic-spec.yaml` files. `scripts/validate-l9-boundaries.mjs` no longer counts pure `#ffffff`/`#000000` as a client identity, so two clients sharing an achromatic extreme do not collide.
- **L4-G1: open.** The schema change itself is three patterns. Its measured cost is regenerating committed compiler evidence. The schema's sha256 is pinned in both QAP presentation envelopes. Those flow into both compile-request pins, the 0.19.0-lineage compile results that `integration/compiler-qualification.yaml` qualifies, the v2 `run.json`, the W6 evidence, and the CI-attested M1 evidence (`regen-m1-evidence`). Campaign 12 tried that regeneration locally. The session's permission system refused it, so the change was reverted whole. Realizing W5 therefore still needs an authorized regeneration of that evidence, with the M1 bytes produced by the `regen-m1-evidence` workflow and not locally.

## Status 2026-12-19 (Campaign 13)

- **L4-G1: resolved.** `schemas/presentation-spec.schema.json` admits a hyphen in the three identifier patterns (`spec_id`, `client_id`, `domain_spec.ref`); each stays closed and anchored. The schema digest is pinned in every presentation envelope, so both QAP envelopes, all compile requests, the compile results, the v2 `run.json`, W6 and the CI-produced M1 evidence were regenerated through their producers at the qualified compiler pin (0.23.0, D-25).
- **W5: realized.** `semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml` compiles Replay Plumbing Co through the same templates and profile into `realized/sce-gdr-02/replay-plumbing/`. The tree passes `astro check` and builds both routes from a clean directory. `tests/unit/c11-variation.test.ts` replaces the refusal witness with: the spec validates, the request shares every template and the profile with QAP and no semantic input, the committed tree equals the compiler's recorded output and a clean-root compile, and no QAP literal is present.
- **Template tokens realized for W5.** `navigation.placement: top_bar`, `style: solid` and `active_indicator: underline | pill` had no rule in `templates/sce-gdr-02/src/styles/global.css.template`; Replay Plumbing is the first spec to choose them. They are generic rules keyed by the schema's tokens.
- **Open, recorded: the fold's primary action.** The Replay Plumbing DomainSpec declares no conversion authority the templates can bind, so its fold places `heading` and `lede` only. A lead form and a phone action are legacy responsibility R-02 (witness M5-WIT-G04), which the compiler-native templates do not realize yet.
- **L4-G3, L4-G4: unchanged.**
- **Resolved 2026-12-20: the fold's primary action and the lead form (R-02, R-25, M5-WIT-G04).** The run's verification evidence reaches the compile request as the `website-bot.lead-capture/<client>` input (`src/realization/leadCapture.ts`). The shell's `LeadForm` renders a live form only for a form action the run verified, in the contact-intent section of the form route; the presentation spec has no key for it. The primary action is the operator's label to a verified form or contact action, else the business's own phone. Replay Plumbing's home fold shows it again.

