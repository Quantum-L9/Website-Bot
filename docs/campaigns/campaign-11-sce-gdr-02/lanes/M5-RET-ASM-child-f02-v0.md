# M5-RET-ASM child 1: the tree-producer suites on the compiler path

Lane M5-RET-ASM (campaign `wb-c11-sce-gdr-02`, sub-campaign M5). Routing authority: ADR-0052 (a
scope-expanding fix is published as a stacked child). The CTO answer M5-A21 and decision M5D-7 that
asked for this child are not recorded in any repository file (`DECISIONS.yaml`,
`enforcement/obligations.yaml` and the parent lane spec hold no such entry), so they are named here
as the unrecorded origin of the request, not as an authority a reader can check.

**Stack:** this PR is a stacked child of #456 (M5-RET-ASM, parent) and is based on its head.
Merge order is bottom-up: #456 merges first, and this PR never merges before it. #456 is DO NOT
MERGE until its waits clear (#439/M2, G02, M4/F07, the R-row parity witnesses, AUDIT), so this
child waits on all of them too.

**Why a child.** The ADR-0052 footprint check refused adding
`tests/unit/c11-f02-assertion-move.test.ts` to #456. The scope-expanding fix goes in a stacked
child instead, with no footprint waiver (ADR-0052).

**What.** #456 retires legacy assembly, so every plan needs a compiler selection.
"F02-V0: the realization stages these rows rely on are mandatory in the local-proof plan" built
a plan with none and pinned `site-assembler`. The parent's lane spec owns that row's
classification ("CI red-check classification") and names this child as where the fix ships.

The fix:

- the plan check passes the committed compiler request fixture as its selection;
- it asserts `compiler-realization` mandatory and `site-assembler` absent;
- it asserts `realization` evidence required alongside `assembly` and `build`.
- F02-V1 to F02-V7 pass `--compile-request=semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml`
  on the local-proof planRun (this test's client is `replay-plumbing`; the compiler stage refuses
  another client's request). `package.json` `pipeline:plan` already passes
  `--compile-request=semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml` after the catch-up
  onto live #456.

#439 merged on 2026-12-09, so F02-V1 to F02-V7 no longer wait on that PR. The auditor block AUDIT-A1
in the same file is untouched.

## The wider migration

The child grew from F02 to every suite that built its site with the retired assembler: about 40 test
files now realize their fixture through `CompilerRealizationStage` with the pinned compiler
(`tests/helpers/compilerPathFixture.ts`). Three things outside the tests changed with them:

- `src/validation/rendered-site.ts` (`rendered-site-validation` 1.5.1): the CTA selector also reads
  the compiler shell's `a[data-cta]` links, so its CTA checks judge that markup;
- `scripts/c11/install-semantic-compiler.sh`: a path fallback where `realpath -m` is missing;
- `ci.yml`, `build-and-validate.yml` and `Repo.mk`: every step that runs these suites receives the
  verified pinned compiler, and `ci.yml` Gate 5 runs `make test-fast` on pull requests again. The
  `Analyze (central Core)` check it was left to (CI-LAT-5) no longer reports on this repository.

`compilerPathFixture.ts` authors the inputs a client's presentation would: section intents, actions
and pictures from the accepted plan, the palette and fonts from the fixture's design tokens. It
never edits the realized tree. The build-contract oracle (`tests/helpers/buildContractOracle.ts`)
evaluates the realized project's own presentation module, and `wb-build-contract-rendered.test.ts`
compares that reading with the built HTML.

## Properties the assembler had and the compiler path does not

The first version of this migration dropped, inverted or bypassed these assertions (audit findings
F-458-4 to F-458-7). Each is now an executing `todo` witness with the original assertion, so it
fails visibly until the product has the property. None of them is accepted by this lane; whether a
row is built or retired is its owner's decision.

| Gap | What is lost | Witnesses (test file) | Owner |
|---|---|---|---|
| M5-WIT-G08 | Unplaced client and source photos are published in a gallery, unchanged or optimised | `wb-build-contract-tests` (3), `wb-reuse-first-assets` (3), `image-gallery-dedupe` | L6 seam |
| M5-MIG-G01 | Design tokens derived by `design-intelligence` reach the built site (palette, radius, content width) | `c11-f02-assertion-move` F02-V2, `wb-factory-07-golden` | L6 seam + presentation authoring |
| M5-MIG-G02 | `routes[].template` layout requests are realized, and an unsupported one is refused; component classes render distinctly | `wb-factory-07-fixture-contract` (2), `wb-factory-07-golden`, `live-f-12-template-adversarial` | L6 seam + L3 page template |
| M5-MIG-G03 | A noindex route stays out of the primary navigation, and long route titles fit it (six planned titles overflow the page at 1440px) | `wb-factory-07-golden`, `live-f-12-template-adversarial` | L3 layout |
| M5-MIG-G04 | A `quote` block and an eyebrow of the accepted content package are shown. The stage realizes such a package and the text silently disappears | `wb-build-contract-tests`, `wb-glue-01-redesign-build`, `live-f-12-template-adversarial` | L6 seam + L3 templates |
| M5-MIG-G05 | `internal_links` render as related pages, and a services section links each service page | `wb-design-system-rendered`, `wb-glue-01-redesign-build`, `des-1-cta-band-controls` | L3 templates |
| M5-MIG-G06 | Mobile menu links are 44px touch targets (20px today), and Escape closes the menu | `wb-design-system-rendered` (2) | L3 stylesheet + layout |
| M5-MIG-G07 | The verified contact action (email or embedded form) is offered on the contact route | `des-1-contact-action` | L6 seam + L3 shell |
| M5-MIG-G08 | A content CTA to the primary destination carries the operator's label | `des-1-contact-action` | L3 templates |
| M5-MIG-G09 | The business phone stands beside a form CTA and in the header | `cta-no-duplicate-call` (2), `wb-design-system-rendered` | L3 templates |
| M5-MIG-G10 | A section without a heading leaves no empty heading element | `des-1-headingless-sections` | L3 templates |
| M5-MIG-G11 | A client photo is marked protected, so no treatment crops it | `wb-glue-01-redesign-build` | L3 templates |

Closed since (WB-SB-ACCELERATION-01 lane W2, 2026-12-23), each witness now a plain test:

- **M5-MIG-G07**: the verified contact action is `contact_action` in the lead-capture input, and the
  contact route renders the provider form or the email.
- **M5-MIG-G03**, first half: menus list indexable routes only. Long titles still overflow the row.
- **M5-MIG-G05**, first half: `internal_links` render as related pages. No service-card grid exists.

Retired by decision, not a gap: the static home-hero illustration (D-23 Q2). Its tests in
`hero-static-illustration.test.ts` now state that the compiler path plans none and that no compiler
template carries it.
