# GDR-E2: the DomainSpec as an `l9.semantic-spec/v1` document

Campaign SCE-GDR-01, witnesses W2(a) and W6 (operator decision, 2026-12-06).
Finding F3b of the compiler's `docs/campaigns/sce-gdr-01/SCE-GDR-01-W1.spec.md` showed that the compiler's generic `compile` path consumes the QAP DomainSpec once it is enveloped by hand. This lane makes that envelope a Website-Bot artifact: generated, checked and schema-described here, with no compiler change.

## What this lane adds

| Path | What it is |
|---|---|
| `scripts/generate-semantic-spec.ts` | Deterministic generator: normalized DomainSpec → `l9.semantic-spec/v1` envelope. `--check` fails unless the file on disk is byte-identical to a fresh generation. |
| `schemas/domain-spec.schema.json` | JSON Schema (2020-12) for the envelope body, the flat DomainSpec, derived from `validateDomainSpec`. |
| `semantic/quantumaipartners_com.semantic-spec.yaml` | Envelope of `inputs/quantum_ai_partners/domain_spec.normalized.yaml` (`9a6f6b4d…`), the operator-chosen QAP spec (GDR-1). |
| `semantic/supplementalinsurancepros_com.semantic-spec.yaml` | W6: envelope of `examples/supplemental-insurance-pros/domain_spec.normalized.yaml`, generated with no code change. |
| `tests/unit/semantic-spec-envelope.test.ts` | The acceptance tests below (runs in `make test` through `tests/unit`). |

Regenerate:

```bash
npx tsx scripts/generate-semantic-spec.ts --spec inputs/quantum_ai_partners/domain_spec.normalized.yaml --out semantic/quantumaipartners_com.semantic-spec.yaml
npx tsx scripts/generate-semantic-spec.ts --spec examples/supplemental-insurance-pros/domain_spec.normalized.yaml --out semantic/supplementalinsurancepros_com.semantic-spec.yaml
```

Never hand-edit the envelopes. Add `--check` to verify instead of write.

## Envelope

```yaml
schema: l9.semantic-spec/v1
id: website-bot.domain-spec/<client_id>
revision: sha256:<sha256 of the normalized source bytes>
body: <the flat DomainSpec, exactly as parsed from the source>
dimensions: {}
semantic_inputs: []
provenance:
  authority: derived
  generator: scripts/generate-semantic-spec.ts
  source: {path: <repository path>, sha256: <source bytes>}
  body_schema: {path: schemas/domain-spec.schema.json, sha256: <schema bytes>}
  body_validator: src/pipeline/validateDomainSpec.ts#validateDomainSpec
```

Decisions (lane-local):

- **The envelope is derived, never authority** (L9-DERIVED-001, L9-PROJECTION-001).
  - The normalized spec stays the source, and `validateDomainSpec` stays its gate.
  - The body is the source's own data: no field is added, dropped, reordered or reinterpreted. The test asserts `body` deep-equals the parsed source.
  - A source the validator wraps as `{ domain_spec: … }` is enveloped as its flat body.
- **Content-addressed revision.** F3b used `website-bot@<git sha>`. A git revision would make the bytes depend on the checkout, and every commit would change them, so regeneration could never be byte-stable. `sha256:<source bytes>` names the exact input and changes exactly when the source changes (L9-COORD-001). `id` is the one F3b used.
- **Provenance** (L9-PROV-001). The envelope names its generator, its source and body schema by path and sha256, and its validator. It records no clock, host, machine path or git state. The compiler ignores the extra top-level key; F3b's proof below runs against this exact envelope.
- **Fail closed** (L9-UNKNOWN-001). The generator runs `validateDomainSpec`, mode-free as the spec loader applies it, and refuses to envelope a spec it rejects.
- **Bytes.** `yaml` `stringify` with `lineWidth: 0`, as `scripts/normalize-spec.ts` does, after a two-line generated-file header.

## Body schema

`schemas/domain-spec.schema.json` is a projection of `validateDomainSpec` (`src/pipeline/validateDomainSpec.ts`), which remains the authority. Design rule: **the schema never rejects a spec the validator accepts.** Where JSON Schema can state a check exactly, it does; where it cannot, the check is left to the validator and listed below. Objects are open, as the validator's are.

Stated exactly in the schema, each citing its validator function:
- required top-level fields;
- non-empty strings (`trim().length > 0` is `pattern: \S`);
- enums;
- `env://NAME`, `owner/repository`, GitHub owner and repository, Vercel project and key patterns;
- `isValidPhone` (trimmed character set, optional leading `+`, 7 to 15 digits);
- aspect ratio;
- positive integers and the non-negative budget;
- placeholder text `{{…}}` in value proposition and conversion authority;
- `contact_form` requires `contact_route` and provider `cognito_forms`;
- business-fact key collisions with the generated fact ids, and business-fact value shapes.

`imageSize`, `preferredSources` and Vercel `targets` are compared after `textField` / `String()` coercion. A single-element array has the same text as its element, so the schema accepts that form too, recursively, exactly as the validator does.

**Validator-only** (they need code, not a schema):

| Check | Why JSON Schema cannot state it |
|---|---|
| Route slug normalization and uniqueness; component name normalization and resolution against the template's `SectionRegistry` | needs the normalizers and the template registry |
| Nav-label word count (`nav-title-too-long`) | uses the rendered-site checker's `wordCount` and `isTopNavHref` |
| `seo_contract` and `lead_form_action` required when a route uses the `contact_form` component and no unresolved lead-form `wom_flag` exists | needs component normalization across fields |
| `route_targets[].target_page` and `contact_route` resolving to a declared route; duplicate cluster names | cross-field references |
| URL parsing: `site_url`, `lead_form_action` (HTTPS), `sourceSite.url` (http(s) plus the forbidden-host SSRF policy), `vercel_deploy_hook` | WHATWG URL parsing and the host policy |
| `contactEmailProblem`, `cognitoFormsEmbedProblem` | domain-specific parsers |
| Duplicate ids or placements (provided images, image slots) and duplicate Vercel environment keys | uniqueness by a field |
| A finite business-fact number (YAML `.inf`, `.nan`) | not representable in JSON |
| `site_url` (or `SITE_URL`) required in every mode except `plan` | depends on the execution mode and environment |

The four repository specs the validator rejects (`fixtures/safehavenrr-golden-spec.yaml` and three `docs/reports_and_test_results/08-15-2026/spec/` copies) fail only on `nav-title-too-long`, which is validator-only. They pass the schema, as this rule predicts.

## Acceptance criteria

| # | Criterion | Evidence |
|---|---|---|
| C1 | The generator deterministically produces the QAP envelope, and regenerating it is byte-identical | `regenerating semantic/quantumaipartners_com.semantic-spec.yaml is byte-identical` |
| C2 | The envelope carries exactly the source's data and its provenance | `… wraps exactly the source's data, with provenance` (both envelopes) |
| C3 | The DomainSpec body schema exists, and every repository spec `validateDomainSpec` accepts validates against it | `every repository spec validateDomainSpec accepts validates against the schema` (13 accepted specs, both lane sources included), plus `the schema accepts what the validator's text coercion accepts` |
| C4 | Invalid specs are rejected by both | 26 `rejected by both the validator and the schema: …` cases, one per family of schema-stated constraint |
| C5 | The compiler's generic `compile` consumes the envelope twice with byte-identical output | Compiler proof below |
| C6 | The same generator produces the W6 envelope with no code change | `regenerating semantic/supplementalinsurancepros_com.semantic-spec.yaml is byte-identical`; compiler proof below |
| C7 | No byte of `inputs/quantum_ai_partners/` changes | `the QAP normalized spec keeps its sealed bytes` (sha256 `9a6f6b4d…`); this PR touches no path under `inputs/` |
| C8 | The generator fails closed | `the generator refuses a source validateDomainSpec rejects` |

The test's JSON Schema evaluator is in the test file. It supports exactly the keywords the schema uses and throws on any other keyword, so the schema cannot gain a constraint the test silently ignores. The repository's own evaluator (`scripts/validate-evidence-schemas.mjs`) runs on import and cannot be imported. `ajv` is only a transitive draft-07 dependency, and adding a dependency is outside this lane's paths.

## Compiler proof (C5, C6)

- **Compiler:** `Quantum-L9/l9-semantic-compiler-engine` `main` at `9cd1739afd0cb69e89734acaa583a2f4fb4dcd52`, exported with `git archive` and run from source (`PYTHONPATH=<export>/src`).
- **Request:** for each envelope, a request like F3b's in a scratch directory holding a copy of the envelope:

```yaml
schema: l9.semantic-compile-request/v1
authorized: true
semantic_inputs: []
compilation_profile: {ref: l9.compilation/example@1, digest: sha256:aaaa…aaaa, revision: version:1}
outputs:
- {id: site.yaml, path: site.yaml, binding_chain: [yaml/v1], target_ir_contract: l9.target-ir/yaml@1}
equivalence_mode: STRUCTURAL
output_root: out.<run>
semantic_spec:
  path: <client>.semantic-spec.yaml
  ref: website-bot.domain-spec/<client>
  revision: <the envelope's revision>
  digest: sha256:<sha256 of the envelope file>   # the file's sha256, as F3b notes
```

- **Command:** `python3 -m l9_semantic_compiler compile request.<run>.yaml`, run twice per envelope, each run into its own fresh output root.

| Envelope (sha256) | Runs | `out.<run>/site.yaml` sha256 | Result |
|---|---|---|---|
| `quantumaipartners_com` (`1c56ad66…`) | exit 0, exit 0 | `bd4aef1c311ae06068272fc9b07ae71848533eaaf9c50cb766ad86f1433dd627` both | byte-identical |
| `supplementalinsurancepros_com` (`2ef6de95…`) | exit 0, exit 0 | `bdb4f24518d43a188a4a124f6e04ec9610f3393ce0a9877e44f9ffe8c70f1df2` both | byte-identical |

The compiler's receipt on stdout is identical between the two runs, apart from the output-root name. The rows hold for the envelope bytes listed. A regenerated envelope after a source or schema change gets a new digest, and this proof is then re-run.

## Not in this lane

- No compiler change.
- No change under `inputs/quantum_ai_partners/`, and no hand-edited generated customer artifact.
- No deploy, no production mutation, no Docker file.
- W3 (rendering site files) and W4 (build and browser verification) belong to later lanes and the auditor.

## Verification

- `L9_MEMORY_MODE=disabled node --import tsx --test tests/unit/semantic-spec-envelope.test.ts`: 35 passed.
- `npx tsc --noEmit`: clean. `npx biome check` on the changed files: clean.
- `node scripts/validate-evidence-schemas.mjs` and `node scripts/validate-l9-boundaries.mjs`: ok.
- Full suite (`make test`): NOT RUN locally; CI owns it.
