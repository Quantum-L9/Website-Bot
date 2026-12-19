# Native compile run

| Item | Value |
|---|---|
| Engine | `Quantum-L9/l9-semantic-compiler-engine@2b50c3192256eceb3f5a3a8b67383f38a268e6c2` (v0.22.1, factory pin), run from `git archive` of that commit |
| Authority | `Quantum-L9/.github@88f6f96c2c1d7b61d7be3ede05df603f2174110b`, the engine's canonical pin |
| Command | `l9-semantic-compiler product-lock --topology product-topology.yaml --repository-spec repository-spec.yaml --workflow-spec workflow-spec.yaml --authority-root <authority> --authority-revision 88f6f96c2c1d7b61d7be3ede05df603f2174110b --output semantics.lock.yaml` |
| Exit | 2 |
| Result | `typed_failure: l9.semantic-compiler.error/UNRESOLVED_REFERENCE`, "target ProductKind has no admitted archetype catalog" (`product-lock.stdout.yaml`) |
| Cause | material Unknown U-01: `product.kind: unknown`, because Foundation admits no ProductKind for a website |

Checks that pass at the same engine:

- `validate_seed` passes for all three roots.
- `product-topology.yaml` has no violations against `product_topology.schema.yaml` at both `a30491ef` and `88f6f96c`.
- `workflow-spec.yaml` has no violations against `workflow_spec.schema.yaml` at `a30491ef`.
- Every pass carries the `workflow_calculus.yaml` step fields, every transition its fields, and every operation is in `compiler_contract.yaml`.

`product-build` was not run, because it needs the lock that `product-lock` refuses.

## Rerun after the terminal-state transitions (2026-12-19)

`workflow-spec.yaml` gained transitions into its `failed` and `unknown` terminal states (review F-477-1). At the same engine and authority revision, `validate_seed` passes for all three roots and `product-lock` returns the same output byte for byte (`product-lock.stdout.yaml`, exit 2, `UNRESOLVED_REFERENCE`). Foundation at the currently admitted revision still admits no ProductKind for a website, so the kind stays an explicit Unknown.
