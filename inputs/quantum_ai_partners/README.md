# Quantum AI Partners: run input

The current run input for client `quantumaipartners_com`: CRM Transformation + AI RevOps, violet palette, five routes, image generation disabled.

| File | Origin | sha256 |
|---|---|---|
| `domain_spec.normalized.yaml` | Supplied by the operator as normalized IR, then amended by hand on 2026-12-01 under operator decision D15 (see below) | `9a6f6b4d3f6980dc6bd45a78039ebfb3d052ac22152667155fa37cc4e9fd7bc5` |
| `assets/quantum-ai-partners-logo-LOCKED.jpg` | Operator's locked logo master. Must not change. | `0da4b5b16334950e2fc9bd955ca695b43644c15068761f76bb4e9baa51f89b02` |
| `assets/locked-quantum-logo-160w.webp` | A 160-pixel rendition of the locked master, made from it by `scripts/c15/logo-renditions.ts` (ADR-0015 amendment, 2026-12-23). The master itself never changes. | `33add03b7072317057c58f20beaa2f0482bea0a07a935f48d227a267c8f8f4ef` |
| `assets/locked-quantum-logo-320w.webp` | A 320-pixel rendition of the locked master, made from it by `scripts/c15/logo-renditions.ts` (ADR-0015 amendment, 2026-12-23). The master itself never changes. | `39741deee2e40cd24d9485dc95a8fac2efc071f4cbbdf5de021b8bffad727289` |
| `assets/locked-quantum-logo-640w.webp` | A 640-pixel rendition of the locked master, made from it by `scripts/c15/logo-renditions.ts` (ADR-0015 amendment, 2026-12-23). The master itself never changes. | `33746560605e05b8b91415606a10329ffbb63048cd80f38276da89f70a29d599` |

## Amendment, 2026-12-01 (operator decision D15)

The operator supplied this IR byte-for-byte with sha256 `b5422267eb49131be4fcf02225b8d7ff987fc0b143366adf9117ae88f2130cd4`. Campaign 9 lane DES-1 (Website-Bot #378) then edited it by hand to carry decision D15, the site's call to action. It was edited by hand because this input has no source spec and no generator (see the next section). The changes:

- `conversion_authority.primary_action` is "Get AI Here", which also replaces "Book a Strategy Call" in `cta_library`. There is no booking, so the booking offer is removed.
- `seo_contract` gains `contact_email: ib@quantumaipartners.com`, `contact_route: /contact` and `contact_form: {provider: cognito_forms}`. The form's `embed_url` is not yet supplied, so `wom_flags` replaces the resolved `identity.contact.email` flag with `seo_contract.contact_form.embed_url` (unresolved, warning).
- The `/contact` route `purpose` is rewritten in plain business words: invite the visitor to use the contact details on the page, with no booking, calendar or reply-time promise.
- `client_vision.explicit_constraints`: `primary_strategy_call_button_requires_a_verified_form_action_and_contact_form_route` becomes `primary_button_requires_a_verified_contact_action_on_the_contact_route`. Per D15 this relaxes the old rule so that a verified email action also serves the primary button. No code reads either id; the pipeline's actual requirement is enforced by `LeadEndpointVerificationStage` and `SiteAssemblerStage.primaryCta`.

Any further change to this file changes the first-party authority digest that the recorded SEO-Bot fixtures in `fixtures/replay-qap` seal, so those fixtures must be re-recorded after it.

## Why there is no `domain_spec.source.yaml`

The domain-spec loader (`src/stages/DomainSpecLoaderStage.ts`) reads normalized IR and validates it with `validateDomainSpec`. `scripts/normalize-spec.ts` is a one-way compiler from source to IR. `--check` only proves that the two pinned `examples/` pairs are still in sync. A run needs the IR, not the source.

`tests/unit/qap-input-spec.test.ts` pins this input:

- the loader accepts it
- it has five routes and generation is disabled
- the logo it names is byte-identical to the locked master

## Run

```bash
npm run pipeline:local-proof -- --spec=inputs/quantum_ai_partners/domain_spec.normalized.yaml --redesign \
  --compile-request=semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml
```

Run it from the repository root; `providedImages[].path` is resolved against the working directory.

The previous QAP spec (cyan, six routes) stays in `examples/quantum-ai-partners/` as the normalizer's regression fixture. Its rebuild report is under `reports/test-runs/qap-rebuild-local-proof-20261113/`.
