# Client sites as canonical products

Each directory states one client's site in the three semantic roots `Quantum-L9/.github` defines, plus the one product-owned document they bind, the site realization contract. The L9 semantic compiler builds the complete Astro source of the site from it.

| Client | Compile request it restates |
| --- | --- |
| [`quantumaipartners_com`](quantumaipartners_com) | [`semantic/sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml`](../sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml) |
| [`scrapmanagement_com`](scrapmanagement_com) | [`semantic/c16/scrapmanagement_com.champion.compile-request.yaml`](../c16/scrapmanagement_com.champion.compile-request.yaml) |

Every file here is generated. [`src/realization/siteProduct.ts`](../../src/realization/siteProduct.ts) writes them from the request and the DomainSpec it pins; what all sites share is in [`semantic/site-product/`](../site-product). `tests/unit/site-product.test.ts` fails when one is stale. To write one again:

```bash
npm run site:product -- --compile-request <request> --documents semantic/foundation-aligned/<client>
```

## What each fact comes from

| Fact | Source |
| --- | --- |
| Kind `website`, archetype `l9.website-archetype/static-client-site@1`, binding `l9.binding/astro-static-website@2` | Foundation catalogs; the binding is a candidate (ADR-062) and not admitted |
| Purpose, objectives, routes, hard constraints, open flags | The client's DomainSpec |
| Inputs, outputs, templates, assets and values | The client's compile request, unchanged |
| Contracts, invariants, workflow steps, failure and recovery rules | Foundation, shared by every site |

A missing fact is a typed failure. Nothing is filled in. An input another product owns, such as SEO-Bot's content package, stays named as that product's.

## Build one

```bash
npm run site:product -- --compile-request <request> --out <new dir>
l9-semantic-compiler product-lock --topology product-topology.yaml --repository-spec repository-spec.yaml --workflow-spec workflow-spec.yaml --authority-root <.github clone> --authority-revision <admitted revision> --output semantics.lock.yaml
l9-semantic-compiler package-build --source-root <dir> --authority-root <.github clone> --output-dir <out>
```

Until the binding is admitted, `package-build` also needs the pending-admission gate and the candidate revision, and labels its output `pending_admission`. Results: [`docs/campaigns/wb-sce-canonical-realization-01/README.md`](../../docs/campaigns/wb-sce-canonical-realization-01/README.md).
