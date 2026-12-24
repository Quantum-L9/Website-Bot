// L9_META: layer=validation, role=accessibility_report, status=active, version=1.0.0
//
// The verdict every build records on its axe audit (src/validation/axe.ts). Enforcement is
// config/accessibility-audit.json `enforcement`, shipped advisory: a violation is always recorded,
// and refuses a build only once an operator-approved pull request sets it to "blocking".
//
//   FAIL       axe found a violation on some page
//   NOT_RUN    some page, or every page, could not be audited
//   UNDECIDED  no violation, but axe could not decide some nodes; they are listed for a person
//   PASS       every page was audited and every node decided
//
// Undecided contrast alone never refuses a build: axe cannot read a colour over a gradient or a
// picture, so no change to the site could clear it. Any other undecided rule is held to the
// enforcement, as NOT_RUN is.

import { readFileSync } from "node:fs";
import { AXE_WCAG_TAGS, type AxeSiteAudit, type AxeUndecidedNode, CONTRAST_RULE } from "./axe.js";

export const ACCESSIBILITY_CONFIG_SCHEMA = "website-bot.accessibility-audit/v1";
export const ACCESSIBILITY_REPORT_SCHEMA = "website-bot.accessibility-report/v1";
export const DEFAULT_ACCESSIBILITY_CONFIG = "config/accessibility-audit.json";

export interface AccessibilityConfig {
  schema: typeof ACCESSIBILITY_CONFIG_SCHEMA;
  enforcement: "advisory" | "blocking";
}

export type AccessibilityStatus = "PASS" | "FAIL" | "UNDECIDED" | "NOT_RUN";

export interface AccessibilityReport {
  schema: typeof ACCESSIBILITY_REPORT_SCHEMA;
  status: AccessibilityStatus;
  enforcement: AccessibilityConfig["enforcement"];
  /** True only under blocking enforcement, for a violation, a missing audit or an undecided rule. */
  refuses_release: boolean;
  standard: string;
  tags: string[];
  engine: string | null;
  summary: {
    pages: number;
    violations: number;
    not_run: number;
    undecided_contrast: number;
    undecided_other: number;
  };
  violations: Array<{
    route: string;
    viewport: string;
    rule: string;
    impact: string | null;
    help: string;
    help_url: string;
    nodes: Array<{ target: string; html: string; failure_summary: string }>;
  }>;
  not_run: Array<{ route: string; viewport: string; detail: string }>;
  /** For a person to judge: the place and the colours axe could read. */
  undecided: AxeUndecidedNode[];
}

export function loadAccessibilityConfig(
  path: string = DEFAULT_ACCESSIBILITY_CONFIG,
): AccessibilityConfig {
  const config = JSON.parse(readFileSync(path, "utf8")) as AccessibilityConfig;
  if (config.schema !== ACCESSIBILITY_CONFIG_SCHEMA)
    throw new Error(`${path}: schema must be ${ACCESSIBILITY_CONFIG_SCHEMA}`);
  if (config.enforcement !== "advisory" && config.enforcement !== "blocking")
    throw new Error(`${path}: enforcement must be advisory or blocking`);
  return config;
}

export function accessibilityReport(
  config: AccessibilityConfig,
  audit: AxeSiteAudit,
): AccessibilityReport {
  const violations = audit.pages.flatMap(({ result }) =>
    result.violations.map((violation) => ({
      route: result.route,
      viewport: result.viewport,
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      help_url: violation.help_url,
      nodes: violation.nodes,
    })),
  );
  const notRun = audit.pages
    .filter(({ result }) => result.status === "NOT_RUN")
    .map(({ result }) => ({
      route: result.route,
      viewport: result.viewport,
      detail: result.error ?? "not audited",
    }));
  const undecided = audit.pages.flatMap(({ detail }) => detail.undecided);
  const undecidedContrast = undecided.filter((node) => node.rule === CONTRAST_RULE).length;
  const undecidedOther = undecided.length - undecidedContrast;
  let status: AccessibilityStatus = "PASS";
  if (violations.length > 0) status = "FAIL";
  else if (audit.pages.length === 0 || notRun.length > 0) status = "NOT_RUN";
  else if (undecided.length > 0) status = "UNDECIDED";
  const accepted = status === "PASS" || (status === "UNDECIDED" && undecidedOther === 0);
  return {
    schema: ACCESSIBILITY_REPORT_SCHEMA,
    status,
    enforcement: config.enforcement,
    refuses_release: config.enforcement === "blocking" && !accepted,
    standard: "WCAG 2.2 Level A and AA (axe-core tags)",
    tags: [...AXE_WCAG_TAGS],
    engine: audit.engine,
    summary: {
      pages: audit.pages.length,
      violations: violations.length,
      not_run: notRun.length,
      undecided_contrast: undecidedContrast,
      undecided_other: undecidedOther,
    },
    violations,
    not_run: notRun,
    undecided,
  };
}
