// L9_META: layer=stage, role=site_quality_check, status=active, version=1.6.0
//
// Rendered-site quality check. Runs after site-build and
// rendered-site-validation in every mode that builds a site, on the dist the
// persisted build proof names, with exactly the rules of the CLI
// (`npx tsx scripts/quality/check-site.ts`, src/validation/site-quality/).
// rendered-site-validation proves every route renders what the accepted
// artifacts require; this stage judges whether the rendered copy is fit to
// ship (repeated filler, controls as body copy, internal labels, thin pages,
// cross-client literals, broken images).
//
//   PASS     the build proceeds; client_build_quality_check is PASS with the
//            report as evidence.
//   FAIL     the build stops (SITE_QUALITY_CHECK_FAILED) listing the findings;
//            the level is FAIL with the report as evidence.
//   BLOCKED  the site could not be judged (no browser, no pages): the build
//            stops the same way and the level is BLOCKED. A checker that did
//            not run is never a pass.
// There is no waiver: the factory does not ship a build its own quality
// authority rejects.
//
// Limits: when the run compiled a page-content contract that carries
// quality_rules, the checker is held to the floors, internal labels and
// no-repeat values that contract states (the same rules SEO-Bot was told to
// write to). The checker's built-in limits, read from the same shared rule
// set, apply only when the contract carries none (a COPY build has no
// contract).
//
// Authored headings: the accepted StructuredContentPackage's section headings
// are passed to the checker by route and section_id, so a heading the content
// contract wrote for a section (a crm_transformation section headed "CRM
// Transformation") is copy, while a heading that appears only because the
// template fell back to the component name still fails.

import { relative, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type { ReadinessObservation } from "../pipeline/evidence/ReadinessLadder.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import {
  type AuthoredHeadings,
  authoredHeadingKey,
  contactFactsFromSpec,
  DEFAULT_OPTIONS,
  type Finding,
  optionsFromQualityRules,
  type SiteQualityOptions,
  type SiteQualityReport,
} from "../validation/site-quality/checks.js";
import { runSiteQuality } from "../validation/site-quality/run.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
} from "../validation/validate-generated-site.js";
import { faqRenderingRoutes } from "./RedesignSchemaSerializerStage.js";

const logger = createModuleLogger("stage:site-quality-check");

/** Evidence-store file the quality report is written to. */
export const SITE_QUALITY_REPORT_FILE = "site-quality-report.json";
/** Findings quoted in the failure message; the report holds all of them. */
const QUOTED_FINDINGS = 12;

export type SiteQualityRunner = typeof runSiteQuality;

function describe(finding: Finding): string {
  const evidence = finding.evidence ? ` "${finding.evidence}"` : "";
  return `${finding.check} ${finding.page}: ${finding.detail}${evidence}`;
}

/**
 * The section headings the accepted StructuredContentPackage authored, by route
 * path and section_id: the content contract's own heading and subheading for
 * each section. The checker reads these so a heading the producer wrote is not
 * mistaken for a renderer printing the component name; a section with no
 * authored heading gets no entry and keeps the full rule.
 */
export function authoredHeadingsFrom(
  contentPackage: BuildContext["structuredContentPackage"],
): AuthoredHeadings | undefined {
  if (!contentPackage) return undefined;
  const byRoute: AuthoredHeadings = {};
  for (const route of contentPackage.payload.routes) {
    const sections: Record<string, string[]> = {};
    for (const section of route.sections) {
      const texts = [section.heading, section.subheading].filter(
        (text): text is string => typeof text === "string" && text.trim().length > 0,
      );
      if (texts.length > 0) sections[section.section_id] = texts;
    }
    byRoute[authoredHeadingKey(route.path)] = sections;
  }
  return byRoute;
}

/**
 * Checker options for this build: the compiled contract's quality_rules when
 * it carries them, else the checker's built-in limits; always the spec's
 * verified contact facts and the content package's authored headings.
 */
export function checkerOptions(
  ctx: Pick<BuildContext, "domainSpec" | "pageContentContract"> &
    Partial<Pick<BuildContext, "structuredContentPackage" | "websiteBlueprint" | "buildIntent">>,
): Partial<Omit<SiteQualityOptions, "businessName">> {
  const contactFacts = contactFactsFromSpec(ctx.domainSpec);
  const authoredHeadings = authoredHeadingsFrom(ctx.structuredContentPackage);
  const authored = authoredHeadings ? { authoredHeadings } : {};
  const facts = specFactsFrom(ctx.pageContentContract);
  const specFacts = facts.length > 0 ? { specFacts: facts } : {};
  const faq = faqOptions(ctx);
  const rules = ctx.pageContentContract?.payload.quality_rules;
  if (!rules || rules.routes.length === 0)
    return { contactFacts, ...specFacts, ...authored, ...faq };
  const fromContract = optionsFromQualityRules(DEFAULT_OPTIONS, rules);
  return {
    wordFloors: fromContract.wordFloors,
    internalLabels: fromContract.internalLabels,
    primaryNavigationLabels: fromContract.primaryNavigationLabels,
    minDuplicateWords: fromContract.minDuplicateWords,
    nearDuplicateThreshold: fromContract.nearDuplicateThreshold,
    contactFacts,
    ...specFacts,
    ...authored,
    ...faq,
  };
}

/**
 * Campaign 10 F-008: the routes that must render a complete FAQ pair.
 * REDESIGN_IMPROVE: every route the accepted blueprint gives an FAQ-renderer
 * section. COPY: every DomainSpec route that declares the `faq` component, the
 * same name the COPY renderer resolves to Faq.astro (AUDIT-405-2). FAQPage
 * fidelity (faq-jsonld-mismatch) fails on every build path regardless.
 */
export function faqOptions(
  ctx: Partial<Pick<BuildContext, "websiteBlueprint" | "buildIntent" | "domainSpec">>,
): Pick<SiteQualityOptions, "requiredFaqRoutes"> {
  const routes =
    ctx.buildIntent === "REDESIGN_IMPROVE"
      ? [...faqRenderingRoutes(ctx)]
      : (ctx.domainSpec?.routes ?? [])
          .filter((route) =>
            route.components.some((component) => normalizeComponentName(component) === "faq"),
          )
          .map((route) => normalizeRouteSlug(route.slug));
  return routes.length > 0 ? { requiredFaqRoutes: routes } : {};
}

/**
 * The spec-authored fact values the content request carried: every string
 * value (and string list item) of the page-content contract's verified
 * business_facts, across its routes, deduplicated in contract order. These
 * are exactly the facts SEO-Bot exempts from its cross-route rules (D6a), so
 * the two bots cannot disagree about which text is a fact. No contract (a
 * COPY build) carries none.
 */
export function specFactsFrom(
  contract: Pick<BuildContext, "pageContentContract">["pageContentContract"],
): string[] {
  const values = new Set<string>();
  for (const route of contract?.payload.routes ?? [])
    for (const fact of route.business_facts) {
      const items = Array.isArray(fact.value) ? fact.value : [fact.value];
      for (const item of items) if (typeof item === "string" && item.trim()) values.add(item);
    }
  return [...values];
}

export class SiteQualityCheckStage implements Stage {
  name = "site-quality-check";
  version = "1.10.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    // The verdict is recomputed on resume rather than trusted from a report.
    resumable: false,
    externalMutation: false,
  };

  constructor(private readonly check: SiteQualityRunner = runSiteQuality) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would run the rendered-site quality checker on the built site");
      return;
    }
    const build = await ctx.evidenceStore.readBuild();
    if (!build)
      throw new BuildError(
        "EVIDENCE_ARTIFACT_MISSING",
        "site-quality-check requires persisted build evidence",
      );
    const reportPath = resolve(ctx.evidenceStore.rootDir, SITE_QUALITY_REPORT_FILE);
    let report: SiteQualityReport;
    try {
      report = await this.check({
        dist: build.value.distDir,
        businessName: ctx.domainSpec.business_name,
        reportPath,
        options: checkerOptions(ctx),
      });
    } catch (error) {
      this.record(ctx, {
        state: "BLOCKED",
        evidence_ref: null,
        reason: `the quality checker could not run: ${error instanceof Error ? error.message : String(error)}`,
      });
      throw new BuildError(
        "SITE_QUALITY_CHECK_FAILED",
        `rendered-site quality check could not run: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    ctx.siteQualityReportPath = reportPath;
    const evidence_ref = relative(process.cwd(), reportPath);

    if (report.status === "PASS") {
      this.record(ctx, { state: "PASS", evidence_ref });
      logger.info(
        { reportPath, pages: report.pages.length, warnings: report.findings.length },
        "Built site passed the rendered-site quality checker",
      );
      return;
    }
    if (report.status === "BLOCKED") {
      const reason = report.errors.join("; ") || "the site could not be judged";
      this.record(ctx, { state: "BLOCKED", evidence_ref: null, reason });
      throw new BuildError(
        "SITE_QUALITY_CHECK_FAILED",
        `rendered-site quality check is BLOCKED (report: ${reportPath}): ${reason}`,
        false,
        { reportPath, errors: report.errors },
      );
    }
    const failures = report.findings.filter((finding) => finding.severity === "fail");
    this.record(ctx, {
      state: "FAIL",
      evidence_ref,
      reason: `${failures.length} failing finding(s)`,
    });
    const quoted = failures.slice(0, QUOTED_FINDINGS).map(describe).join("; ");
    const more =
      failures.length > QUOTED_FINDINGS ? `; +${failures.length - QUOTED_FINDINGS} more` : "";
    throw new BuildError(
      "SITE_QUALITY_CHECK_FAILED",
      `built site failed the rendered-site quality checker with ${failures.length} finding(s) (report: ${reportPath}): ${quoted}${more}`,
      false,
      { reportPath, findings: failures.map(describe) },
    );
  }

  private record(ctx: BuildContext, observation: ReadinessObservation): void {
    ctx.readiness = { ...ctx.readiness, client_build_quality_check: observation };
  }
}
