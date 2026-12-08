# Local site preview and evidence handoff (retired)

The local preview (`scripts/site-preview.mjs`, WB-FACTORY-08) and its test
(`tests/integration/local/wb-factory-08-preview.test.ts`) are **retired**, together
with the validator they wrapped (`scripts/validate-site-factory.ts`). The preview
realized a site through the legacy `SiteAssemblerStage` outside
`FactoryExecutionPlan`, and legacy assembly realizes no website any more: the
semantic compiler is the only realization path (ADR-0024, Campaign 11 decisions
D-10, D-13, M5D-6; CTO answer M5-A15).

## What replaces it

A local build of a site runs the factory plan itself, which realizes through
`CompilerRealizationStage` and needs a compile request:

```bash
npm run pipeline:local-proof -- --spec=<domain_spec.yaml> --compile-request=<request.yaml>
```

Its evidence (assembly and realization records, the build proof, the
rendered-site validation report with screenshots, and the release receipt) is
the inspectable, digest-bound output a preview receipt used to give. Without a
compile request the plan is refused with `LEGACY_REALIZATION_REFUSED`; there is
no legacy fallback.

Every assertion the preview made is mapped to its compiler-path replacement, or
to a typed gap with an owner, in
[`docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md`](campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md)
("Preview retirement").
