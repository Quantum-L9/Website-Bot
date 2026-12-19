# Quantum AI Partners website spec: Foundation alignment

This directory restates the Quantum AI Partners (`quantumaipartners_com`) website as the three semantic roots that `Quantum-L9/.github` defines:

- [`product-topology.yaml`](product-topology.yaml)
- [`repository-spec.yaml`](repository-spec.yaml)
- [`workflow-spec.yaml`](workflow-spec.yaml)

Every schema, contract, invariant, profile, lifecycle and authority identity in them resolves in Foundation at `Quantum-L9/.github@a30491ef6619ab0b2d629d494e86c475b3e0ff59` (admitted v3.60.0). Eleven of the twelve Foundation files used are identical at the engine pin `88f6f96c`; `semantics/artifact_model.yaml` gained the 24-line `product_authored_source` section between the two revisions, and the `compiled_artifact` and `validation_receipt` sections this pack copies from it are unchanged. Product-owned values come only from Website-Bot's existing QAP sources, each cited by repository coordinate and raw-byte digest. Nothing in `semantic/sce-gdr-02/`, `realized/` or the domain spec is changed.

## Why this exists

The current QAP compile request (`semantic/sce-gdr-02/quantumaipartners_com.v2.compile-request.yaml`) rides on identities Foundation does not admit:

- `l9.semantic-spec/v1` and `l9.semantic-compile-request/v1`;
- the profile `website-bot.compilation/sce-gdr-02-site@1`;
- the bindings `l9.binding/templated-text@1` and `l9.binding/opaque-asset@1`, and their target IRs;
- the authority `assumed-admitted-semantic-compiler-foundation@1`.

This pack uses none of them.

## Field-to-Foundation map

| Spec element | Value | Foundation source |
|---|---|---|
| `schema` (3 roots) | `l9.product-topology/v1`, `l9.repository-semantics/v1`, `l9.workflow-spec/v1` | `product_topology.schema.yaml`, `repository_spec.schema.yaml`, `workflow_spec.schema.yaml` |
| `product.kind`, `archetype_ref` | `unknown` | `product_kinds.yaml` admits `node`, `dependency`; rule `unadmitted_or_unresolved_kind_must_remain_explicit_unknown` |
| Identity dimensions | product authored; release, runtime, constellation, actor and surface left unauthored | `identity_model.yaml` (`dynamic: true`); rule `dynamic_identity_is_resolved_into_identity_assertion_not_authored_as_static_session_fact`; `l9.contract/product-release@1` |
| `identity.resolution` | `l9.contract/identity-resolution@1`, `l9.schema/identity-assertion@1` | `contracts.yaml`, `identity_assertion.schema.yaml` |
| Capability entry | `id, semantic_owner, semantic_scope, purpose, effect_class, requires, authorization_requirements` | `capabilities.yaml` `capability_entry_contract` |
| `effect_class` | `unknown` | `capabilities.yaml` `effect_class_model.admitted_global_classes: []` |
| `requirements` | 12 contracts, 7 invariants | `contracts.yaml`, `invariants.yaml` (each id verified present) |
| `hard_constraints` | the 16 `content_guardrails.forbidden_claims` | product-owned, from the DomainSpec |
| `admission` | `exact_product_topology` under `l9.authority/product-admission`, `decision_ref: null` | `authority_model.yaml` |
| `lifecycle` | `product_topology`, state `candidate` | `lifecycle.yaml` |
| `build.compilation_profile_ref` | `l9.compilation/product-build@1` | `compilation_profiles.yaml` (the only admitted profile) |
| `distribution.release_contract_refs` | `l9.contract/product-release@1` | `contracts.yaml` |
| RepositorySpec `repository` / `identity.class` | `website-bot`, `l9.repository-class/l9@1` | `repository_registry.yaml` entry `website-bot`; `repository_classes.yaml` |
| WorkflowSpec steps and transitions | `id, operation, preconditions, inputs, outputs`; `from, to, guard` | `workflow_calculus.yaml` primitives |
| Step operations | resolution, binding_selection, lowering, rendering, validation | `compiler_contract.yaml` `operations` |
| `failure_semantics` | verbatim | `compiler_contract.yaml` `failure_semantics` |
| `recovery` | verbatim | `workflow_calculus.yaml` `recovery.generic_rules` |
| `outputs` | `compiled_artifact`, `validation_receipt` | `artifact_model.yaml` |
| `validation` | requires and acceptance | `l9.contract/validation-and-correctness@1` |

Two encodings have no Foundation counterpart and are stated as such:

- **`unknown` literal:** `product_kind_or_explicit_unknown` names the explicit Unknown, but Foundation defines no literal for it. `unknown` is the form the compiler recognises.
- **`ordinal`:** each WorkflowSpec step carries `ordinal`, the compiler's encoding of its position in the ordered composition (`workflow_calculus.yaml` `composition.ordered`). Without it the engine crashes on the WorkflowSpec.

The RepositorySpec's nested keys follow the compiler, which `repository_spec.schema.yaml` names as the owner of that undeclared grammar.

Deliberately not added, because Foundation does not define them and only the compiler requests them:

- `provenance.current_revision`;
- `capability_ref` and `contract_refs` on capability entries (Foundation's name is `id`);
- the repository projection calculus `l9.repository-projection/v1`.

## Result at the compiler

Recorded in [`evidence/RUN.md`](evidence/RUN.md):

- All three roots pass the compiler's seed validation.
- The ProductTopology and WorkflowSpec validate against their Foundation schemas.
- `product-lock` refuses with a typed `UNRESOLVED_REFERENCE` on U-01: "target ProductKind has no admitted archetype catalog".

That refusal is correct under Foundation. Declaring the website a `node` or `dependency` to get past it would contradict `product_kinds.yaml`.

## What blocks realization, and who owns it

| Item | Owner |
|---|---|
| U-01: no admitted ProductKind for a website; the archetype follows (U-02) | Quantum-L9/.github |
| No admitted target binding for a static website. `templated-text` and `opaque-asset` exist only in the compiler | Quantum-L9/.github, Quantum-L9/l9-semantic-compiler-engine |
| U-03: the site capability's effect class | Quantum-L9/Website-Bot |
| No declared validation or conformance contract for the site, so `validate` yields `unknown` | Quantum-L9/Website-Bot |
| Content input is the recorded SEO-Bot replay package, not an exact SEO-Bot commit | Quantum-L9/SEO-Bot |
| Compiler requires `current_revision` and `capability_ref`/`contract_refs`, which Foundation does not define | Quantum-L9/l9-semantic-compiler-engine |

## Repository structure roots

`repository-spec.yaml` declares no `repository_structure` root. Under `artifact_model.yaml` `product_authored_source` at `a30491ef`, a file's provenance role maps only from an owner-declared root that contains its path, so none of the three roots here, nor the DomainSpec inputs they cite by digest, carries a role under that rule. This is deliberate for a candidate pack: declaring `semantic_roots` would assert, for the whole repository, where product semantics live, and that is the repository owner's decision, not this pack's. It is recorded as an open owner item, not resolved here. The engine pin `88f6f96c` predates the rule, so the compile evidence does not exercise it.
