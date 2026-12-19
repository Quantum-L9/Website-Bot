// L9_META: layer=test, role=c11_m1_shell_w6, status=active, version=1.0.0
//
// Campaign 11, M1 shell fixes (CTO directive after #430 at 9eccec0): templates/sce-gdr-02 owns the
// sitemap, Organization/WebSite structured data and trailing-slash canonicals; the narrow dock keeps
// the persistent action in the viewport; an overlay figure keeps its text contrast. QAP-v1 is
// re-realized through the pinned compiler.
//
// The real-browser W6 run (discoverability, rendered site, axe) is committed evidence under
// docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1, produced by
// `npm run c11:evidence`. CI has no build of the realized tree, so this test binds that evidence to
// the committed realized tree and compile result by digest: any change to either makes the evidence
// stale and fails here until W6 is rerun (I09, E15). A stored PASS is never accepted for other bytes.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { sha256, treeDigest } from "../../scripts/c11/evidence.js";

const ROOT = process.cwd();
const REALIZED = "realized/sce-gdr-02/quantumaipartners_com.v1";
const RESULT = "realized/sce-gdr-02/quantumaipartners_com.v1.compile-result.yaml";
const EVIDENCE =
  "docs/campaigns/campaign-11-sce-gdr-02/evidence/sce-gdr-02-quantumaipartners_com.v1";
const GATED = ["discoverability-report.json", "rendered-site-validation.json", "axe.json"];

// biome-ignore lint/suspicious/noExplicitAny: evidence documents are read field by field.
const evidence = (name: string): any =>
  JSON.parse(readFileSync(join(ROOT, EVIDENCE, name), "utf8"));

test("W6 evidence is bound to the committed QAP-v1 realized tree and compile result", () => {
  const tree = treeDigest(join(ROOT, REALIZED));
  const result = sha256(readFileSync(join(ROOT, RESULT)));
  for (const name of [...GATED, "lab-vitals.json", "run.json"]) {
    const doc = evidence(name);
    assert.equal(doc.inputs.source.path, REALIZED, name);
    assert.equal(
      doc.inputs.source.sha256,
      tree.sha256,
      `${name}: stale for the realized tree; rerun W6`,
    );
    assert.equal(doc.inputs.source.files, tree.files, name);
    assert.equal(
      doc.inputs.compile_result.sha256,
      result,
      `${name}: stale for the compile result; rerun W6`,
    );
  }
  // The harness records the revision with its other per-run values in volatile.json; evidence
  // written before that split carried it in run.json.
  const revision = evidence("run.json").revision ?? evidence("volatile.json").revision;
  assert.deepEqual(revision.dirty_inputs, [], "W6 ran on committed inputs");
});

test("W6 passes on the re-realized QAP-v1: discoverability, rendered site and axe", () => {
  for (const name of GATED) assert.equal(evidence(name).status, "PASS", name);
  const checks = evidence("discoverability-report.json").report.checks as {
    check_id: string;
    subject: string;
    status: string;
  }[];
  assert.deepEqual(
    checks.filter((check) => check.status === "FAIL").map((c) => `${c.check_id} ${c.subject}`),
    [],
  );
  const passed = (id: string) =>
    checks.filter((c) => c.check_id === id && c.status === "PASS").length;
  assert.equal(passed("sitemap.present"), 1, "M1-F1 sitemap");
  assert.equal(passed("sitemap.exact_indexable_set"), 1, "M1-F1 exact indexable set");
  assert.equal(passed("jsonld.required_types"), 5, "M1-F2 Organization and WebSite on every route");
  assert.equal(passed("page.canonical"), 5, "M1-F3 self-referencing canonicals");
  const rendered = evidence("rendered-site-validation.json").report;
  const failing = [
    ...rendered.site_checks
      .filter((c: { status: string }) => c.status !== "PASS")
      .map((c: { name: string }) => c.name),
    ...rendered.routes.flatMap(
      (r: { route: string; viewport: string; checks: { name: string; status: string }[] }) =>
        r.checks
          .filter((c) => c.status !== "PASS")
          .map((c) => `${r.route} ${r.viewport} ${c.name}`),
    ),
  ];
  assert.deepEqual(failing, [], "M1-F1 sitemap_index and M1-F4 critical_elements_in_viewport");
  const violations = evidence("axe.json").results.flatMap((r: { violations?: { id: string }[] }) =>
    (r.violations ?? []).map((v) => v.id),
  );
  assert.deepEqual(violations, [], "M1-F5 color-contrast");
});

test("the realized shell carries the sitemap, robots and structured-data outputs", () => {
  for (const page of ["robots.txt.ts", "sitemap-index.xml.ts", "sitemap-0.xml.ts"])
    assert.ok(existsSync(join(ROOT, REALIZED, "src/pages", page)), page);
  assert.ok(!existsSync(join(ROOT, REALIZED, "public/robots.txt")), "robots.txt is an endpoint");
  const layout = readFileSync(join(ROOT, REALIZED, "src/layouts/BaseLayout.astro"), "utf8");
  assert.match(layout, /application\/ld\+json/);
  assert.match(layout, /canonicalUrl\(currentPath\)/);
});
