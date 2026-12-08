// L9_META: layer=test, role=c11_supersession_lock, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L0. Compiler-only website realization is the
// binding, discoverable law of Website-Bot (ADR-0024, operator 2026-12-08).
// These tests fail if the ADR, a supersession notice, the AGENTS.md lock or the
// census linkage is removed. They read files only; nothing is built or called.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = join(import.meta.dirname, "..", "..");
const ADR_0024 = "docs/adr/ADR-0024-compiler-only-website-realization.md";
const ADR_0023 = "docs/adr/ADR-0023-generated-presentation-in-trusted-shell.md";
const PLAN = "docs/campaigns/campaign-10/CREATIVE_REALIZATION_PLAN.md";
const CENSUS = "docs/campaigns/campaign-11-sce-gdr-02/census/legacy-realization-census.yaml";
const ADR_0024_FILE = "ADR-0024-compiler-only-website-realization.md";

const read = (path: string): string => readFileSync(join(ROOT, path), "utf-8");

/** The body of a markdown `## heading` section, up to the next `## ` heading. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  assert.ok(start >= 0, `no "## ${heading}" section`);
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n");
}

/** The first non-blank block of a section: where a supersession notice must sit. */
function leadingBlock(body: string): string {
  return body.trimStart().split(/\n\s*\n/)[0] ?? "";
}

interface CensusRecord {
  id: string;
  path: string;
  lines: string;
  sha256: string;
  class: string;
  authorizes: string;
  disposition: string;
  note: string;
  forward_link?: { status: string; owner: string };
}

interface Census {
  schema: string;
  authority: string;
  base_revision: string;
  method: { terms: string[]; roots: string[]; excluded: unknown[] };
  records: CensusRecord[];
}

const DISPOSITIONS = new Set(["superseded", "retained_obligation", "unaffected"]);

test("C11-L0-1: ADR-0024 exists, is accepted and names the operator ruling", () => {
  assert.ok(existsSync(join(ROOT, ADR_0024)), `${ADR_0024} is missing`);
  const adr = read(ADR_0024);
  assert.match(section(adr, "Status"), /\*\*Accepted\*\* \(2026-12-08, operator\)/);
  assert.match(section(adr, "Authority"), /D-02/);
  const supersedes = section(adr, "Supersedes");
  for (const item of ["ADR-0023", "PR 2", "OD-5", "D-02"]) {
    assert.ok(supersedes.includes(item), `ADR-0024 Supersedes does not name ${item}`);
  }
  const retained = section(adr, "Retained obligations");
  for (const obligation of [
    "Trusted shell",
    "Sandbox",
    "CSP",
    "Content authority",
    "Economics",
    "Acceptance",
  ]) {
    assert.ok(retained.includes(obligation), `ADR-0024 does not retain ${obligation}`);
  }
  const decision = section(adr, "Decision");
  assert.match(decision, /only realization path/);
  assert.match(decision, /No silent fallback/);
  assert.match(
    decision,
    /Rollback restores accepted,\s+digest-verified artifacts only and never regenerates/,
  );
  assert.match(
    decision,
    /Legacy assembly realizes no new commercial site, including\s+while the compiler path is default-off/,
  );
});

test("C11-L0-2: the ADR index lists ADR-0024 as accepted", () => {
  const index = read("docs/adr/README.md");
  const row = index.split("\n").find((line) => line.includes(`(${ADR_0024_FILE})`));
  assert.ok(row, "docs/adr/README.md has no row for ADR-0024");
  assert.match(row, /\| accepted \|/);
});

test("C11-L0-3: ADR-0023 carries the supersession notice at the top of its status", () => {
  const notice = leadingBlock(section(read(ADR_0023), "Status"));
  assert.match(notice, /^> \*\*Superseded in part \(2026-12-08, operator\)\*\*/);
  assert.ok(notice.includes(`(${ADR_0024_FILE})`), "ADR-0023 notice does not link ADR-0024");
});

test("C11-L0-4: ADR-0023's historical text is not reworded", () => {
  const adr = read(ADR_0023);
  // The accepted decision and the superseded provisions stay verbatim; the
  // supersession is recorded by notice and link only.
  assert.ok(adr.includes("**Accepted** (2026-12-04, operator), option (c)."));
  assert.ok(adr.includes("### 6. Where the model call lives"));
  assert.ok(adr.includes("A per-route **composition** call runs after content authority"));
});

test("C11-L0-5: CREATIVE_REALIZATION_PLAN carries the notice, body unchanged", () => {
  const plan = read(PLAN);
  const [title, ...rest] = plan.split("\n");
  assert.equal(title, "# Campaign 10: creative realization (F-010) plan");
  const notice = leadingBlock(rest.join("\n"));
  assert.match(notice, /^> \*\*Superseded in part \(2026-12-08, operator\)\*\*/);
  assert.ok(notice.includes(`(../../adr/${ADR_0024_FILE})`), "plan notice does not link ADR-0024");
  assert.ok(plan.includes("### PR 2: Presentation contract, generation, and the shell/body split"));
  assert.ok(plan.includes("| OD-5 | Where the per-route composition call runs."));
});

test("C11-L0-6: AGENTS.md carries the compiler-only lock and the forbidden line", () => {
  const agents = read("AGENTS.md");
  assert.ok(
    section(agents, "Locked Decisions").includes(
      "- Website realization: semantic compiler only (ADR-0024). AI authors schema-constrained semantics, never site Astro/HTML/CSS/JS.",
    ),
    "AGENTS.md Locked Decisions lacks the ADR-0024 lock",
  );
  const forbidden = section(agents, "Forbidden Changes");
  const line = forbidden.split("\n").find((l) => l.includes("(ADR-0024)"));
  assert.ok(line, "AGENTS.md Forbidden Changes lacks the ADR-0024 line");
  for (const phrase of [
    "generate site code directly",
    "hand-write a customer site",
    "second compiler or renderer framework",
    "fixed page presets",
    "fall back silently to legacy assembly",
  ]) {
    assert.ok(line.includes(phrase), `AGENTS.md forbidden line omits "${phrase}"`);
  }
});

test("C11-L0-7: the census is reproducible and every record has a disposition", () => {
  const census = parse(read(CENSUS)) as Census;
  assert.equal(census.schema, "website-bot.legacy-realization-census/v1");
  assert.equal(census.authority, ADR_0024);
  assert.match(census.base_revision, /^[0-9a-f]{40}$/);
  assert.ok(census.method.terms.length > 0, "census states no search terms");
  assert.ok(census.method.roots.length > 0, "census states no search roots");
  assert.ok(census.records.length > 0, "census has no records");
  const ids = new Set<string>();
  for (const record of census.records) {
    assert.ok(!ids.has(record.id), `duplicate census id ${record.id}`);
    ids.add(record.id);
    assert.ok(DISPOSITIONS.has(record.disposition), `${record.id} has no valid disposition`);
    assert.match(record.sha256, /^[0-9a-f]{64}$/, `${record.id} sha256`);
    assert.match(record.lines, /^\d+(-\d+)?(,\d+(-\d+)?)*$/, `${record.id} line range`);
    assert.ok(record.authorizes.trim(), `${record.id} does not say what it authorizes`);
    assert.ok(existsSync(join(ROOT, record.path)), `${record.id}: ${record.path} does not exist`);
  }
  // The records ADR-0024 supersedes are all classified superseded.
  const superseded = census.records.filter((r) => r.disposition === "superseded");
  for (const path of [ADR_0023, PLAN, "docs/campaigns/campaign-11-sce-gdr-02/DECISIONS.yaml"]) {
    assert.ok(
      superseded.some((r) => r.path === path),
      `census does not record ${path} as superseded`,
    );
  }
});

test("C11-L0-8: every superseded census record's file links ADR-0024", () => {
  const census = parse(read(CENSUS)) as Census;
  const adr = read(ADR_0024);
  const pending: string[] = [];
  for (const record of census.records.filter((r) => r.disposition === "superseded")) {
    if (record.forward_link?.status === "pending") {
      // A forward link another owner must add: ADR-0024 must carry the
      // backward link, and the exception is recorded, never silent.
      assert.ok(record.forward_link.owner.trim(), `${record.id} pending link has no owner`);
      assert.ok(
        adr.includes(record.path.split("/").pop() ?? record.path),
        `${record.id} lacks a backward link`,
      );
      pending.push(record.id);
      continue;
    }
    assert.ok(
      read(record.path).includes(ADR_0024_FILE),
      `${record.id}: ${record.path} is superseded but does not link ADR-0024`,
    );
  }
  // Only the CTO pack's D-02 may await its forward link; any other pending
  // record is a missing supersession notice.
  assert.deepEqual(pending, ["C11-L0-007"]);
});
