# WB-SCE-CANONICAL-REALIZATION-01: websites through the canonical compiler

Goal: Website-Bot sites are built through `l9.compilation/product-build@1`, the same path as every other L9 product, with nothing rebuilt that already works.

## What was missing, and where it went

| Item | Before | Now |
| --- | --- | --- |
| WB-01 product sources | A hand-written pack for one client; `product-lock` refused it (unknown kind) | One deriver for any client, [`src/realization/siteProduct.ts`](../../../src/realization/siteProduct.ts); both witnesses lock and resolve |
| WB-02 semantic inputs | No admitted way to bind DomainSpec, content and presentation | One product-owned site realization contract, named by a capability contract and bound by digest. No new Foundation vocabulary for content |
| WB-03 IR | Routes and pages had no place in the ImplementationIR | None added. The IR already covers the contract through its manifest and repository-spec digests |
| WB-04 template and asset forms | Two compiler-only binding names under an assumed authority | Forms inside `l9.binding/astro-static-website@2` (Foundation candidate, ADR-062). The names stay valid for `compile` |
| WB-05 Stage 15 | `package-build` refused a website | It emits the full Astro source (compiler ADR-0024, l9-semantic-compiler-engine #250), with the existing renderers |
| WB-06 evidence | Bound to the older compile record | Open, see below |

## Reuse matrix

| Addition | Extends | Why reuse alone was not enough |
| --- | --- | --- |
| `siteProduct.ts`, `scripts/site-product.ts` | The compile request and the DomainSpec, both unchanged | Nothing stated a client's site as the three product roots |
| `semantic/site-product/*.yaml` | The former Quantum AI Partners pack | Facts every site shares need one owner |
| `scripts/c16/champion-request.ts` | Campaign 16's judged design, the presentation envelope writer, the image planning stage and `refreshRequest` | The judged request pins a working directory that was never kept |
| Compiler `passes/static_site.py` | `templated_text.py`, `plan.py` and the ADR-0013 write and verify path | No pass read a site contract or checked its routes |
| Foundation `astro-static-website@2` | `astro-static-website@1` | Version 1 declares pages and routes unrepresented, and admitted entries are not edited |

## Witnesses

Built 2026-12-27 with compiler `d5d47c84` (branch of #250), admitted authority `bd9cf664` (v3.64.0) and candidate binding revision `36d2c760`. All output is labelled `pending_admission` and `built_unrealized`.

| | Quantum AI Partners | Scrap Management |
| --- | --- | --- |
| Site contract | `sha256:516985a9…` | `sha256:65316654…` |
| ProductManifest | `sha256:6e4871d1…` | `sha256:7942f9af…` |
| ImplementationIR | `sha256:78779d03…` | `sha256:42d3ce85…` |
| Emission record | `sha256:d12cc0d2…` | `sha256:00eea4c0…` |
| Site files | 44 | 53 |
| Against the current compile path | Identical to `realized/sce-gdr-02/quantumaipartners_com.v3`, byte for byte | Identical to a fresh `compile` of the same request, byte for byte |
| Two clean roots | Identical | Identical |
| `astro check`, `astro build`, unedited | 0 errors, 6 pages | 0 errors, 6 pages |
| `scripts/quality/check-site.ts` | PASS, 0 findings on 5 pages | PASS, 0 findings on 5 pages |

The compiler holds no client fact: both sites are built by the same code, and its own tests use a third, synthetic one.

The static build and the quality check ran on output of an earlier candidate revision whose site files are the same bytes.

### SEO-Bot content that changes

Run on the recorded Quantum AI Partners content package, with one sentence edited. No provider was called.

| Case | Result |
| --- | --- |
| The file changes, the contract still names the old digest | Refused, `pinned semantic input digest mismatch`; no site and no evidence written |
| The contract names the edited package | New manifest digest; exactly one site file changes, `src/data/site.ts` |
| The same again from a second root | Identical bytes |

## Residual obligations

Each build reports 23 residual obligations: 13 workflow guard predicates and 5 pass bodies with their 5 state bindings. They are the steps of the shared site workflow, which describes how Website-Bot builds a site. They are stated and not hidden; the site itself needs none of them at run time.

## Ownership

| Area | Owner |
| --- | --- |
| `l9.binding/astro-static-website@2`, ADR-062 in `.github` | This campaign proposes; only the human CTO admits. No agent merges it |
| ImplementationIR v4, RC-056, ADR-061 in `.github` | FND-COMPOSITIONAL-REALIZATION-01 |
| Compiler `passes/static_site.py`, ADR-0024 | This campaign |
| Composed-product qualification in l9-conformance | CONF-COMPOSED-PRODUCT-01 |
| SEO-Bot content package | SEO-Bot |

## Open

1. Admission of the binding candidate. Until then a site cannot be claimed as realized, and production keeps the current compile path.
2. Compiler release with ADR-0024, then the compiler pin here.
3. Wiring `CompilerRealizationStage` to the canonical path, with byte parity against the current one required before the current one is retired.
4. WB-06: qualification evidence bound to the exact manifest, IR and site files.
