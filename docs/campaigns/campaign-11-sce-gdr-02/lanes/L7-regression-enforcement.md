# L7 ENFORCE: invariant-complete, adversarial enforcement

Campaign `wb-c11-sce-gdr-02`. No dependencies. Hardens alongside L6 6c. Corrected 2026-12-08 (operator review of #422, `D-15`).

## Goal

Make the compiler-only architecture mechanically unbreakable.

- **Coverage.** The obligations below are sufficient only if together they cover **every** architectural invariant in L0's `docs/architecture/compiler-native-invariants.yaml`. An uncovered invariant gets a new obligation.
- **Reuse.** Use the existing test runner (`make test-fast`, Vitest), `scripts/validate-l9-boundaries.mjs`, `scripts/validate-llm-wiring.mjs`, Assurance and CI. Add no new CI workflow, run no redundant scan, and build no parallel validator. Extend the validator that already scans the surface.

## Obligations

Each obligation has positive and negative witnesses.

| # | Obligation | The negative witness must fail when |
|---|---|---|
| E1 | No successful compiler-path build without valid realization evidence | evidence is **missing, forged** (digests that do not match the bytes, a compiler sha that is not the pin) or **stale** (evidence from an earlier input set or tree) |
| E2 | No fallback to another realization mechanism (I05) | any legacy assembler or other realization runs after any of: compiler failure or refusal, compiler disabled or unavailable, invalid spec, missing binding, unavailable dependency, unresolved requirement, failed acceptance check. A positive witness also asserts the failure is typed, names its stage and owner, and carries a reproduction (explicit, attributable, actionable) |
| E3 | No modification of realized source outside qualified, recorded transformations | a **post-compilation edit** is made to the realized tree, by hand, by a stage, or by an unrecorded or unqualified transformation |
| E4 | No opaque executable code in presentation specs or configuration (I02) | an **executable fragment is disguised as a semantic value or configuration** (spec fields, compile-request or profile values, binding parameters, env-provided settings consumed at realization). Cases: markup, `<script>`, `style=`, event-handler attributes, `javascript:`/`data:` URLs, CSS expressions, template or interpolation syntax, encoded or escaped variants, and code inside nested strings or arrays |
| E5 | No client-specific template posing as a generic capability | a **bespoke site is disguised as a template or opaque asset**. Cases: client literals, copy, palette or domain in `templates/**`; a pre-built page or bundle passed as an "asset"; one-client conditional branches |
| E6 | No readiness claim without executed realization and verification (I09) | a readiness or release receipt claims ready with no recorded compiler run, or with no rendered-behavior evidence (rendered-site validation, discoverability, axe) for the realized digest |
| E7 | No provenance mismatch or gap (I04) | any bound element is missing or disagrees with the bytes: compiler release, revision and executable identity, governing semantic and contract versions, DomainSpec, presentation spec, SEO-Bot content, templates, assets and bindings, material config and build dependencies, realized-source digest, **built-artifact digest**, or the binding of acceptance evidence to those digests. A change to a material dependency must invalidate dependent evidence. |
| E8 | No direct site-code generation path | any LLM profile, prompt or stage output is written into the site tree as code |
| E9 | No direct SEO maintenance write | any Website-Bot stage or script writes route content into the realized or site tree outside the SEO-Bot content package → compiler path (content authority) |
| E10 | No legacy regeneration disguised as rollback | a rollback, or an explicit legacy selection labelled rollback, invokes the legacy assembler instead of restoring a digest-verified accepted artifact |
| E11 | No duplicated or displaced generic realization authority (I06) | Website-Bot gains a generic compiler or renderer capability (a second compile engine, a vendored or forked compiler, a local `$select`-style expansion engine) or writes website-specific logic into the compiler boundary. Enforced through the existing boundary validator. |
| E12 | Presentation semantics cannot alter the trusted functional boundary (I08) | changing only the presentation spec changes lead capture or integrations, navigation function, security and privacy controls (CSP, form targets), accessibility semantics, claims content, SEO metadata or structured data, or analytics and consent. Positive witness: v1 and v2 realizations (W4) and the W5 client keep the shell obligations identical. Negative witness: a spec that tries to override one is refused. |
| E14 | No concealed upstream deficiency (I06) | a missing or invalid input (content, DomainSpec field, binding, asset) is replaced by a fabricated value, an unauthorized default or a local workaround instead of a typed failure naming the owner. Extends the existing input-producer checks. |
| E15 | Mandatory regeneration at the qualification boundary (I09) | a qualification or readiness verdict is issued from a stored receipt or committed output match without a fresh compile in that run, or with skipped, missing or stale witnesses counted as proven |
| E13 | One production realization lifecycle (I10) | the execution-plan topology allows more than one mechanism to realize a new customer site, or a stage duplicates an existing stage's capability instead of reusing it (reuse clause). Before cutover, legacy assembly may realize no new commercial site (D-13). After cutover, the superseded entry point is not reachable. A retirement claim is refused without the parity, acceptance and rollback witnesses. |

### Invariant coverage (initial mapping; L0 and L7 own the authoritative matrix)

| Invariant | Obligations | Campaign witnesses |
|---|---|---|
| I01 Exclusive compiler realization | E1, E2, E6, E8, E13 | W3, M2 |
| I02 Semantic authoring boundary | E4 (incl. configuration channel), E5, E8 | W2, M1 |
| I03 Derived artifact immutability | E3, E7, E9 | W8 |
| I04 Complete realization provenance | E1, E7 (full binding list, built-artifact digest, invalidation) | W8 |
| I05 Fail-closed realization | E2 (every listed trigger; typed, attributable failure), E10, E13 | M1, M2 |
| I06 Authoritative ownership and correction | E9, E11, E14 | auditor (acceptance), D-18 handoffs |
| I07 Reusable capability over bespoke implementation | E5 | W4, W5 |
| I08 Trusted functional boundary | E12, plus the existing shell, rendered-site, discoverability, axe and integration checks | W6 |
| I09 Evidence-bound realization and acceptance | E1, E6 (rendered behavior), E15 (mandatory regeneration) | W8, auditor reruns |
| I10 Single production realization lifecycle | E13 (topology and reuse) | M4, M5 |

## Deliverables

- **Tests.** `tests/unit/c11-enforcement-*.test.ts`, with fixtures under `tests/fixtures/c11-enforcement/**`. Each obligation gets at least one positive witness and one negative witness per listed attack.
- **Validator extensions.** Extend the existing validators.
- **Coverage map.** `docs/campaigns/campaign-11-sce-gdr-02/enforcement/obligations.yaml`, giving obligation → invariant(s) → tests → validator → CI job.
- **Closure matrix.** Jointly with L0, in `compiler-native-invariants.yaml`, map invariant → enforcement → positive witness → negative witness → independent acceptance evidence. A test fails when any invariant lacks a row.

## Rules

- When an obligation needs L6 6c's stage, write the test against the contract now and point it at the stage when 6c lands. A test that cannot run is reported as NOT_RUN and never silently skipped.
- The auditor verifies against actual executions, so the CI logs must show each test running.

## Acceptance

- Every invariant has a closed matrix row.
- Every obligation's positive and negative tests execute in CI on the PR head.
- The auditor mutates each guarded condition and observes the failure in a real run.
