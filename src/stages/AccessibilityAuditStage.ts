// L9_META: layer=stage, role=accessibility_audit, status=active, version=1.0.0
//
// Every build that writes a dist/ is audited with axe (WCAG 2.2 A and AA) at desktop and mobile
// width, on the exact bytes the build proof names, after the discoverability gate and before
// anything leaves the process. It follows PerformanceBudgetStage: the audit of the same dist by the
// same axe, browser driver and procedure is reused, never repeated; the enforcement is applied
// afresh to a reused audit, so the stage runs again on every resume; only an audit in which every
// page ran is kept. An audit that cannot be taken is NOT_RUN with its reason and, like a violation,
// refuses the build only under blocking enforcement (src/validation/accessibility-report.ts).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientPersistentAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import {
  canonicalJson,
  sanitizeEvidenceText,
  sha256Text,
} from "../pipeline/evidence/EvidenceCanonicalizer.js";
import { ACCESSIBILITY_REPORT_FILE } from "../pipeline/evidence/Qualification.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import {
  type AccessibilityConfig,
  type AccessibilityReport,
  accessibilityReport,
  loadAccessibilityConfig,
} from "../validation/accessibility-report.js";
import {
  AXE_AUDIT_VERSION,
  AXE_WCAG_TAGS,
  type AxeSiteAudit,
  auditAxeSite,
} from "../validation/axe.js";
import { DEFAULT_RENDER_VIEWPORTS } from "../validation/rendered-site.js";

const logger = createModuleLogger("stage:accessibility-audit");

type Audit = (options: { distDir: string }) => Promise<AxeSiteAudit>;

function packageVersion(name: string): string {
  try {
    return (createRequire(import.meta.url)(`${name}/package.json`) as { version: string }).version;
  } catch {
    return "unknown";
  }
}

/** What an audit depends on besides the dist: rules, viewports, procedure, axe and browser driver. */
export function auditConditionsDigest(): string {
  return sha256Text(
    canonicalJson({
      tags: AXE_WCAG_TAGS,
      viewports: DEFAULT_RENDER_VIEWPORTS,
      audit: AXE_AUDIT_VERSION,
      axe: packageVersion("axe-core"),
      playwright: packageVersion("playwright"),
    }),
  );
}

/** Every page was audited: the only audit worth keeping. */
const isComplete = (audit: AxeSiteAudit): boolean =>
  audit.pages.length > 0 && audit.pages.every(({ result }) => result.status !== "NOT_RUN");

/** The kept audit of these bytes under these conditions; anything unreadable is a miss. */
function readAudit(
  path: string,
  distDigest: string,
  conditionsDigest: string,
): AxeSiteAudit | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const kept = JSON.parse(readFileSync(path, "utf8")) as {
      dist_digest?: string;
      conditions_digest?: string;
      audit?: AxeSiteAudit;
    };
    return kept.dist_digest === distDigest &&
      kept.conditions_digest === conditionsDigest &&
      kept.audit &&
      isComplete(kept.audit)
      ? kept.audit
      : undefined;
  } catch (error) {
    logger.warn({ path, error: String(error) }, "Unreadable accessibility audit; auditing");
    return undefined;
  }
}

function keepAudit(path: string, value: object): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
}

/** The first problems of a refused report, for the error message. */
function problems(report: AccessibilityReport): string {
  return [
    ...report.violations.map(
      (violation) =>
        `${violation.route}@${violation.viewport} ${violation.rule} on ${violation.nodes.length} node(s)`,
    ),
    ...report.not_run.map((page) => `${page.route}@${page.viewport} not audited: ${page.detail}`),
    ...report.undecided.map(
      (node) => `${node.route}@${node.viewport} ${node.rule} undecided at ${node.target}`,
    ),
  ]
    .slice(0, 8)
    .join("; ");
}

export class AccessibilityAuditStage implements Stage {
  name = "accessibility-audit";
  version = "1.0.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["build" as const],
    outputs: (_ctx: BuildContext) => [],
    resumable: false,
    externalMutation: false,
  };

  constructor(
    private readonly audit: Audit = auditAxeSite,
    private readonly loadConfig: () => AccessibilityConfig = () => loadAccessibilityConfig(),
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info("[dry-run] Would audit the built site's accessibility");
      return;
    }
    const build = await ctx.evidenceStore.readBuild();
    if (!build)
      throw new BuildError(
        "EVIDENCE_ARTIFACT_MISSING",
        "accessibility-audit requires persisted build evidence",
      );
    const config = this.loadConfig();
    const distDigest = build.value.distDigest;
    const conditionsDigest = auditConditionsDigest();
    const cachePath = join(
      clientPersistentAssetRoot(ctx),
      "accessibility",
      `${distDigest}.${conditionsDigest}.json`,
    );
    const started = Date.now();
    let audit = readAudit(cachePath, distDigest, conditionsDigest);
    const reused = audit !== undefined;
    let auditError: string | undefined;
    if (!audit) {
      try {
        audit = await this.audit({ distDir: build.value.distDir });
        if (isComplete(audit))
          keepAudit(cachePath, {
            dist_digest: distDigest,
            conditions_digest: conditionsDigest,
            audit,
          });
      } catch (error) {
        auditError = sanitizeEvidenceText(error instanceof Error ? error.message : String(error));
        audit = { engine: null, pages: [] };
      }
    }
    const report = {
      ...accessibilityReport(config, audit),
      dist_digest: distDigest,
      conditions_digest: conditionsDigest,
      reused,
      duration_ms: Date.now() - started,
      ...(auditError ? { audit_error: auditError } : {}),
    };
    const reportPath = resolve(ctx.evidenceStore.rootDir, ACCESSIBILITY_REPORT_FILE);
    mkdirSync(ctx.evidenceStore.rootDir, { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
    if (report.refuses_release)
      throw new BuildError(
        "ACCESSIBILITY_AUDIT_FAILED",
        `accessibility audit ${report.status} under blocking enforcement (report: ${reportPath}): ${auditError ?? problems(report)}`,
        false,
        { reportPath },
      );
    logger.info(
      {
        reportPath,
        status: report.status,
        enforcement: report.enforcement,
        summary: report.summary,
        reused,
        durationMs: report.duration_ms,
        auditError,
      },
      "Accessibility audit recorded",
    );
  }
}
