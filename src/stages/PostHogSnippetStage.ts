// L9_META: layer=stage, role=posthog_injection, stage_index=7, status=active, version=4.0.0
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { posthogConfiguration } from "../build-sandbox/shell-policy.js";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { evidenceDigest } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { PostRealizationTransformation } from "../pipeline/evidence/RealizationEvidence.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { sha256Text } from "../services/hashing.js";
import { analyticsClientScript, WEB_VITALS_PATH, webVitalsScript } from "./analytics-client.js";

const logger = createModuleLogger("stage:posthog-snippet");
const MARKER = "<!-- L9:POSTHOG:INJECTED -->";

/** The shell-owned analytics bootstrap, served from the site's own origin. */
export const POSTHOG_BOOTSTRAP_PATH = "/l9-shell/analytics.js";

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

const LAYOUT_PATH = "src/layouts/BaseLayout.astro";
/** The transformation's id in post-assembly-mutations.yaml. */
const TRANSFORMATION_ID = "M-02";
/** Exactly what this stage inserts, whatever key or host it was configured with. */
const INSERTED = new RegExp(
  `${MARKER}\\n<script src="${POSTHOG_BOOTSTRAP_PATH}" defer( data-posthog-[a-z-]+="[^"<>]*")+></script>\\n`,
);

const layoutDigest = (layout: string) => `sha256:${sha256Text(layout)}`;

/**
 * Record the layout edit in the run's realization evidence, before the layout is written: an
 * interruption between the two leaves the realized layout, which the next run edits and records
 * again to the same bytes. `realized` is the layout without this stage's own insertion; bytes the
 * compiler did not realize are refused here, never recorded as this stage's input.
 */
async function recordLayoutTransformation(
  ctx: BuildContext,
  realized: string,
  step: PostRealizationTransformation,
): Promise<void> {
  const stored = await ctx.evidenceStore.readRealization();
  if (!stored) return; // ReleaseReceiptStage refuses a compiler-realized source without the record.
  const record = stored.value;
  const output = record.output_files.find((file) => file.path === step.path);
  if (output?.digest !== layoutDigest(realized))
    throw new BuildError(
      "EVIDENCE_IDENTITY_MISMATCH",
      `${step.path} is not the layout the compiler realized (recorded ${output?.digest ?? "no such output"}, found ${layoutDigest(realized)}); analytics cannot be recorded on top of another change`,
    );
  const others = record.post_realization_transformations.filter(
    (entry) => entry.id !== step.id || entry.path !== step.path,
  );
  const updated = { ...record, post_realization_transformations: [...others, step] };
  if (evidenceDigest(updated) !== evidenceDigest(record))
    await ctx.evidenceStore.writeRealization(updated);
  ctx.realizationEvidence = updated;
}

export class PostHogSnippetStage implements Stage {
  name = "posthog-snippet";
  // Declared so resume can key checkpoint reuse on it (config/stage-version-manifest.json).
  // No evidence declaration: the stage always re-runs on resume and is idempotent, so its
  // checkpoint never names a realization revision the stage itself replaced.
  version = "4.1.0";

  async run(ctx: BuildContext): Promise<void> {
    // One resolution, shared with SiteAssemblerStage's CSP (OD-4).
    const legacyKey = process.env.POSTHOG_KEY;
    const posthogKey =
      process.env.PUBLIC_POSTHOG_KEY ?? (legacyKey?.startsWith("phc_") ? legacyKey : undefined);
    // A production deployment never ships without analytics (preflight: analytics.posthog).
    const required =
      process.env.POSTHOG_REQUIRED === "true" ||
      (ctx.mode === "end-to-end" && process.env.VERCEL_TARGET?.trim() === "production");
    if (!posthogKey) {
      if (required && !ctx.dryRun)
        throw new BuildError(
          "POSTHOG_INJECT_FAILED",
          "PostHog is required but no public project key is configured (PUBLIC_POSTHOG_KEY, or a phc_ POSTHOG_KEY)",
        );
      logger.warn("PostHog public project key not configured; the site ships without analytics");
      return;
    }
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(posthogKey)) {
      throw new BuildError(
        "POSTHOG_INJECT_FAILED",
        "PostHog public project key has an invalid shape",
      );
    }
    if (ctx.dryRun) {
      logger.info("[dry-run] Would inject PostHog snippet into generated BaseLayout.astro");
      return;
    }

    const layoutPath = join(ctx.outputDir, LAYOUT_PATH);
    let current: string;
    try {
      current = readFileSync(layoutPath, "utf-8");
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      throw new BuildError("POSTHOG_INJECT_FAILED", `${layoutPath} not found`);
    }
    // A re-run starts again from the realized layout, so it converges on the same bytes.
    const realized = current.replace(INSERTED, "");
    if (!realized.includes("</head>"))
      throw new BuildError(
        "POSTHOG_INJECT_FAILED",
        "Generated layout does not contain a </head> anchor",
      );

    let configuration: ReturnType<typeof posthogConfiguration>;
    try {
      configuration = posthogConfiguration();
    } catch {
      throw new BuildError("POSTHOG_INJECT_FAILED", "POSTHOG_HOST must be a valid HTTPS URL");
    }
    if (!configuration)
      throw new BuildError("POSTHOG_INJECT_FAILED", "PostHog configuration did not resolve");

    // The static CSP allows no inline script (ADR-0023 §1, OD-4): the bootstrap
    // is a shell-owned static file, configured by data- attributes on its own
    // tag. Attribute values are escaped; the key's shape is validated above and
    // the host is an https origin.
    const { key, host } = configuration;
    const snippet = `${MARKER}\n<script src="${POSTHOG_BOOTSTRAP_PATH}" defer data-posthog-key="${escapeAttribute(key)}" data-posthog-host="${escapeAttribute(host)}"></script>`;
    const layout = realized.replace("</head>", () => `${snippet}\n</head>`);
    await recordLayoutTransformation(ctx, realized, {
      id: TRANSFORMATION_ID,
      stage: this.name,
      version: this.version,
      path: LAYOUT_PATH,
      pre_digest: layoutDigest(realized),
      post_digest: layoutDigest(layout),
      config_digest: `sha256:${evidenceDigest({ key, host })}`,
    });

    for (const [path, script] of [
      [POSTHOG_BOOTSTRAP_PATH, analyticsClientScript()],
      [WEB_VITALS_PATH, webVitalsScript()],
    ] as const) {
      const scriptPath = join(ctx.outputDir, "public", path.replace(/^\//, ""));
      mkdirSync(dirname(scriptPath), { recursive: true });
      writeFileSync(scriptPath, script, "utf-8");
    }
    if (layout === current) {
      logger.info("PostHog snippet already injected; idempotent skip");
      return;
    }
    writeFileSync(layoutPath, layout, "utf-8");
    logger.info({ layoutPath, host }, "PostHog analytics injected");
  }
}
