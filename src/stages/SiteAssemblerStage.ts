// L9_META: layer=stage, role=retired_legacy_assembler, status=retired, version=4.0.0
//
// Campaign 11 M5-RET-ASM (DECISIONS D-10, D-13; COMPILER_NATIVE_INVARIANTS I05, I10; ADR-0024).
// The legacy site assembler is retired. The semantic compiler is the only website realization
// path: FactoryExecutionPlan plans CompilerRealizationStage in every execution mode and never
// this stage. Every responsibility the assembler carried is retained, migrated, replaced or
// retired as recorded in docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md
// (integration/legacy-responsibilities.yaml R-01..R-26).
//
// This module stays only as a fail-closed tombstone, so that any remaining reference (the F02
// scripts until M5-F02B removes them, and the witnesses that prove it is never invoked) meets a
// typed refusal instead of a realizer: running it realizes nothing, writes nothing and never
// serves as rollback. Rollback restores an accepted, digest-verified release
// (src/realization/rollback.ts resolveRollbackTarget).

import type { BuildContext } from "../pipeline/BuildContext.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { refuseLegacyRealization } from "../realization/rollback.js";

export class SiteAssemblerStage implements Stage {
  name = "site-assembler";
  version = "4.0.0";
  evidence = {
    inputs: (_ctx: BuildContext): EvidenceKind[] => [],
    outputs: (_ctx: BuildContext): EvidenceKind[] => [],
    resumable: false,
    externalMutation: false,
  };

  async canResume(_ctx: BuildContext): Promise<boolean> {
    return false;
  }

  /** Always refused with LEGACY_REALIZATION_REFUSED: legacy assembly realizes no website. */
  async run(_ctx: BuildContext): Promise<void> {
    refuseLegacyRealization("SiteAssemblerStage");
  }
}
