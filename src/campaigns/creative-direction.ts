// L9_META: layer=campaign, role=creative_direction, status=active, version=1.0.0
/**
 * Competing creative directions for a compiler-path campaign (ADR-0028). The runner and the
 * compiler deps stay what they were; this supplies the part they never had: candidates that start
 * from a different idea, a comparison that says which of two sites is better designed, and a
 * critique that goes back to the author.
 *
 *   ideas     directions from the business's brief (or the operator's config), kept once settled
 *   author    direction -> presentation spec -> its pictures, through the same stages a build uses
 *             (PresentationAuthoringStage, ImageAssetPlanningStage, ImageGenerationStage)
 *   prefer    the blind judge, the built challenger against the built champion
 *   qualify   the blind judge, the champion against the kept benchmark
 *   findings  what failed on a candidate or was said against it, for one revision of its spec
 *
 * It decides nothing about the site itself: every candidate is compiled, built and measured by the
 * same pipeline, and the hard gates come before any judge is asked. Every paid call goes through
 * the campaign's spend ledger, and every paid result is kept, so a resumed campaign buys nothing
 * twice.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { compileCreativeBrief } from "../intelligence/creative-brief.js";
import {
  proposeCreativeDirections,
  standingDesignOf,
} from "../intelligence/creative-directions.js";
import type { BuildContext, ProvidedImageSpec } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { evidenceDigest } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import { FileEvidenceStore } from "../pipeline/evidence/FileEvidenceStore.js";
import { IMAGE_GENERATION_STAGE } from "../pipeline/PaidStageAdmission.js";
import type { SpendLedger } from "../pipeline/SpendLedger.js";
import {
  DELIVERED_IMAGES_REF_PREFIX,
  type DeliveredImage,
  type DeliveredImagesDocument,
  deliveredImages,
  deliveredImagesDocument,
} from "../realization/deliveredImages.js";
import {
  CONTENT_PACKAGE_REF_PREFIX,
  type RunRequestTemplate,
  withImageOutputs,
  withTypefaceOutputs,
} from "../realization/runCompileRequest.js";
import { resolveImageGenerator } from "../services/images/ImageGenerationPort.js";
import type { ImageGenerator } from "../services/images/ImageGenerator.js";
import type { WebsiteFactoryLLM } from "../services/llm.js";
import { TASK_PROFILES, TaskComplexity, TaskType } from "../services/llm.js";
import { loadShippedLlmModelConfig } from "../services/llm-config.js";
import {
  type AcceptanceFinding,
  authoredPresentationOf,
  type CreativeDirective,
  presentationTypefaces,
} from "../stages/DesignIntelligenceStage.js";
import { DomainSpecLoaderStage } from "../stages/DomainSpecLoaderStage.js";
import { ImageAssetPlanningStage, imagePlanningFor } from "../stages/ImageAssetPlanningStage.js";
import {
  IMAGE_DEGRADATION_FILE,
  type ImageGenerationDegradation,
  ImageGenerationStage,
} from "../stages/ImageGenerationStage.js";
import { PresentationAuthoringStage } from "../stages/PresentationAuthoringStage.js";
import { type BenchmarkVerdict, judgeAgainstBenchmark } from "../validation/aesthetic-benchmark.js";
import {
  AESTHETIC_RUBRIC,
  defaultJudgeDeps,
  holdsVerdict,
  type JudgeDeps,
  type JudgeReport,
  type JudgeSubject,
  judgeSubjectOf,
  orientedReason,
  orientedWords,
  runJudge,
  type ViewportName,
} from "../validation/blind-judge.js";
import { recordedJudge } from "./recorded-calls.js";

/** What a creative campaign adds to its site config. */
export interface CreativeConfig {
  /** Repository-relative DomainSpec the site is built from. */
  domain_spec: string;
  /** How many competing directions are tried. */
  directions: number;
  /** How many times a critique may go back to an author, over the whole campaign. */
  revisions: number;
  /** The pages judged, the home page first. */
  pages: string[];
  /** The operator's own directions, tried instead of proposed ones. */
  directives?: CreativeDirective[];
  /**
   * Designs of this site's earlier campaigns to go on from. Each counts as one of the directions and
   * is tried first. One the judge preferred, and something else refused, is measured again as it
   * stands; any other goes back to an author with what the judge said against it. An operator's note
   * says in words what the next version should change, and always sends the design to an author.
   */
  continues?: { campaign: string; candidate: string; note?: string }[];
  /** Pictures may be generated, up to this many US dollars each candidate. Absent: none are. */
  image_budget_usd_per_candidate?: number;
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function creativeConfigErrors(config: CreativeConfig): string[] {
  const errors: string[] = [];
  const whole = (value: unknown, min: number, max: number) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
  if (typeof config.domain_spec !== "string" || !config.domain_spec) errors.push("domain_spec");
  if (!whole(config.directions, 1, 6)) errors.push("directions must be 1 to 6");
  if (!whole(config.revisions, 0, 6)) errors.push("revisions must be 0 to 6");
  if (!Array.isArray(config.pages) || config.pages[0] !== "/")
    errors.push("pages must start with /");
  if ((config.continues?.length ?? 0) > config.directions)
    errors.push("continues must not be more than directions");
  if (
    config.continues?.some(
      ({ campaign, candidate }) => !SAFE.test(campaign) || !SAFE.test(candidate),
    )
  )
    errors.push("continues must name a campaign and a candidate");
  if (config.continues?.some(({ note }) => note !== undefined && !/\S/.test(note)))
    errors.push("a note on a continued design must say something");
  if (config.directives && config.continues)
    errors.push("directives and continues exclude each other");
  if (config.directives && config.directives.length !== config.directions)
    errors.push("directives must be as many as directions");
  if (new Set(config.directives?.map(({ id }) => id)).size !== (config.directives?.length ?? 0))
    errors.push("directives must have different ids");
  if (
    config.image_budget_usd_per_candidate !== undefined &&
    !(
      Number.isFinite(config.image_budget_usd_per_candidate) &&
      config.image_budget_usd_per_candidate > 0
    )
  )
    errors.push("image_budget_usd_per_candidate must be positive");
  return errors;
}

/** One idea a candidate is authored from. */
export interface CreativeIdea {
  directive: CreativeDirective;
  /** The candidate this one answers the critique of. */
  revises?: string;
  findings?: AcceptanceFinding[];
  /** What earlier comparisons showed when the idea was chosen; it does not change on a resume. */
  notes?: string[];
}

export interface Preference {
  preferred: boolean;
  reasons: string[];
}

/** What a candidate ships besides its spec: the pictures planned and made for it. */
interface Dressing {
  schema: "website-bot.candidate-images/v1";
  images: DeliveredImage[];
}

/** A built candidate, as a comparison needs it. */
export interface BuiltCandidate {
  id: string;
  dist: string;
  outputDigest: string;
}

export interface CreativeOptions {
  root: string;
  campaignRoot: string;
  campaignId: string;
  config: CreativeConfig;
  compileRequest: string;
  llm: Pick<WebsiteFactoryLLM, "strategize">;
  ledger: SpendLedger;
  env?: NodeJS.ProcessEnv;
  /** Test seams. */
  imageGenerator?: ImageGenerator;
  capture?: JudgeDeps["capture"];
  judgeRunner?: typeof runJudge;
}

const VIEWPORTS: ViewportName[] = ["desktop_1440", "iphone_14"];
const TRIALS = 3;
/** A critique is a short list a designer can act on, not a transcript. */
const MAX_FINDINGS = 14;
const SEVERITY = { critical: 0, major: 1, minor: 2 } as const;

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  writeFileSync(partial, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(partial, path);
}

/**
 * What the judge said against the candidate, worst first, once each. `lostTo` is for a comparison
 * between two versions of this site: the reasons it was not preferred are then about this site too.
 * Reasons given against the benchmark describe another business's pages and are left out.
 */
export function critiqueOf(report: JudgeReport, lostTo = false): AcceptanceFinding[] {
  const notes = report.trials.flatMap((trial) => {
    const [route = "/", viewport = ""] = trial.pair.split("::");
    const reason = orientedReason(trial);
    const lost =
      lostTo && trial.candidate_preference !== "CANDIDATE" && reason
        ? [
            {
              rank: 1,
              route,
              text: `${viewport}: reviewers did not prefer this page: ${reason}`,
            },
          ]
        : [];
    return [
      ...(trial.candidate_findings ?? []).flatMap((note) => {
        const said = [note.observed, note.why]
          .map((words) => orientedWords(words, trial.candidate_side))
          // Against the benchmark, what the other site does is no advice for this one.
          .filter((words) => words && (lostTo || !words.includes("the other site")));
        if (said.length === 0) return [];
        return [
          {
            rank: SEVERITY[note.severity as keyof typeof SEVERITY] ?? 1,
            route,
            text: `${viewport}${note.section ? `, ${note.section}` : ""}: ${note.dimension}: ${said.join(" ")}`,
          },
        ];
      }),
      ...lost,
    ];
  });
  const seen = new Set<string>();
  return notes
    .sort((a, b) => a.rank - b.rank)
    .filter(({ route, text }) => {
      const key = `${route} ${text.slice(0, 80).toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_FINDINGS)
    .map(({ route, text }) => ({ source: "judge" as const, route, finding: text }));
}

/** The strongest reasons a comparison gave, for the learning record. */
export function verdictReasons(report: JudgeReport, limit = 3): string[] {
  const won = report.status === "PASS";
  return [
    ...new Set(
      report.trials
        .filter((trial) => (trial.candidate_preference === "CANDIDATE") === won)
        .map((trial) => orientedReason(trial))
        .filter((reason): reason is string => Boolean(reason)),
    ),
  ].slice(0, limit);
}

export type CreativeDirector = ReturnType<typeof creativeDirector>;

/** The provider's own reason for the first picture it did not make. */
function whyMissing(ctx: BuildContext): string {
  const path = join(ctx.evidenceStore.rootDir, IMAGE_DEGRADATION_FILE);
  if (!existsSync(path)) return "";
  const { slots } = JSON.parse(readFileSync(path, "utf8")) as ImageGenerationDegradation;
  return slots[0] ? ` (${slots[0].reason})` : "";
}

export function creativeDirector(options: CreativeOptions) {
  const { root, config, ledger, llm } = options;
  const campaignRoot = resolve(options.campaignRoot);
  const env = options.env ?? process.env;
  const specPath = join(root, config.domain_spec);
  const template = parse(
    readFileSync(join(root, options.compileRequest), "utf8"),
  ) as RunRequestTemplate;
  const clientId = String(
    (parse(readFileSync(specPath, "utf8")) as { client_id?: string }).client_id,
  );
  /** Which models author and judge, and how they are set: another one is another reviewer. */
  const evaluator = evidenceDigest({
    shipped: loadShippedLlmModelConfig(TASK_PROFILES),
    overlay: env.LLM_PROFILES_FILE ? readFileSync(env.LLM_PROFILES_FILE, "utf8") : null,
    models: [env.DEEPSEEK_MODEL ?? null, env.DEEPSEEK_VISION_MODEL ?? null],
  });
  const candidateDir = (id: string) => join(campaignRoot, "candidates", id);
  const dressingPath = (id: string) => join(candidateDir(id), "images.json");

  const pinned = (prefix: string) =>
    (template.semantic_inputs ?? []).find((input) => input.ref.startsWith(prefix));
  const readPinned = <T>(prefix: string): T => {
    const input = pinned(prefix);
    if (!input?.path) throw new Error(`${options.compileRequest} pins no ${prefix}* input`);
    return JSON.parse(readFileSync(join(root, input.path), "utf8")) as T;
  };

  /** The base request's own pictures: the client's logo and photographs, never a generated one. */
  const baseImages = (): DeliveredImage[] => {
    if (!pinned(DELIVERED_IMAGES_REF_PREFIX)) return [];
    const assets = new Map(
      template.outputs.map((output) => [`/${output.path.replace(/^public\//, "")}`, output.asset]),
    );
    const file = (src: string): string => {
      const path = assets.get(src)?.path;
      if (!path)
        throw new Error(`${options.compileRequest} delivers ${src} but pins no file for it`);
      return resolve(root, path);
    };
    return readPinned<DeliveredImagesDocument>(DELIVERED_IMAGES_REF_PREFIX).images.map((image) => ({
      ...image,
      absolutePath: file(image.src),
      variants: image.variants?.map((variant) => ({
        ...variant,
        absolutePath: file(variant.src),
      })),
    }));
  };

  /** A build context holding what authoring and picture planning read, and nothing else. */
  const contextFor = async (id: string): Promise<BuildContext> => {
    const buildId = `${options.campaignId}-${id}`.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120);
    const startedAt = new Date(0);
    // A recorded exchange keeps the seal beside the payload; a run's own package carries it inside.
    const { seal, ...rest } = readPinned<Record<string, unknown> & { seal?: object }>(
      CONTENT_PACKAGE_REF_PREFIX,
    );
    const contentPackage = { ...rest, ...seal } as unknown as NonNullable<
      BuildContext["structuredContentPackage"]
    >;
    const evidenceStore = new FileEvidenceStore({
      rootDir: join(candidateDir(id), "authoring"),
      clientId,
      buildId,
      mode: "local-proof",
      now: () => startedAt,
    });
    const ctx = {
      buildId,
      clientId,
      dryRun: false,
      mode: "local-proof",
      autoRegisterSeoBot: false,
      buildIntent: "COPY",
      llm,
      outputDir: candidateDir(id),
      evidenceStore,
      evidenceIndex: await evidenceStore.initialize(),
      resume: false,
      structuredContentPackage: contentPackage,
      qualityEvidence: { seoBaseline: "pending", visualQa: "pending" },
      generatedContent: new Map(),
      generatedSchemas: new Map(),
      visualQaPassed: false,
      stageResults: new Map(),
      startedAt,
    } as unknown as BuildContext;
    await new DomainSpecLoaderStage(specPath).run(ctx);
    const declared = ctx.domainSpec.assets?.providedImages ?? [];
    const known = new Set(declared.map((image) => image.intendedPlacement));
    const client = baseImages()
      .filter((image) => image.source !== "generated" && !image.placement.startsWith("global:"))
      .filter((image) => !known.has(image.placement))
      .map(
        (image): ProvidedImageSpec => ({
          id: image.id,
          path: image.absolutePath,
          altText: image.alt,
          intendedPlacement: image.placement,
        }),
      );
    ctx.domainSpec = {
      ...ctx.domainSpec,
      assets: {
        ...ctx.domainSpec.assets,
        providedImages: [...declared, ...client],
        generation: {
          ...ctx.domainSpec.assets?.generation,
          enabled: config.image_budget_usd_per_candidate !== undefined,
          ...(config.image_budget_usd_per_candidate !== undefined
            ? { budgetUsd: config.image_budget_usd_per_candidate }
            : {}),
        },
      },
    };
    return ctx;
  };

  let known: Promise<{ ctx: BuildContext; subject: JudgeSubject }> | undefined;
  const site = () => {
    known ??= contextFor("site").then((ctx) => ({ ctx, subject: judgeSubjectOf(ctx.domainSpec) }));
    return known;
  };

  /**
   * The image provider behind the campaign's ledger. Each picture is admitted before it is asked for
   * and charged as it arrives, so a campaign killed between two pictures has paid for what it holds,
   * and a picture already held costs nothing.
   */
  const boughtPictures = (): ImageGenerator | undefined => {
    if (config.image_budget_usd_per_candidate === undefined) return undefined;
    const resolution = options.imageGenerator ? undefined : resolveImageGenerator({ env });
    const provider =
      options.imageGenerator ??
      (resolution?.status === "configured" ? resolution.generator : undefined);
    if (!provider) return undefined;
    const cost = provider.costPerImageUsd ?? 0;
    return {
      costPerImageUsd: cost,
      async generate(request) {
        ledger.admit("images", cost, IMAGE_GENERATION_STAGE);
        const result = await provider.generate(request);
        ledger.charge("images", cost, "provider_reported", IMAGE_GENERATION_STAGE);
        return result;
      },
    };
  };

  /** The earlier designs to go on from, each with the direction it was authored from. */
  const continued = (config.continues ?? []).map(({ campaign, candidate, note }) => {
    const from = join(dirname(campaignRoot), campaign);
    const spec = join(from, "candidates", candidate, "presentation.yaml");
    const { proposals } = JSON.parse(readFileSync(join(from, "proposals.json"), "utf8")) as {
      proposals: { candidate_id: string; idea?: CreativeIdea }[];
    };
    const directive = proposals.find((entry) => entry.candidate_id === candidate)?.idea?.directive;
    if (!directive || !existsSync(spec))
      throw new Error(`${campaign} holds no authored design ${candidate}`);
    const judged = join(from, "candidates", candidate, "judge");
    const reports = (existsSync(judged) ? readdirSync(judged).sort() : [])
      .filter((name) => name.startsWith("vs-") && existsSync(join(judged, name, "report.json")))
      .map((name) => JSON.parse(readFileSync(join(judged, name, "report.json"), "utf8")));
    return {
      directive: note
        ? { ...directive, statement: `${directive.statement} The operator asks for: ${note}` }
        : directive,
      text: readFileSync(spec, "utf8"),
      findings: (reports as JudgeReport[]).flatMap((report) => critiqueOf(report, true)),
      preferred:
        !note &&
        reports.length > 0 &&
        (reports as JudgeReport[]).every(
          ({ aggregate }) => (aggregate.wilson_lower_bound ?? 0) > 0.5,
        ),
    };
  });

  /**
   * A campaign's inputs are what its candidates were authored from and compared on. Changing one half
   * way would keep earlier work under a different question, so it is refused: that is a new campaign.
   * How many revisions are allowed is a budget, not an input.
   */
  const bindInputs = (): void => {
    const path = join(campaignRoot, "creative-inputs.json");
    const { revisions: _revisions, ...inputs } = config;
    const file = (path: string) => sha256(readFileSync(join(root, path), "utf8"));
    const digests = {
      schema: "website-bot.creative-inputs/v2",
      config: evidenceDigest(
        continued.length > 0
          ? { ...inputs, designs: continued.map(({ text }) => sha256(text)) }
          : inputs,
      ),
      compile_request: file(options.compileRequest),
      domain_spec: file(config.domain_spec),
      pinned_inputs: evidenceDigest(
        (template.semantic_inputs ?? []).map((input) => (input.path ? file(input.path) : null)),
      ),
      judge: evidenceDigest([evaluator, readFileSync(AESTHETIC_RUBRIC.instruction, "utf8")]),
    };
    if (!existsSync(path)) {
      writeJson(path, digests);
      return;
    }
    const recorded = JSON.parse(readFileSync(path, "utf8")) as Record<string, string>;
    const changed = (
      ["config", "compile_request", "domain_spec", "pinned_inputs", "judge"] as const
    ).filter((key) => recorded[key] !== digests[key]);
    if (changed.length > 0)
      throw new Error(
        `${options.campaignId} was started with another ${changed.join(" and ")}; start a new campaign`,
      );
  };
  bindInputs();

  /** The campaign's directions, proposed once and kept, or the operator's own. */
  const directions = async (learnings: readonly string[]): Promise<CreativeDirective[]> => {
    if (config.directives) return config.directives;
    const earlier = continued.map(({ directive }) => directive);
    const count = config.directions - earlier.length;
    if (count === 0) return earlier;
    const path = join(campaignRoot, "creative-directions.json");
    if (existsSync(path)) {
      const record = JSON.parse(readFileSync(path, "utf8")) as { directions: CreativeDirective[] };
      return [...earlier, ...record.directions];
    }
    const brief = compileCreativeBrief((await site()).ctx);
    const standing = join(candidateDir("C0"), "presentation.yaml");
    const proposed = await proposeCreativeDirections(llm, {
      brief,
      count,
      learnings,
      ...(existsSync(standing)
        ? { standing: standingDesignOf(parse(readFileSync(standing, "utf8"))) }
        : {}),
    });
    writeJson(path, {
      schema: "website-bot.creative-directions/v1",
      brief_digest: evidenceDigest(brief),
      directions: proposed,
    });
    return [...earlier, ...proposed];
  };

  /**
   * Authors a candidate's spec and obtains its pictures. The authoring record and the picture cache
   * make a second call after an interruption free. Returns the spec's canonical bytes.
   */
  const author = async (id: string, idea: CreativeIdea, variant: string): Promise<Uint8Array> => {
    const ctx = await contextFor(id);
    const earlier = idea.revises
      ? undefined
      : continued.find(({ directive }) => directive.id === idea.directive.id);
    const text = idea.revises
      ? readFileSync(join(candidateDir(idea.revises), "presentation.yaml"), "utf8")
      : earlier?.text;
    const prior = text ? (parse(text) as Record<string, unknown>) : undefined;
    const revision = { prior: prior ?? {}, findings: idea.findings ?? earlier?.findings ?? [] };
    await new PresentationAuthoringStage({
      specPath,
      workspaceRoot: root,
      variant,
      directive: idea.directive,
      learnings: idea.notes ?? [],
      ...(earlier?.preferred ? { start: prior } : prior ? { revision } : {}),
    }).run(ctx);
    const authored = authoredPresentationOf(ctx);
    if (!authored) throw new Error(`${id}: authoring settled no presentation`);
    await new ImageAssetPlanningStage(
      imagePlanningFor({ requestPath: options.compileRequest }),
    ).run(ctx);
    const generator = boughtPictures();
    const planned = (ctx.imageAssetPlan?.assets ?? []).filter(
      (asset) => asset.resolution.source === "generated",
    ).length;
    const cost = planned * (generator?.costPerImageUsd ?? 0);
    if (cost > (config.image_budget_usd_per_candidate ?? 0) + 1e-9)
      throw new BuildError(
        "DESIGN_REASONING_FAILED",
        `the design asks for ${planned} generated pictures ($${cost.toFixed(2)}), more than one candidate may buy`,
        false,
        { failure_class: "pictures_over_budget" },
      );
    await new ImageGenerationStage(generator).run(ctx);
    const missing = (ctx.imageAssetPlan?.assets ?? []).filter(
      (asset) =>
        asset.resolution.source === "generated" && !ctx.resolvedImages?.has(asset.placement),
    );
    // A candidate is never judged without the pictures it was designed around.
    if (missing.length > 0)
      throw new Error(
        `${id}: no picture could be made for ${missing.map((asset) => asset.placement).join(", ")}${whyMissing(ctx)}`,
      );
    const own = deliveredImages(ctx.resolvedImages?.values() ?? []);
    const placed = new Set(own.map((image) => image.placement));
    const kept = baseImages().filter(
      (image) => image.placement.startsWith("global:") && !placed.has(image.placement),
    );
    const dressing: Dressing = {
      schema: "website-bot.candidate-images/v1",
      images: [...kept, ...own]
        .sort((a, b) => a.placement.localeCompare(b.placement))
        .map((image) => ({
          ...image,
          absolutePath: relative(root, image.absolutePath),
          variants: image.variants?.map((variant) => ({
            ...variant,
            absolutePath: relative(root, variant.absolutePath),
          })),
        })),
    };
    writeJson(dressingPath(id), dressing);
    return authored.specBytes;
  };

  /**
   * `request` shipping what a creative candidate needs: the typefaces its spec sets and the pictures
   * of the authored candidate `origin`, which is itself or the one it was changed from.
   */
  const dress = (
    request: RunRequestTemplate,
    id: string,
    origin: string,
    spec: Record<string, unknown>,
  ): RunRequestTemplate => {
    const dressing = JSON.parse(readFileSync(dressingPath(origin), "utf8")) as Dressing;
    const absolute = (path: string) => (isAbsolute(path) ? path : resolve(root, path));
    const images = dressing.images.map((image) => ({
      ...image,
      absolutePath: absolute(image.absolutePath),
      variants: image.variants?.map((variant) => ({
        ...variant,
        absolutePath: absolute(variant.absolutePath),
      })),
    }));
    let outputs = withTypefaceOutputs(request.outputs, presentationTypefaces(spec), root);
    if (!pinned(DELIVERED_IMAGES_REF_PREFIX)) {
      if (images.length > 0) throw new Error(`${options.compileRequest} binds no delivered images`);
      return { ...request, outputs };
    }
    outputs = withImageOutputs(outputs, images, root);
    const clientId = String(spec.client_id);
    const text = `${JSON.stringify(deliveredImagesDocument(clientId, images), null, 2)}\n`;
    const path = join(candidateDir(id), "delivered-images.json");
    writeFileSync(path, text, "utf8");
    const digest = `sha256:${sha256(text)}`;
    return {
      ...request,
      outputs,
      semantic_inputs: (request.semantic_inputs ?? []).map((input) =>
        input.ref.startsWith(DELIVERED_IMAGES_REF_PREFIX)
          ? {
              ...input,
              path: relative(root, path).split("\\").join("/"),
              revision: digest,
              digest,
            }
          : input,
      ),
    };
  };

  /** The judge of one comparison: the campaign's budgeted client behind its kept replies. */
  const judgeDeps = (subjects: readonly string[]): JudgeDeps => ({
    env,
    capture: options.capture ?? defaultJudgeDeps(env).capture,
    loadJudge: async () =>
      recordedJudge(
        join(campaignRoot, "judge-replies"),
        {
          judge: (instruction, userPrompt, images, _trial, expectedOutputTokens) =>
            llm.strategize(
              {
                type: TaskType.SCREENSHOT_ANALYSIS,
                complexity: TaskComplexity.HIGH,
                requiresSearch: false,
                description: "[creative-campaign] blind_pairwise",
                stage: "aesthetic-judge",
                ...(expectedOutputTokens ? { expectedOutputTokens } : {}),
              },
              instruction,
              userPrompt,
              images,
            ),
        },
        subjects,
        (reply) => holdsVerdict(reply, AESTHETIC_RUBRIC.dimensions),
        evaluator,
      ),
  });

  /**
   * A comparison that is not complete is not a lost one: it stops the campaign, which asks for what
   * is missing, a reply that held no verdict included, when it is resumed.
   */
  const requireVerdict = (report: JudgeReport, what: string): void => {
    const unasked = report.reasons.filter((reason) =>
      [
        "CAPTURE_FAILED",
        "EVALUATION_FAILED",
        "UNEXPECTED_ERROR",
        "VERDICT_INVALID",
        "MISSING_EVALUATOR_CREDENTIALS",
      ].includes(reason),
    );
    if (unasked.length > 0)
      throw new Error(
        `${what} could not be judged (${unasked.join(", ")}): ${report.errors[0] ?? "no detail"}`,
      );
  };

  const comparisonPath = (challenger: string, champion: string) =>
    join(candidateDir(challenger), "judge", `vs-${champion}`, "report.json");

  const compare = async (
    challenger: BuiltCandidate,
    champion: BuiltCandidate,
  ): Promise<{ preference: Preference; report: JudgeReport }> => {
    const { ctx, subject: about } = await site();
    const report = await (options.judgeRunner ?? runJudge)(
      {
        candidate: { dist: resolve(root, challenger.dist) },
        baseline: { dist: resolve(root, champion.dist) },
        pages: config.pages,
        viewports: VIEWPORTS,
        trials: TRIALS,
        runId: `${options.campaignId}-${challenger.id}-vs-${champion.id}`,
        clientId: ctx.clientId,
        reportPath: comparisonPath(challenger.id, champion.id),
        rubric: AESTHETIC_RUBRIC,
        subjects: { candidate: about, baseline: about },
      },
      judgeDeps([challenger.outputDigest, champion.outputDigest]),
    );
    requireVerdict(report, `${challenger.id} against ${champion.id}`);
    const { candidate_wins, decisive, wilson_lower_bound } = report.aggregate;
    return {
      report,
      preference: {
        preferred: report.status === "PASS",
        reasons:
          report.status === "PASS"
            ? []
            : [
                `blind preference over ${champion.id} not shown: ${candidate_wins} of ${decisive} decisive trials, Wilson lower bound ${wilson_lower_bound?.toFixed(3) ?? "none"} (${report.reasons.join(", ")})`,
              ],
      },
    };
  };

  const qualify = async (candidate: BuiltCandidate): Promise<BenchmarkVerdict> => {
    const { ctx, subject: about } = await site();
    const verdict = await judgeAgainstBenchmark(
      {
        dist: resolve(root, candidate.dist),
        subject: about,
        pages: config.pages,
        viewports: VIEWPORTS,
        trials: TRIALS,
        runId: `${options.campaignId}-${candidate.id}-benchmark`,
        clientId: ctx.clientId,
        outDir: join(candidateDir(candidate.id), "judge", "benchmark"),
      },
      (anchor) => judgeDeps([candidate.outputDigest, anchor]),
      options.judgeRunner,
    );
    for (const report of verdict.reports)
      requireVerdict(report, `${candidate.id} against the benchmark`);
    writeJson(join(candidateDir(candidate.id), "judge", "benchmark", "verdict.json"), {
      schema: "website-bot.benchmark-verdict/v1",
      candidate_id: candidate.id,
      output_digest: candidate.outputDigest,
      qualified: verdict.qualified,
      complete: verdict.complete,
      reasons: verdict.reasons,
      benchmark: verdict.benchmark,
    });
    return verdict;
  };

  const comparisonOf = (challenger: string, champion: string): JudgeReport | null => {
    const path = comparisonPath(challenger, champion);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as JudgeReport) : null;
  };

  return { directions, author, dress, compare, qualify, comparisonOf };
}
