// L9_META: layer=test, role=c11_evidence_harness, status=active, version=1.0.0
//
// Campaign 11 lane L5: the evidence harness on a tiny fixture. Every evidence
// file must carry the digests of its inputs, a FAIL must be written as
// evidence rather than tuned away, and a missing result must never read as
// PASS.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  AXE_WCAG_TAGS,
  clsFromShifts,
  combine,
  EVIDENCE_FILES,
  EVIDENCE_SCHEMA,
  resolveSpec,
  runEvidence,
  sha256,
  treeDigest,
} from "../../scripts/c11/evidence.js";
import { goodSiteFiles, goodSpec, page, writeSite } from "../helpers/discoverabilityFixtures.js";

void test("CLS is the largest session window (1 s gap, 5 s cap)", () => {
  assert.equal(clsFromShifts([]), 0);
  // One window: 0.1 + 0.2.
  assert.equal(
    clsFromShifts([
      { value: 0.1, time: 100 },
      { value: 0.2, time: 600 },
    ]),
    0.3,
  );
  // A gap over 1 s starts a new window; the larger window wins.
  assert.equal(
    clsFromShifts([
      { value: 0.1, time: 0 },
      { value: 0.05, time: 2000 },
      { value: 0.05, time: 2500 },
    ]),
    0.1,
  );
  // A window closes at 5 s even without a gap.
  const steady = Array.from({ length: 12 }, (_, index) => ({ value: 0.01, time: index * 900 }));
  assert.ok(clsFromShifts(steady) < 0.12);
});

void test("gate combination: FAIL wins, an empty set is NOT_RUN, never PASS", () => {
  assert.equal(combine([]), "NOT_RUN");
  assert.equal(combine(["PASS", "PASS"]), "PASS");
  assert.equal(combine(["PASS", "NOT_RUN"]), "NOT_RUN");
  assert.equal(combine(["NOT_RUN", "FAIL", "PASS"]), "FAIL");
});

void test("tree digest binds content and names, not listing order", () => {
  const dir = writeSite({ "a.html": "one", "b/c.html": "two" });
  const first = treeDigest(dir);
  assert.equal(first.files, 2);
  assert.equal(treeDigest(dir).sha256, first.sha256);
  writeFileSync(join(dir, "a.html"), "changed");
  const edited = treeDigest(dir);
  assert.notEqual(edited.sha256, first.sha256);
  renameSync(join(dir, "a.html"), join(dir, "z.html"));
  assert.notEqual(treeDigest(dir).sha256, edited.sha256);
});

void test("an expectation is required and must come from an input, not the site", () => {
  const dist = writeSite(goodSiteFiles());
  assert.throws(() => resolveSpec({ site: "x", outDir: dist, dist }), /expectation is required/);
});

void test("harness writes every evidence file with its input digests, and records a FAIL", async () => {
  // A passing fixture with one defect: /services/ points its canonical elsewhere.
  const files = goodSiteFiles();
  files["services/index.html"] = page("/services/", {
    canonical: "https://www.example-client.com/elsewhere/",
  });
  const dist = writeSite(files);
  const specDir = mkdtempSync(join(tmpdir(), "c11-spec-"));
  const specPath = join(specDir, "site-spec.json");
  writeFileSync(specPath, JSON.stringify(goodSpec()), "utf-8");
  const outDir = mkdtempSync(join(tmpdir(), "c11-out-"));

  const summary = await runEvidence({
    site: "fixture",
    outDir,
    dist,
    siteSpec: specPath,
    viewports: [{ name: "desktop", width: 1024, height: 768 }],
    settleMs: 50,
  });

  const distDigest = treeDigest(dist);
  const specDigest = sha256(readFileSync(specPath));
  for (const file of EVIDENCE_FILES) {
    const path = join(outDir, file);
    assert.ok(existsSync(path), `${file} written`);
    const evidence = JSON.parse(readFileSync(path, "utf-8"));
    assert.equal(evidence.schema, EVIDENCE_SCHEMA, file);
    assert.equal(evidence.site, "fixture", file);
    assert.equal(evidence.inputs.source.sha256, distDigest.sha256, `${file} binds the site`);
    assert.equal(evidence.inputs.expectation.sha256, specDigest, `${file} binds the spec`);
    assert.equal(evidence.built_site.sha256, distDigest.sha256, `${file} binds the served tree`);
  }

  // The defect is reported, not tuned away: discoverability FAILs and so does the run.
  const discoverability = JSON.parse(
    readFileSync(join(outDir, "discoverability-report.json"), "utf-8"),
  );
  assert.equal(discoverability.status, "FAIL");
  assert.ok(
    discoverability.report.checks.some(
      (row: { check_id: string; subject: string; status: string }) =>
        row.check_id === "page.canonical" && row.subject === "/services/" && row.status === "FAIL",
    ),
  );
  assert.match(discoverability.inputs.check_contract.sha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(summary.gates.discoverability, "FAIL");
  assert.equal(summary.status, "FAIL");

  const rendered = JSON.parse(readFileSync(join(outDir, "rendered-site-validation.json"), "utf-8"));
  assert.ok(
    ["PASS", "FAIL"].includes(rendered.status),
    `rendered-site ran: ${rendered.detail ?? ""}`,
  );
  assert.equal(rendered.report.routes.length, 4, "every served page rendered once");

  const axe = JSON.parse(readFileSync(join(outDir, "axe.json"), "utf-8"));
  assert.deepEqual(axe.tags, [...AXE_WCAG_TAGS]);
  assert.equal(axe.results.length, 4);
  assert.ok(axe.engine["axe-core"], "axe engine version recorded");
  assert.deepEqual(axe.blocked_requests, [], "the fixture asks for nothing beyond loopback");

  const vitals = JSON.parse(readFileSync(join(outDir, "lab-vitals.json"), "utf-8"));
  assert.equal(vitals.kind, "lab");
  assert.equal(vitals.results.length, 4);
  for (const entry of vitals.results) {
    assert.ok(entry.status === "RECORDED" || entry.lcp_ms === null, "unknown LCP stays null");
    if (entry.status === "RECORDED") assert.equal(typeof entry.cls, "number");
  }

  const run = JSON.parse(readFileSync(join(outDir, "run.json"), "utf-8"));
  assert.equal(run.status, "FAIL");
  assert.deepEqual(run.gates, summary.gates);
  assert.equal(run.build.performed, false);
  assert.ok(run.tools["@axe-core/playwright"], "@axe-core/playwright version recorded");
  assert.ok(run.tools.chromium, "chromium version recorded");
  assert.equal(run.screenshots.files.length, 4);
  for (const shot of run.screenshots.files) {
    const bytes = readFileSync(join(outDir, shot.file));
    assert.equal(sha256(bytes), shot.sha256, `${shot.file} digest`);
  }
});
