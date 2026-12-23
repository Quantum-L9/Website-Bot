// L9_META: layer=contract, role=handoff_improvement_loop, status=active, version=1.0.0
//
// The optional parts of the v3 handoff that close the improvement loop (bot-interop 1.10.0): what
// the host reported about the release, what each page says, which accepted proposals the release
// contains, and where the site sends analytics.
//
// Every value is read from this build's evidence or configuration. What the evidence does not hold
// is left out with the reason, never filled in: SEO-Bot measures from what is sent here.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type HandoffAnalytics,
  type HandoffRelease,
  type ImprovementRef,
  isRoutePath,
  isUtcInstant,
  ROUTE_CONTENT_DIGEST_SCHEMA,
} from "@quantum-l9/bot-interop";
import { posthogConfiguration } from "../build-sandbox/shell-policy.js";
import {
  type ImprovementSnapshot,
  snapshotRefs,
  snapshotSite,
} from "../intelligence/improvement-snapshot.js";
import type { BuildProof } from "../pipeline/evidence/BuildProof.js";
import type { DeploymentEvidence } from "../pipeline/evidence/DeploymentEvidence.js";
import type { RenderedSiteValidationReport } from "../validation/rendered-site.js";
import { routeContentDigests } from "../validation/route-content-digest.js";

/** The most pages the contract's `release.routes` holds. */
const MAX_RELEASE_ROUTES = 500;

/** The page digests of exactly the files this build released; throws with the reason if it has none. */
function releasedRoutes(rootDir: string, build: BuildProof): HandoffRelease["routes"] {
  const path = join(rootDir, "rendered-site-validation.json");
  if (!existsSync(path)) throw new Error("the build kept no rendered-site report");
  let report: RenderedSiteValidationReport;
  try {
    report = JSON.parse(readFileSync(path, "utf-8")) as RenderedSiteValidationReport;
  } catch {
    throw new Error("the rendered-site report is unreadable");
  }
  if (report.build_id !== build.buildId || report.dist_digest !== build.distDigest)
    throw new Error("the rendered-site report is not of the files that were released");
  const routes = routeContentDigests(report);
  if (routes.length === 0 || routes.length > MAX_RELEASE_ROUTES)
    throw new Error(
      `the site has ${routes.length} pages, and a handoff holds 1 to ${MAX_RELEASE_ROUTES}`,
    );
  const unusable = routes.find((route) => !isRoutePath(route.path));
  if (unusable) throw new Error(`${unusable.path} is not a page path the handoff can name`);
  return routes;
}

/** The handoff's `release`, or why this build's evidence does not allow one. */
export function handoffRelease(
  rootDir: string,
  build: BuildProof,
  deployment: DeploymentEvidence,
): { release: HandoffRelease } | { omitted: string } {
  if (deployment.reportedTarget === undefined)
    return { omitted: "the deployment was recorded without the target Vercel reported" };
  if (!isUtcInstant(deployment.readyAt))
    return { omitted: "the deployment has no usable ready time" };
  try {
    return {
      release: {
        // Anything but Vercel's own "production" is not a production release.
        target: deployment.reportedTarget === "production" ? "production" : "preview",
        ready_at: deployment.readyAt,
        content_digest_schema: ROUTE_CONTENT_DIGEST_SCHEMA,
        routes: releasedRoutes(rootDir, build),
      },
    };
  } catch (error) {
    return { omitted: error instanceof Error ? error.message : String(error) };
  }
}

/** The proposals the handoff names, or why it names none of the ones the build was given. */
export function handoffImprovementRefs(
  snapshot: ImprovementSnapshot,
  release: ReturnType<typeof handoffRelease>,
  deployment: DeploymentEvidence,
): { refs: ImprovementRef[] } | { omitted: string } {
  if ("omitted" in release) return { omitted: `the handoff has no release: ${release.omitted}` };
  if (release.release.target !== "production")
    return {
      omitted: `Vercel reported ${deployment.reportedTarget ? `target ${deployment.reportedTarget}` : "a preview"}${deployment.target === "production" ? ", although production was asked for" : ""}; only a production release is measured`,
    };
  return { refs: snapshotRefs(snapshot) };
}

/** Set when SEO-Bot knows the released site under another host than the proposals name. */
export function siteMismatch(
  snapshot: ImprovementSnapshot,
  domain: string,
  deployment: Pick<DeploymentEvidence, "deploymentUrlReason"> | undefined,
): string | undefined {
  const site = snapshotSite(snapshot);
  const released = domain.replace(/^www\./, "").toLowerCase();
  return site === released
    ? undefined
    : `the proposals are for ${site}, and this release is registered as ${released}. SEO-Bot measures a proposal only on its own site, so it will answer "unknown" for them. ${deployment?.deploymentUrlReason ? `Why not ${site}: ${deployment.deploymentUrlReason}` : `Assign ${site} to the Vercel project's production deployment`}`;
}

/** The PostHog project number, or undefined when none is set. Throws on anything but digits. */
export function posthogProjectId(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.PUBLIC_POSTHOG_PROJECT_ID?.trim();
  if (!value) return undefined;
  // The value is not repeated: a key put here by mistake would end in a log.
  if (!/^\d{1,12}$/.test(value))
    throw new Error(
      "PUBLIC_POSTHOG_PROJECT_ID must be the numeric PostHog project id (Project settings), not a key",
    );
  return value;
}

/** Where the site sends analytics; undefined when it sends none or its project is not set. */
export function handoffAnalytics(
  env: NodeJS.ProcessEnv = process.env,
): HandoffAnalytics | undefined {
  const projectId = posthogProjectId(env);
  const configuration = projectId ? posthogConfiguration(env) : undefined;
  return projectId && configuration
    ? { provider: "posthog", project_id: projectId, ingestion_host: configuration.host }
    : undefined;
}
