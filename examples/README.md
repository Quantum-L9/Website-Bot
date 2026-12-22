# Examples — reference client instances

This directory holds **per-client instances** for the website factory. Client
identity is data, not code: everything under `examples/<client>/` is specific to
one client, while the factory itself (`src/`, `scripts/`, `config/`, workflows,
docs) is client-agnostic and driven entirely by a client's DomainSpec.

## `supplemental-insurance-pros/` — the bundled reference client

| File | Role |
|---|---|
| `domain_spec.source.yaml` | Rich, nested **authoring** spec (the human-edited input). |
| `domain_spec.normalized.yaml` | Flat **DomainSpec** the pipeline consumes — **generated**, never hand-edited. Kept in sync by `npm run normalize-spec:check` (CI drift guard). |
| `website_object_model.yaml` | Resolved website object model for this client. |
| `DRAFT_LEGAL_DISCLAIMER.md` | Draft (unapproved) legal disclaimer for this client's regulated vertical. |
| `astro_site/` | The client's Astro site (currently hand-authored; see the note below). |

This client's spec is the one `run-pipeline.ts` loads when no explicit spec is passed. It cannot be
built today: it declares no `build_intent` (COPY) and has no compile request under
`semantic/sce-gdr-02/`, so a build of it is refused (ADR-0024). The workflows name their spec.

## Onboarding a new client

1. Author `examples/<client>/domain_spec.source.yaml` (business/market/compliance detail).
2. `npm run normalize-spec -- --in=examples/<client>/domain_spec.source.yaml --out=examples/<client>/domain_spec.normalized.yaml`
3. Commit the client's compile request, `semantic/sce-gdr-02/<client>.v1.compile-request.yaml`.
4. Build: `CLIENT_ID=<client> npm run pipeline -- --spec=examples/<client>/domain_spec.normalized.yaml --compile-request=<request>`
   (or dispatch `build-site` with `client_id` + `spec_path`).

No factory code changes are required to add a client — only a new instance
folder and its compile request.

## Known follow-up (feature work, not client de-hardcoding)

`astro_site/` is a hand-authored reference snapshot; the factory path is
`generate-spec` (or normalize a source spec) then the pipeline, which materializes
an Astro project from `astro_template/` into a per-`client_id` output directory.
