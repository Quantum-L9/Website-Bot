// L9_META: layer=stage, role=unknown_resolver, stage_index=2, status=active, version=4.1.0
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { hasPlaceholder } from "../pipeline/validateDomainSpec.js";

const logger = createModuleLogger("stage:unknown-resolver");

// An unfilled authoring placeholder is an unresolved input, whatever the flag's severity: a
// typed failure naming the input, every placeholder in its value and its owner, never a value
// the pipeline invents (E14, I06; finding C11-L7-F03 removed the "Unknown" and
// "pending-design-pass" literals that used to stand in for them). "Placeholder" is the shared
// definition the normalizer and the spec gate use (validateDomainSpec.hasPlaceholder): any
// {{...}}, anywhere in the value.
//
// A flag explicitly declared `unresolved` is a declared gap, not a placeholder. Error-severity
// declared gaps stay advisory: they are logged and recorded on ctx.unresolvedErrorFlags so
// downstream stages and release evidence mark the build not-publish-safe.
const PLACEHOLDER_TOKEN = /\{\{[^{}]*\}\}/g;

/** Who supplies a DomainSpec input: the spec is the client's, authored at intake. */
export const DOMAIN_SPEC_INPUT_OWNER = "the client DomainSpec (client intake / operator)";

export class UnknownResolverStage implements Stage {
  name = "unknown-resolver";
  version = "4.1.0";

  async run(ctx: BuildContext): Promise<void> {
    const flags = ctx.domainSpec.wom_flags ?? [];
    const unfilled = flags.filter((flag) => hasPlaceholder(flag.value));
    if (unfilled.length > 0)
      throw new BuildError(
        "MISSING_INPUT",
        `unresolved DomainSpec input(s): ${unfilled
          .map(
            (flag) =>
              `${flag.key} [${flag.severity}] (${(flag.value.match(PLACEHOLDER_TOKEN) ?? [flag.value]).join(", ")})`,
          )
          .join("; ")}; owner: ${DOMAIN_SPEC_INPUT_OWNER}`,
      );
    const errors = flags.filter((flag) => flag.severity === "error");
    if (errors.length > 0) {
      ctx.unresolvedErrorFlags = errors.map((flag) => flag.key);
      logger.warn(
        { unresolvedErrorFlags: ctx.unresolvedErrorFlags, advisory: true },
        `ADVISORY: ${errors.length} error-severity WOM flag(s) declared unresolved: ${ctx.unresolvedErrorFlags.join(", ")}. Proceeding WITHOUT resolution — the resulting build is NOT safe to publish.`,
      );
    }
    logger.info({ flags: flags.length }, "Unknown resolution complete");
  }
}
