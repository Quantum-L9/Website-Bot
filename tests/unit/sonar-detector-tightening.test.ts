// L9_META: layer=test, role=sonar_detector_tightening, status=active, version=1.0.0
//
// PR #442 replaced backtracking regexes (SonarCloud S8786) with linear forms. Where the
// replacement is a fail-closed detector it matches a strict superset of the old pattern; the CTO
// decided (2026-12-08, auditor finding S1, resolution a) to keep those tightenings. Each newly
// refused or newly accepted input is pinned here, so a later "simplification" cannot loosen it
// silently.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { normalizeDomain } from "../../scripts/lib/safehaven-golden-runtime-evidence.js";
import { fragmentClassesIn } from "../../scripts/validate-l9-boundaries.mjs";
import { prevalidateGenerated } from "../../src/build-sandbox/prevalidate.js";

const ROOT = process.cwd();

void test("markup detector: a doubled slash or a ! ? run before the tag name is markup", () => {
  // The old pattern allowed at most one of / ! ? between "<" and the name.
  for (const value of ["<//div>", "<!?a>", "<! / ?span class=x>"])
    assert.ok(fragmentClassesIn(value).includes("markup"), `${value} is markup`);
  // Unchanged: ordinary tags and comments are still markup; prose with "<" is not.
  assert.ok(fragmentClassesIn("<div>").includes("markup"));
  assert.ok(fragmentClassesIn("<!-- x -->").includes("markup"));
  assert.deepEqual(fragmentClassesIn("if x < 3 then y > 2"), []);
});

void test("script detector: any run of slashes and spaces before script is a script tag", () => {
  for (const value of ["<//script", "< / / script", "</ /script>"])
    assert.ok(fragmentClassesIn(value).includes("script"), `${value} is a script tag`);
  assert.ok(fragmentClassesIn("<script>").includes("script"));
  assert.ok(!fragmentClassesIn("a script of the talk").includes("script"));
});

void test('prevalidate: import(("x") is an import specifier and an unlisted one blocks', () => {
  const dir = mkdtempSync(join(tmpdir(), "sonar-tightening-"));
  try {
    mkdirSync(join(dir, "parts"));
    // The old pattern allowed one optional "(", so a doubled one hid the specifier.
    writeFileSync(join(dir, "parts", "a.astro"), '---\nconst m = import(("x");\n---\n');
    const report = prevalidateGenerated(dir);
    assert.equal(report.verdict, "BLOCK");
    assert.ok(
      report.findings.some((f) => f.rule === "import" && f.detail.includes("not allowlisted: x")),
      JSON.stringify(report.findings),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("normalizeDomain: a newline after the host no longer keeps the path", () => {
  // `/\/.*$/` could not cross a newline, so "a.com/x\ny" came back unchanged.
  assert.equal(normalizeDomain("https://www.a.com/x\ny"), "a.com");
  assert.equal(normalizeDomain("HTTPS://WWW.Example.com/path/"), "example.com");
  assert.equal(normalizeDomain("example.com"), "example.com");
});

void test("Safe Haven positive receipt: a case file naming another case_id is refused, and nothing is written", () => {
  const scratch = mkdtempSync(join(ROOT, ".l9", "sonar-tightening-"));
  try {
    const casePath = join(scratch, "case.json");
    const output = join(scratch, "receipt.json");
    const original = JSON.parse(
      readFileSync(join(ROOT, "tests/golden/safehaven/case.json"), "utf8"),
    );
    writeFileSync(casePath, JSON.stringify({ ...original, case_id: "another-case" }));
    const run = spawnSync(
      process.execPath,
      [
        "scripts/build-safehaven-positive-receipt.mjs",
        relative(ROOT, casePath),
        "tests/golden/safehaven/oracle.json",
        relative(ROOT, output),
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Unexpected Safe Haven case identity/);
    assert.doesNotMatch(run.stdout, /another-case/, "the file's case_id is never printed");
    assert.throws(() => readFileSync(output), "no receipt is written");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

void test("Safe Haven positive receipt: the pinned case builds and prints only the pinned identity", () => {
  const scratch = mkdtempSync(join(ROOT, ".l9", "sonar-tightening-"));
  try {
    const output = join(scratch, "receipt.json");
    const run = spawnSync(
      process.execPath,
      [
        "scripts/build-safehaven-positive-receipt.mjs",
        "tests/golden/safehaven/case.json",
        "tests/golden/safehaven/oracle.json",
        relative(ROOT, output),
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).case_id, "safehaven-redesign-golden-v1");
    assert.deepEqual(
      readFileSync(output),
      readFileSync(join(ROOT, "tests/golden/safehaven/fixtures/positive-receipt.json")),
      "the rebuilt receipt is byte-identical to the committed fixture",
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
