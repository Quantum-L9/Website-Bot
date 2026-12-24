// L9_META: layer=stage, role=presentation_authoring, status=active, version=1.0.0
//
// WB-CREATIVE-INTELLIGENCE-01. Authors the site's presentation once its content is accepted and
// before a picture is planned, so three things that used to disagree now read one document: the
// author sees the copy it lays out (gap W0-G4), image planning plans the pictures this spec places
// (gap W0-G5), and the compiler realizes the same spec.
//
// The model still authors only website-bot.presentation-spec/v1 (ADR-0024); the gates are those of
// authorPresentationSpec. The accepted spec is kept with the build's evidence under the digest of
// everything it was authored from. A resumed build whose inputs are unchanged admits that record
// again, through the same gates, and buys nothing.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { authoringCapabilities } from "../../scripts/generate-presentation-envelope.js";
import { generateSemanticSpecEnvelope } from "../../scripts/generate-semantic-spec.js";
import { createModuleLogger } from "../core/logger.js";
import { compileCreativeBrief, markFile } from "../intelligence/creative-brief.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { evidenceDigest } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { presentationFitErrors } from "../realization/presentationFit.js";
import { placedPicturesOf } from "../realization/presentationPlacements.js";
import { sha256Text } from "../services/hashing.js";
import { type MarkGround, markGroundOf } from "../services/images/markGround.js";
import {
  type AuthoredPresentation,
  admitPresentationSpec,
  authorPresentationSpec,
  type CreativeDirective,
  type DesignReferenceEvidence,
  type PresentationAuthoringInput,
  recordAuthoredPresentation,
} from "./DesignIntelligenceStage.js";
import { ImageAssetPlanningStage } from "./ImageAssetPlanningStage.js";

const logger = createModuleLogger("stage:presentation-authoring");

export const PRESENTATION_AUTHORING_RECORD_SCHEMA =
  "website-bot.presentation-authoring-record/v1" as const;
export const PRESENTATION_AUTHORING_FILE = "presentation-authoring.json";
const SELECTION_FILE = "presentation-authoring-selection.json";
const SELECTION_SCHEMA = "website-bot.presentation-authoring-selection/v1" as const;
const SCHEMA_PATH = "schemas/presentation-spec.schema.json";
const AUTHORED_DIR = "semantic/sce-gdr-02/presentation/authored";
/**
 * How often a refused reply goes back to the author with the validator's errors. Two, because the
 * composition rules are only checked on a spec whose schema already holds (ADR-0028).
 */
export const AUTHORING_CORRECTIONS = 2;

export interface PresentationAuthoringSelection {
  /** Names the authored spec: `<client_id>.<variant>`. */
  readonly variant?: string;
  /** The creative direction to pursue; competing candidates differ by this. */
  readonly directive?: CreativeDirective;
  /** An accepted spec to revise, and what reviewers found on the page it made. */
  readonly revision?: PresentationAuthoringInput["revision"];
  /** What earlier comparisons of designs showed. Advice for the author, never a rule. */
  readonly learnings?: readonly string[];
  /**
   * A design of an earlier run to take as it stands. The author is asked only to correct what this
   * run's rules refuse in it.
   */
  readonly start?: Record<string, unknown>;
  /**
   * Workspace-relative path of a presentation spec already authored and accepted. It is admitted
   * against this run's inputs and no provider is called.
   */
  readonly acceptedSpec?: string;
}

/**
 * Keeps the choice with the build when it starts, so a build stopped before its authoring stage
 * resumes with the same choice instead of quietly realizing the committed presentation.
 */
export function recordAuthoringSelection(
  rootDir: string,
  selection: PresentationAuthoringSelection,
): void {
  mkdirSync(rootDir, { recursive: true });
  writeFileSync(
    join(rootDir, SELECTION_FILE),
    `${JSON.stringify({ schema: SELECTION_SCHEMA, selection }, null, 2)}\n`,
    "utf-8",
  );
}

/** The choice a build was started with; undefined when it was started without authoring. */
export function recordedAuthoringSelection(
  rootDir: string,
): PresentationAuthoringSelection | undefined {
  const path = join(rootDir, SELECTION_FILE);
  if (!existsSync(path)) return undefined;
  let record: { schema?: string; selection?: PresentationAuthoringSelection } | null = null;
  try {
    record = JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    // Reported below with the same refusal as a foreign document.
  }
  if (record?.schema !== SELECTION_SCHEMA || !record.selection)
    throw new BuildError("CHECKPOINT_INVALID", `${SELECTION_FILE} is not an authoring selection`);
  return record.selection;
}

/**
 * The authoring choice of a command line. A new build takes it from the flags. A resumed build keeps
 * the one it was started with, unless the operator names an accepted spec, which replaces it; one
 * started without authoring cannot begin it, since its evidence realizes another presentation.
 */
export function selectAuthoring(
  args: readonly string[],
  resumed?: { readonly buildId: string; readonly rootDir: string },
): { selection: PresentationAuthoringSelection; chosenNow: boolean } | undefined {
  const flag = "--presentation-spec";
  const value = args.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1);
  if (args.includes(flag) || value?.trim() === "")
    throw new Error(`${flag} needs its file in one argument: ${flag}=<file>`);
  const acceptedSpec = value?.trim();
  const requested = acceptedSpec !== undefined || args.includes("--author-presentation");
  if (!resumed)
    return requested
      ? { selection: { ...(acceptedSpec ? { acceptedSpec } : {}) }, chosenNow: true }
      : undefined;
  const recorded = recordedAuthoringSelection(resumed.rootDir);
  if (!recorded) {
    if (requested)
      throw new Error(
        `build ${resumed.buildId} was started without --author-presentation; start a new build to author its presentation`,
      );
    return undefined;
  }
  return acceptedSpec
    ? { selection: { ...recorded, acceptedSpec }, chosenNow: true }
    : { selection: recorded, chosenNow: false };
}

export interface PresentationAuthoringOptions extends PresentationAuthoringSelection {
  readonly specPath: string;
  readonly workspaceRoot?: string;
}

export interface PresentationAuthoringRecord {
  readonly schema: typeof PRESENTATION_AUTHORING_RECORD_SCHEMA;
  readonly build_id: string;
  readonly client_id: string;
  readonly spec_id: string;
  readonly origin: "authored" | "accepted_spec";
  /** The digest of each input the spec was authored from. */
  readonly input_digests: Readonly<Record<string, string>>;
  readonly inputs: AuthoredPresentation["inputs"] & {
    readonly brief_digest: string;
    readonly directive?: string;
  };
  readonly spec_sha256: string;
  readonly envelope_sha256: string;
  readonly spec: Record<string, unknown>;
}

function referenceEvidence(ctx: BuildContext): DesignReferenceEvidence[] {
  const intelligence = ctx.designReferenceIntelligence;
  if (!intelligence?.declared) return [];
  const summary = [
    ...intelligence.positive_patterns,
    ...intelligence.negative_patterns.map((pattern) => `avoid: ${pattern}`),
  ].slice(0, 12);
  if (summary.length === 0) return [];
  return [
    {
      ref: `website-bot.design-reference-intelligence/${ctx.clientId}`,
      sha256: evidenceDigest(intelligence),
      summary,
    },
  ];
}

export class PresentationAuthoringStage implements Stage {
  name = "presentation-authoring";
  version = "1.8.2";
  evidence = {
    inputs: (_ctx: BuildContext): EvidenceKind[] => [],
    outputs: (_ctx: BuildContext): EvidenceKind[] => [],
    // Runs on every resume and reads its own record back: the spec lives in this process, and the
    // stages after it need it.
    resumable: false,
    externalMutation: false,
  };

  private readonly workspaceRoot: string;

  constructor(private readonly options: PresentationAuthoringOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
  }

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would author the presentation from the accepted content");
      return;
    }
    const file = markFile(ctx);
    const markGround = file ? await markGroundOf(resolve(this.workspaceRoot, file)) : undefined;
    const input = this.authoringInput(ctx, markGround);
    const accepted = this.acceptedSpecText();
    const digests = {
      identity: evidenceDigest({ client: input.clientId, variant: input.variant }),
      domain_spec: evidenceDigest(input.domainSpec),
      content: input.contentPackage.sha256,
      references: evidenceDigest(input.designReferences),
      schema: sha256Text(new TextDecoder().decode(input.schemaBytes)),
      capabilities: evidenceDigest(authoringCapabilities()),
      brief: evidenceDigest(input.creativeBrief),
      directive: evidenceDigest(input.directive ?? null),
      accepted_spec: accepted === undefined ? "none" : sha256Text(accepted),
      // Named only when given, so a record written before they existed still answers its build.
      ...(input.revision ? { revision: evidenceDigest(input.revision) } : {}),
      ...(input.learnings ? { learnings: evidenceDigest(input.learnings) } : {}),
      ...(this.options.start ? { start: evidenceDigest(this.options.start) } : {}),
    };
    const recorded = this.readRecord(ctx, input, digests);
    const authored = recorded ?? (await this.obtain(ctx, input, accepted));
    if (!recorded) this.writeRecord(ctx, input, digests, authored);
    recordAuthoredPresentation(ctx, authored);
    logger.info(
      { specId: authored.specId, revision: authored.revision, reused: Boolean(recorded) },
      "Presentation settled for this build",
    );
  }

  /** The accepted spec the build was given, as text; undefined when it authors its own. */
  private acceptedSpecText(): string | undefined {
    const accepted = this.options.acceptedSpec;
    if (!accepted) return undefined;
    const path = this.confined(accepted);
    try {
      return readFileSync(path, "utf-8");
    } catch {
      throw new BuildError(
        "MISSING_INPUT",
        `accepted presentation spec is unreadable: ${accepted}`,
      );
    }
  }

  private async obtain(
    ctx: BuildContext,
    input: PresentationAuthoringInput,
    accepted: string | undefined,
  ): Promise<AuthoredPresentation> {
    if (accepted === undefined)
      return authorPresentationSpec(ctx, input, {
        corrections: AUTHORING_CORRECTIONS,
        ...(this.options.start ? { start: this.options.start } : {}),
      });
    let spec: unknown;
    try {
      spec = parse(accepted);
    } catch {
      // Reported below with the same refusal as any other document.
    }
    if (!spec || typeof spec !== "object" || Array.isArray(spec))
      throw new BuildError(
        "VALIDATION_FAILED",
        `${this.options.acceptedSpec} is not a presentation spec`,
      );
    return admitPresentationSpec(
      { ...spec, spec_id: `${input.clientId}.${input.variant}`, domain_spec: input.domainSpec },
      input,
    );
  }

  private confined(path: string): string {
    const absolute = resolve(this.workspaceRoot, path);
    const inside = relative(this.workspaceRoot, absolute);
    if (!inside || inside.startsWith("..") || isAbsolute(inside))
      throw new BuildError(
        "VALIDATION_FAILED",
        `presentation spec path escapes the repository: ${path}`,
      );
    return absolute;
  }

  /** Everything the author is given, from this run's own accepted evidence. */
  private authoringInput(ctx: BuildContext, markGround?: MarkGround): PresentationAuthoringInput {
    const contentPackage = ctx.structuredContentPackage;
    if (!contentPackage)
      throw new BuildError(
        "MISSING_INPUT",
        "presentation authoring needs the run's accepted structured content package (build_intent REDESIGN_IMPROVE)",
      );
    const envelope = parse(
      generateSemanticSpecEnvelope(ctx.domainSpecPath ?? this.options.specPath),
    ) as { id: string; revision: string };
    const variant = this.options.variant ?? "authored";
    // The same bytes the run's compile request pins (runCompileRequest.ts).
    const contentBytes = `${JSON.stringify(contentPackage)}\n`;
    return {
      clientId: ctx.clientId,
      variant,
      domainSpec: { ref: envelope.id, revision: envelope.revision },
      contentPackage: {
        ref: `seo-bot.structured-content-package/${ctx.clientId}`,
        path: `build/realization-inputs/${ctx.clientId}/${ctx.buildId}/structured-content-package.json`,
        sha256: sha256Text(contentBytes),
        routes: contentPackage.payload.routes.map((route) => ({
          route: route.route_id,
          section_ids: [
            ...route.sections.map((section) => section.section_id),
            ...((route.faqs?.length ?? 0) > 0 ? ["faqs"] : []),
          ],
        })),
      },
      designReferences: referenceEvidence(ctx),
      schemaBytes: readFileSync(resolve(this.workspaceRoot, SCHEMA_PATH)),
      // Names the document in the envelope, not the build, so equal specs give equal envelopes.
      specPath: `${AUTHORED_DIR}/${ctx.clientId}.${variant}.presentation.yaml`,
      creativeBrief: compileCreativeBrief(ctx, markGround),
      // The run's own image plan answers: a page is never designed around a picture that cannot come.
      runErrors: (spec) => [
        ...presentationFitErrors(ctx, spec, markGround),
        ...ImageAssetPlanningStage.unobtainablePictures(
          ctx,
          placedPicturesOf(spec as Parameters<typeof placedPicturesOf>[0]),
        ).map(
          ({ picture, reason }) =>
            `${picture.placement} (section ${picture.sectionIds.join(", ") || "faqs"}): ${reason}`,
        ),
      ],
      ...(this.options.directive ? { directive: this.options.directive } : {}),
      ...(this.options.revision ? { revision: this.options.revision } : {}),
      ...(this.options.learnings?.length ? { learnings: this.options.learnings } : {}),
    };
  }

  private recordPath(ctx: BuildContext): string {
    return join(ctx.evidenceStore.rootDir, PRESENTATION_AUTHORING_FILE);
  }

  /**
   * The spec this build already settled, when nothing it was authored from changed. The record is
   * admitted again rather than trusted; one that no longer passes, or was edited, is refused. A brief
   * alone can change on a resume (the client's site is read again): the settled spec then stands as
   * long as it is still admitted, so a new alt text never buys a new design.
   */
  private readRecord(
    ctx: BuildContext,
    input: PresentationAuthoringInput,
    digests: Readonly<Record<string, string>>,
  ): AuthoredPresentation | undefined {
    const path = this.recordPath(ctx);
    if (!existsSync(path)) return undefined;
    let record: PresentationAuthoringRecord;
    try {
      record = JSON.parse(readFileSync(path, "utf-8")) as PresentationAuthoringRecord;
    } catch {
      throw new BuildError("CHECKPOINT_INVALID", `${PRESENTATION_AUTHORING_FILE} is corrupt`);
    }
    if (
      record.schema !== PRESENTATION_AUTHORING_RECORD_SCHEMA ||
      record.build_id !== ctx.buildId ||
      record.client_id !== ctx.clientId
    )
      throw new BuildError(
        "CHECKPOINT_INVALID",
        `${PRESENTATION_AUTHORING_FILE} is not this build's authoring record`,
      );
    const changed = Object.keys(digests).filter(
      (name) => record.input_digests?.[name] !== digests[name],
    );
    const onlyBrief = changed.length === 1 && changed[0] === "brief";
    if (changed.length > 0 && !onlyBrief) {
      logger.warn({ changed }, "Authoring inputs changed since the recorded spec; authoring again");
      return undefined;
    }
    let admitted: AuthoredPresentation;
    try {
      admitted = admitPresentationSpec(record.spec, input);
    } catch (error) {
      if (!onlyBrief) throw error;
      logger.warn(
        { changed },
        "The recorded spec no longer fits this run's brief; authoring again",
      );
      return undefined;
    }
    if (onlyBrief) logger.info({ changed }, "Kept the recorded spec: it still fits this run");
    if (
      admitted.specSha256 !== record.spec_sha256 ||
      admitted.envelopeSha256 !== record.envelope_sha256
    )
      throw new BuildError(
        "CHECKPOINT_INVALID",
        `${PRESENTATION_AUTHORING_FILE} does not match the digests it records`,
      );
    return admitted;
  }

  private writeRecord(
    ctx: BuildContext,
    input: PresentationAuthoringInput,
    digests: Readonly<Record<string, string>>,
    authored: AuthoredPresentation,
  ): void {
    const record: PresentationAuthoringRecord = {
      schema: PRESENTATION_AUTHORING_RECORD_SCHEMA,
      build_id: ctx.buildId,
      client_id: ctx.clientId,
      spec_id: authored.specId,
      origin: this.options.acceptedSpec ? "accepted_spec" : "authored",
      input_digests: digests,
      inputs: {
        ...authored.inputs,
        brief_digest: evidenceDigest(input.creativeBrief),
        ...(input.directive ? { directive: input.directive.id } : {}),
      },
      spec_sha256: authored.specSha256,
      envelope_sha256: authored.envelopeSha256,
      spec: authored.spec,
    };
    const root = ctx.evidenceStore.rootDir;
    mkdirSync(join(root, "presentation"), { recursive: true });
    writeFileSync(
      join(root, "presentation", `${authored.specId}.presentation.yaml`),
      authored.specBytes,
    );
    // Last and in one step: a build stopped here leaves a whole record or none.
    const partial = `${this.recordPath(ctx)}.partial`;
    writeFileSync(partial, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
    renameSync(partial, this.recordPath(ctx));
  }
}
