// L9_META: layer=test, role=accessibility_audit, status=active, version=1.0.0
//
// Every build is audited with axe on its exact dist. An advisory finding is recorded and never fails
// a build; a blocking one does. An audit that did not run is NOT_RUN, a node axe could not decide is
// listed with its place and colours, and neither is ever a pass.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { compile } from "../../scripts/validate-evidence-schemas.mjs";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  ACCESSIBILITY_REPORT_FILE,
  type QualificationRecord,
  qualificationRecord,
  validateQualificationRecord,
} from "../../src/pipeline/evidence/Qualification.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { AccessibilityAuditStage } from "../../src/stages/AccessibilityAuditStage.js";
import { qualificationRefusals } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import {
  type AccessibilityConfig,
  loadAccessibilityConfig,
} from "../../src/validation/accessibility-report.js";
import {
  type AxePageAudit,
  type AxeSiteAudit,
  type AxeUndecidedNode,
  auditAxeSite,
} from "../../src/validation/axe.js";
import {
  cleanupContext,
  fixtureAssemblyManifest,
  fixtureContext,
  persistFixtureBuildProof,
} from "../helpers/siteFactoryFixture.js";

const page = (
  viewport: string,
  over: { violation?: string; error?: string; undecided?: string } = {},
): AxePageAudit => ({
  engine: "4.14.1",
  result: {
    route: "/",
    viewport,
    status: over.error ? "NOT_RUN" : over.violation ? "FAIL" : "PASS",
    ...(over.error ? { error: over.error } : {}),
    violations: over.violation
      ? [
          {
            id: over.violation,
            impact: "serious",
            tags: ["wcag2aa"],
            help: "help",
            help_url: "https://example.test/rule",
            nodes: [{ target: "p", html: "<p>", failure_summary: "fix" }],
          },
        ]
      : [],
    passes: 20,
    incomplete: over.undecided ? [{ id: over.undecided, nodes: 1 }] : [],
    inapplicable: 40,
  },
  detail: {
    route: "/",
    viewport,
    rules: {},
    undecided: over.undecided ? [undecided(over.undecided, viewport)] : [],
  },
});
const undecided = (rule: string, viewport: string): AxeUndecidedNode => ({
  rule,
  route: "/",
  viewport,
  target: "h1",
  html: "<h1>",
  reason: "a background gradient",
  foreground: "rgb(28, 26, 23)",
  background: "linear-gradient(red, blue)",
});
const site = (over: Parameters<typeof page>[1] = {}): AxeSiteAudit => ({
  engine: "4.14.1",
  pages: [page("desktop"), page("mobile", over)],
});
const blocking = (): AccessibilityConfig => ({
  ...loadAccessibilityConfig(),
  enforcement: "blocking",
});

async function builtContext(): Promise<BuildContext> {
  const ctx = fixtureContext();
  const assembly = fixtureAssemblyManifest(ctx);
  await ctx.evidenceStore.writeAssembly(assembly);
  await persistFixtureBuildProof(ctx, assembly.sourceDigest);
  rmSync(cacheDir(ctx), { recursive: true, force: true });
  return ctx;
}
const cacheDir = (ctx: BuildContext) =>
  resolve("build", "assets", ctx.clientId, "_cache", "accessibility");
const reportOf = (ctx: BuildContext) =>
  JSON.parse(readFileSync(resolve(ctx.evidenceStore.rootDir, ACCESSIBILITY_REPORT_FILE), "utf8"));

test("the shipped enforcement is advisory", () => {
  assert.equal(loadAccessibilityConfig().enforcement, "advisory");
});

test("the audit is bound to the dist, reused for the same dist, and enforcement applies afresh", async () => {
  const ctx = await builtContext();
  try {
    let audits = 0;
    const audit = async () => {
      audits += 1;
      return site({ violation: "image-alt" });
    };
    await new AccessibilityAuditStage(audit).run(ctx);
    const first = reportOf(ctx);
    assert.equal(first.status, "FAIL");
    assert.equal(first.refuses_release, false, "advisory never fails a build");
    assert.equal(first.dist_digest, ctx.buildProof?.distDigest);
    assert.equal(first.reused, false);
    assert.equal(first.violations[0].rule, "image-alt");
    assert.equal(first.violations[0].viewport, "mobile");
    await assert.rejects(
      new AccessibilityAuditStage(audit, blocking).run(ctx),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "ACCESSIBILITY_AUDIT_FAILED" &&
        /\/@mobile image-alt on 1 node/.test(error.message),
    );
    assert.equal(audits, 1, "the kept audit is judged again, not taken again");
    assert.equal(reportOf(ctx).reused, true);
    const [kept] = readdirSync(cacheDir(ctx));
    assert.ok(kept?.startsWith(`${ctx.buildProof?.distDigest}.`));
    writeFileSync(join(cacheDir(ctx), kept), '{"dist_digest": "');
    await new AccessibilityAuditStage(audit).run(ctx);
    assert.equal(audits, 2, "a truncated file is a miss, not a failure");
    // The audit of other bytes: under their own digest, or wrongly under this one.
    const other = "e".repeat(64);
    const text = readFileSync(join(cacheDir(ctx), kept), "utf8");
    writeFileSync(
      join(cacheDir(ctx), kept),
      text.replace(String(ctx.buildProof?.distDigest), other),
    );
    await new AccessibilityAuditStage(audit).run(ctx);
    assert.equal(audits, 3, "an audit that names another dist is not reused");
    const mine = readFileSync(join(cacheDir(ctx), kept), "utf8");
    const conditions = reportOf(ctx).conditions_digest;
    writeFileSync(join(cacheDir(ctx), kept), mine.replace(conditions, other));
    await new AccessibilityAuditStage(audit).run(ctx);
    assert.equal(audits, 4, "nor one taken under other conditions");
    const build = await ctx.evidenceStore.readBuild();
    assert.ok(build);
    ctx.evidenceStore.readBuild = async () => ({
      ...build,
      value: { ...build.value, distDigest: other },
    });
    await new AccessibilityAuditStage(audit).run(ctx);
    assert.equal(audits, 5, "another dist is another audit");
    assert.equal(reportOf(ctx).dist_digest, other);
  } finally {
    cleanupContext(ctx);
  }
});

test("an audit that did not run is NOT_RUN with its reason, is not kept, and refuses only when blocking", async () => {
  const ctx = await builtContext();
  try {
    const failing = async (): Promise<AxeSiteAudit> => {
      throw new Error("browserType.launch: no browser");
    };
    await new AccessibilityAuditStage(failing).run(ctx);
    assert.equal(reportOf(ctx).status, "NOT_RUN");
    assert.match(reportOf(ctx).audit_error, /no browser/);
    await assert.rejects(
      new AccessibilityAuditStage(failing, blocking).run(ctx),
      /NOT_RUN under blocking enforcement.*no browser/,
    );
    // One page of two that did not run is not a pass either.
    await new AccessibilityAuditStage(async () => site({ error: "HTTP 500" })).run(ctx);
    assert.equal(reportOf(ctx).status, "NOT_RUN");
    assert.deepEqual(reportOf(ctx).not_run, [
      { route: "/", viewport: "mobile", detail: "HTTP 500" },
    ]);
    assert.ok(
      !existsSync(cacheDir(ctx)) || readdirSync(cacheDir(ctx)).length === 0,
      "an audit with a missing page is not kept",
    );
    await new AccessibilityAuditStage(async () => site()).run(ctx);
    assert.equal(reportOf(ctx).status, "PASS");
    assert.equal(reportOf(ctx).reused, false, "an incomplete audit was not kept");
  } finally {
    cleanupContext(ctx);
  }
});

test("undecided contrast is listed with place and colours, is not a pass, and alone refuses nothing", async () => {
  const ctx = await builtContext();
  try {
    const audit = async () => site({ undecided: "color-contrast" });
    await new AccessibilityAuditStage(audit, blocking).run(ctx);
    const report = reportOf(ctx);
    assert.equal(report.status, "UNDECIDED");
    assert.deepEqual(report.undecided, [undecided("color-contrast", "mobile")]);
    rmSync(cacheDir(ctx), { recursive: true, force: true });
    await assert.rejects(
      new AccessibilityAuditStage(async () => site({ undecided: "target-size" }), blocking).run(
        ctx,
      ),
      /UNDECIDED under blocking enforcement.*target-size undecided at h1/,
      "any other undecided rule is held to the enforcement",
    );
  } finally {
    cleanupContext(ctx);
  }
});

test("every mode that builds a site audits it after the discoverability gate, and cannot skip it", () => {
  const plan = (mode: "local-proof" | "publish-proof" | "end-to-end", skipStages: string[] = []) =>
    buildFactoryExecutionPlan({
      mode,
      specPath: "fixtures/ci-test-spec.yaml",
      realization: {
        mode: "semantic-compiler",
        requestPath: "semantic/sce-gdr-01/supplementalinsurancepros_com.compile-request.yaml",
      },
      skipStages,
    });
  for (const mode of ["local-proof", "publish-proof", "end-to-end"] as const) {
    const names = plan(mode).stages.map((stage) => stage.name);
    assert.equal(
      names.indexOf("accessibility-audit"),
      names.indexOf("discoverability-gate") + 1,
      mode,
    );
    assert.throws(() => plan(mode, ["accessibility-audit"]), /Cannot skip mandatory/);
  }
});

test("the release receipt records the audit; what its enforcement does not refuse never stops production", async () => {
  const ctx = await builtContext();
  try {
    ctx.mode = "local-proof";
    await new AccessibilityAuditStage(async () => site({ violation: "image-alt" })).run(ctx);
    await new ReleaseReceiptStage().run(ctx);
    const record = ctx.releaseReceipt?.qualification as QualificationRecord;
    assert.ok(record.accessibility && record.accessibility.status === "FAIL");
    assert.ok(record.reasons.some((reason) => /^accessibility: FAIL \(advisory\)/.test(reason)));
    validateQualificationRecord(record);
    const schema = compile(JSON.parse(readFileSync("schemas/release-receipt.schema.json", "utf8")));
    assert.equal(schema(JSON.parse(JSON.stringify(ctx.releaseReceipt))).error, null);
    assert.deepEqual(
      qualificationRefusals(record, true).filter((reason) => /accessibility/.test(reason)),
      [],
      "advisory: recorded, not refused",
    );
    const refusing = {
      ...record,
      accessibility: { ...record.accessibility, refuses_release: true },
    };
    assert.match(qualificationRefusals(refusing, false).join(), /accessibility audit FAIL/);
    assert.throws(
      () =>
        validateQualificationRecord({
          ...record,
          reasons: record.reasons.filter((reason) => !reason.startsWith("accessibility:")),
        }),
      /no reason for accessibility FAIL/,
    );
    // An audit of other bytes is not evidence for this release.
    const elsewhere = qualificationRecord({
      distDigest: "e".repeat(64),
      evidenceRoot: ctx.evidenceStore.rootDir,
    });
    assert.ok(
      qualificationRefusals(elsewhere, true).some((reason) =>
        /accessibility: audited/.test(reason),
      ),
    );
  } finally {
    cleanupContext(ctx);
  }
});

test("a page that never answers is NOT_RUN at the deadline, and blocking enforcement refuses it", async () => {
  const dist = mkdtempSync(join(tmpdir(), "axe-hang-"));
  const ctx = await builtContext();
  try {
    const page = (script: string) =>
      `<!doctype html><html lang="en"><head><title>t</title></head><body><main><h1>Hi</h1></main>${script}</body></html>`;
    writeFileSync(join(dist, "index.html"), page(""));
    mkdirSync(join(dist, "stuck"));
    // The page loads, then never gives the browser another turn.
    writeFileSync(
      join(dist, "stuck", "index.html"),
      page('<script>addEventListener("load", () => setTimeout(() => { for (;;); }, 0))</script>'),
    );
    const started = Date.now();
    const audit = await auditAxeSite({ distDir: dist, deadlineMs: 6_000 });
    assert.ok(Date.now() - started < 30_000, "the audit ends");
    assert.deepEqual(
      audit.pages.map(({ result }) => [result.route, result.viewport, result.status]),
      [
        ["/", "desktop", "PASS"],
        ["/stuck", "desktop", "NOT_RUN"],
        ["/", "mobile", "PASS"],
        ["/stuck", "mobile", "NOT_RUN"],
      ],
    );
    assert.match(audit.pages[1]?.result.error ?? "", /did not finish within 6 s/);
    await new AccessibilityAuditStage(async () => audit).run(ctx);
    assert.equal(reportOf(ctx).status, "NOT_RUN", "advisory: recorded, and the build goes on");
    await assert.rejects(
      new AccessibilityAuditStage(async () => audit, blocking).run(ctx),
      /NOT_RUN under blocking enforcement.*\/stuck@desktop not audited: .*within 6 s/,
    );
  } finally {
    rmSync(dist, { recursive: true, force: true });
    cleanupContext(ctx);
  }
});

test("a real browser: a violation, an undecided gradient and a missing page are told apart", async () => {
  const dist = mkdtempSync(join(tmpdir(), "axe-site-"));
  try {
    const html = (body: string) =>
      `<!doctype html><html lang="en"><head><title>t</title><meta name="viewport" content="width=device-width"></head><body style="background:#fff;color:#111"><main>${body}</main></body></html>`;
    writeFileSync(
      join(dist, "index.html"),
      html(
        '<div style="background-image:linear-gradient(#fff,#ddd)"><h1 style="color:#222">Over a gradient</h1></div>',
      ),
    );
    mkdirSync(join(dist, "low"));
    writeFileSync(join(dist, "low", "index.html"), html('<h1 style="color:#eee">Faint</h1>'));
    const audit = await auditAxeSite({ distDir: dist });
    assert.deepEqual(
      audit.pages.map(({ result }) => [result.route, result.viewport, result.status]),
      [
        ["/", "desktop", "PASS"],
        ["/low", "desktop", "FAIL"],
        ["/", "mobile", "PASS"],
        ["/low", "mobile", "FAIL"],
      ],
    );
    const [home, low] = audit.pages;
    assert.equal(home?.detail.rules["color-contrast"], "undecided");
    assert.equal(home?.detail.undecided[0]?.foreground, "rgb(34, 34, 34)");
    assert.match(home?.detail.undecided[0]?.background ?? "", /^linear-gradient/);
    assert.equal(low?.detail.rules["color-contrast"], "violation");
    assert.ok(home?.detail.rules["target-size"], "target-size runs with the WCAG 2.2 tags");
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
