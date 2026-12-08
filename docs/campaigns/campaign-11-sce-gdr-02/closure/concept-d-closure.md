# Concept D semantic closure (W1, lane L1)

**Result:** 95 records cover every presentation decision found in Concept D. Each record is classified, and 6 of them are unresolved typed gaps with owners. The machine form is [`concept-d-closure.yaml`](concept-d-closure.yaml). [`tests/unit/c11-concept-d-closure.test.ts`](../../../../tests/unit/c11-concept-d-closure.test.ts) enforces it.

## Source

| Input | Pin |
|---|---|
| Concept D full source | Website-Bot #399 head `2363ed48`, `docs/campaigns/campaign-10/evidence-source.tar.gz`, sha256 `f8289cbc…158ed0`, subtree `campaign-10/concepts/D/` |
| Vendored HTML on main | `tests/fixtures/discoverability/concept-d/site-pre-patch.tar.gz` (the five pages; their digests equal the archive's) |
| QAP DomainSpec and content | `inputs/quantum_ai_partners/domain_spec.normalized.yaml`, `fixtures/replay-qap/seo-bot/04-structured-content.json` |
| Current realization | `templates/sce-gdr-01/src/components/Sections.astro.template`, `templates/sce-gdr-01/src/layouts/Base.astro.template` |

All digests are recorded in the YAML `inputs` and `sources` blocks.

**README section 7 unknown, resolved:** the archive contains Concept D's styles and scripts:

- `site/assets/qap.css` (375 lines);
- `graph.js` (811 lines);
- `dock.js` and `boot.js`;
- the build tool `tools/build.js`;
- the three woff2 fonts.

No input gap is recorded for them. The archive was sha256-verified, then extracted into a scratch directory. Nothing in it was executed.

## Counts

There are 95 records in total.

| class | count |
|---|---|
| meaningful | 60 |
| incidental | 12 |
| shell | 17 |
| unresolved | 6 |

| aspect | meaningful | incidental | shell | unresolved | total |
|---|---|---|---|---|---|
| composition | 18 | 0 | 0 | 0 | 18 |
| hierarchy | 5 | 1 | 0 | 0 | 6 |
| rhythm_spacing | 4 | 1 | 1 | 0 | 6 |
| typography | 5 | 2 | 1 | 0 | 8 |
| colour | 3 | 1 | 1 | 0 | 5 |
| imagery_graphic | 12 | 3 | 2 | 6 | 23 |
| motion_interaction | 3 | 3 | 4 | 0 | 10 |
| responsive_behaviour | 3 | 1 | 2 | 0 | 6 |
| navigation | 4 | 0 | 5 | 0 | 9 |
| conversion_placement | 3 | 0 | 1 | 0 | 4 |

Every incidental record names where its intent is kept. In nearly every case it is a hand-tuned value (a pixel, alpha, clamp bound or camera constant) whose intent a meaningful record captures as a step or role.

## Candidate primitives for L2

These come from the `primitive` field of the 60 meaningful records, grouped. They are candidates only; L2 owns the schema.

| Group | Candidate primitives | Records |
|---|---|---|
| Palette | scheme (dark/light) with ground and surface roles; accent, accent_strong, accent_soft; text emphasis levels (primary, muted, faint); rule tone; focus tone | SITE-COL-01..03, SITE-MOT-03 |
| Type | roles (display, body, statement, eyebrow, caption, pull_quote); scale steps (body to monumental); measure (narrow, normal, wide); headline emphasis (plain, luminous) | SITE-TYP-01, 03, 05..07, HOME-COMP-04 |
| Space | page frame (gutter, content width); section rhythm step; separator (none, hairline) | SITE-SPC-01, 02, 04 |
| Brand mark | placement and role (focal, seal, footer); prominence step; ground/aperture bound to the asset | SITE-IMG-01, 02, HOME-COMP-03 |
| Atmosphere and glyphs | field (light position, intensity, tone); horizon graphic per section; node glyph with lit/dim and connected/fractured variants | SITE-IMG-03, 04, 06, HOME-IMG-01 |
| Route composition | archetype per route; section sequence per route; composition exclusions (no card grids, no screenshots, no logo walls); focal element per section | SITE-COMP-01, 02, SITE-IMG-07, SITE-HIER-02 |
| Heroes | aperture (headline split around the mark); display with mark position; centred with lead-in connector; contact channel at display scale; fold requirement | HOME-COMP-01, 02, CRM-COMP-02, HIW-COMP-01, REV-COMP-01, CON-COMP-01 |
| Section compositions | editorial split; pair (axis divider, stagger); figure split; ranked lane (emphasis by rank, never scores); process spine; statement; invite; notes; FAQ presentation | HOME-COMP-04, 06..08, HOME-CONV-01, REV-COMP-03, 07, HIW-COMP-02, 03, CON-COMP-02 |
| Diagrams | gate (from, gate label, to); stage track (was, now, next) | REV-COMP-04, 05 |
| Scrollytelling | steps beside or overlaying a sticky stage; pacing step; active-step emphasis; narrow layout (stage above copy) | HOME-COMP-05, CRM-COMP-01, SCN-08, SCN-15 |
| Illustration semantics | story states bound to steps; highlight designation; annotations per state; required caption when fictional; stage indicator | SCN-03, 05, 06, 12 |
| Navigation and conversion | placement (top bar, low dock); surface material (solid, glass); active state; page progress indicator; narrow disclosure pattern; footer composition; action weight (primary, secondary); persistent action and per-section action on/off | DOCK-01..05, SITE-NAV-02, SITE-CONV-01, 02 |
| Responsive | intent per composition (stack, collapse, hide, keep) | SITE-RESP-01 |

## What SCE-GDR-01's templates already express

Of the 60 meaningful records:

- 1 is fully expressed: SITE-HIER-01, the heading outline (first section h1, the rest h2, FAQ entries).
- 15 are partially expressed. `Base.astro.template` gives:
  - five palette colours and two font names as CSS variables;
  - a header logo;
  - a header nav with `aria-current`;
  - one `.button` primary action;
  - a footer with the business name and email.

  `Sections.astro.template` renders every section identically: heading, subheading, paragraph, list or steps blocks, CTA, FAQ `dl`, related links.
- 44 are not expressed at all. These include:
  - every per-route composition, hero archetype, section composition and diagram;
  - the dock;
  - type roles beyond heading and body;
  - atmosphere, glyphs and responsive intent.

This is the 14-component ceiling moved into templates (README §1, fact 4) shown decision by decision.

## What nothing expresses: the unresolved gaps

| Record | Gap type | What is missing | Owner |
|---|---|---|---|
| SCN-01 | `illustration_component_binding` | The signature scene is an 811-line Canvas2D engine. Nothing in Website-Bot declares a pinned, qualified illustration component that the compiler can bind. Generated code is forbidden (D-02), and dropping it loses the site's main explanation. | L2 (illustration slot and story states) with L3 (qualified binding); compiler owner if generic (D-05) |
| SCN-02 | `illustration_data_authority` | The fictional dataset (12 accounts, 14 contacts, 6 opportunities, 26 edges) is content, in neither the DomainSpec nor the SEO-Bot package. D-19: fictional data is allowed only in labelled fixtures and witness inputs, never on a commercial site (content and claims come from SEO-Bot). What a commercial illustration may show stays open. | CTO (routing, D-19) |
| SCN-10 | `illustration_fallback_realization` | The no-JS and no-canvas SVG stills were produced by running the engine in headless Chromium at build time. No compiler-path producer exists. | L3; compiler owner if a generic build-time asset pass is needed |
| HIW-IMG-01 | `illustration_fallback_realization` | The same producer gap for the How It Works step stills. | L3 (with SCN-10) |
| CRM-RESP-01 | `design_choice_open` | On mobile, the CRM seal sits top-left at 3.1% of the fold and fails the dossier I03 corner test. | operator |
| REV-COMP-02 | `design_choice_open` | The RevOps logo is 1.1% of the desktop fold, below the I03 bar. The builder recorded this as an open choice for the operator. | operator |

## Shell decisions (inventoried, not presentation)

The trusted shell (ADR-0023) owns these 17 decisions:

- head metadata, CSP and font delivery;
- skip links;
- reduced motion;
- no horizontal overflow;
- dock non-occlusion and target size;
- disclosure keyboard behaviour;
- the no-form contact;
- the viewport and safe area;
- same-origin assets.

SHELL-03 records that canonical links, `robots.txt` and the sitemap were absent from the build and were added by the post-build launch patch (`tests/fixtures/discoverability/concept-d/launch-patch.diff`).

## Critique findings carried as evidence

INDEPENDENT_CRITIQUE_D.md is pinned, and its ranked defects are attached to the records they concern. They are not reclassified as incidental, because the language must be able to express either choice:

- defect 1, shared closing sequence: SITE-COMP-02;
- defect 3, the logo's black square: SITE-IMG-02;
- defect 5, type drift: SITE-TYP-01 and CON-COMP-03;
- defect 6, horizon collision: SITE-IMG-04;
- defect 7, framed stills: HIW-COMP-02;
- defect 8, small mobile seals: CRM-RESP-01.

## Verification

- **On every run of the test (in `make test-fast`, so in Analyze (central Core)):**
  - YAML structure and classification, with negative cases for a missing or unknown class, an unresolved record without an owner, and an empty reason;
  - input digests against the CAMPAIGN.yaml pin and the repository files;
  - every evidence entry: HTML against the vendored pages, and CSS, JS, build-tool and CONCEPT.md evidence against [`source/concept-d-sources.tar.gz`](source/concept-d-sources.tar.gz) (CTO answer D-19; provenance in [`source/provenance.json`](source/provenance.json)), with every pinned source digest checked;
  - section coverage: every `section`, `nav` and `footer` class on all five routes must be cited by a record.
- **Additionally, when `C11_CONCEPT_D_ARCHIVE` names a copy of the original archive:** its sha256 against the pin, and every pinned source digest against it.
- **Not covered by the test:** the auditor's route-by-route sampling on desktop and mobile (lane acceptance).
