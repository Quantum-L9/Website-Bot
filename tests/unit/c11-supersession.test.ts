// L9_META: layer=test, role=c11_supersession_lock, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L0. Compiler-only website realization is the
// binding, discoverable law of Website-Bot (ADR-0024, operator 2026-12-08).
// These tests fail if the ADR, a supersession notice, the AGENTS.md lock or the
// census linkage is removed. They read files only; nothing is built or called.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = join(import.meta.dirname, "..", "..");
const ADR_0024 = "docs/adr/ADR-0024-compiler-only-website-realization.md";
const ADR_0023 = "docs/adr/ADR-0023-generated-presentation-in-trusted-shell.md";
const ADR_0007 = "docs/adr/ADR-0007-per-client-factory-topology.md";
const ADR_0015 = "docs/adr/ADR-0015-image-and-source-ingestion.md";
const PLAN = "docs/campaigns/campaign-10/CREATIVE_REALIZATION_PLAN.md";
const CENSUS = "docs/campaigns/campaign-11-sce-gdr-02/census/legacy-realization-census.yaml";
const ADR_0024_FILE = "ADR-0024-compiler-only-website-realization.md";

const read = (path: string): string => readFileSync(join(ROOT, path), "utf-8");
const RETIREMENT =
  "docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-RET-ASM-retire-site-assembler.md";

/** Files M5-RET-ASM deleted, from its retirement ledger (each recorded with its base blob). */
const deletedByRetirement = (): Set<string> => {
  const block = /<!-- m5-ret-asm:citation-ledger -->[\s\S]*?```json\n([\s\S]*?)\n```/.exec(
    read(RETIREMENT),
  );
  assert.ok(block, `${RETIREMENT} carries the retirement ledger`);
  const retired = JSON.parse(block[1] as string).retired_paths as Record<
    string,
    { disposition: string }
  >;
  return new Set(
    Object.entries(retired)
      .filter(([, row]) => row.disposition === "deleted")
      .map(([path]) => path),
  );
};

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
const RETIREMENT_PLAN = "docs/campaigns/campaign-11-sce-gdr-02/retirement/m5-retirement-plan.yaml";

interface RetirementEntry {
  id: string;
  path: string;
  census_ids?: string[];
  disposition: string;
}

/**
 * The census is the record at its base_revision and is not rewritten (L9-REVISION-001). A file it
 * names may since have been removed, but only by a governed retirement: an M5 plan entry that
 * retires exactly that path and cites exactly that census id. Any other absence fails.
 */
function retiredBy(record: CensusRecord): RetirementEntry | undefined {
  const plan = parse(read(RETIREMENT_PLAN)) as { entries: RetirementEntry[] };
  return plan.entries.find(
    (entry) =>
      entry.disposition === "retire" &&
      entry.path === record.path &&
      (entry.census_ids ?? []).includes(record.id),
  );
}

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
  // The census is a snapshot at its base revision; a file a later lane retired (M5-RET-ASM) is
  // accounted for by that lane's ledger instead of the working tree.
  const deleted = deletedByRetirement();
  for (const record of census.records) {
    assert.ok(!ids.has(record.id), `duplicate census id ${record.id}`);
    ids.add(record.id);
    assert.ok(DISPOSITIONS.has(record.disposition), `${record.id} has no valid disposition`);
    assert.match(record.sha256, /^[0-9a-f]{64}$/, `${record.id} sha256`);
    assert.match(record.lines, /^\d+(-\d+)?(,\d+(-\d+)?)*$/, `${record.id} line range`);
    assert.ok(record.authorizes.trim(), `${record.id} does not say what it authorizes`);
    if (!existsSync(join(ROOT, record.path)))
      assert.ok(
        retiredBy(record),
        `${record.id}: ${record.path} does not exist and no ${RETIREMENT_PLAN} entry retires it for ${record.id}`,
      );
  }
  // The records ADR-0024 supersedes are all classified superseded.
  const superseded = census.records.filter((r) => r.disposition === "superseded");
  for (const path of [
    ADR_0023,
    ADR_0007,
    PLAN,
    "docs/campaigns/campaign-11-sce-gdr-02/DECISIONS.yaml",
  ]) {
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
  // Every superseded record now carries its forward link; a pending link is a
  // missing supersession notice.
  assert.deepEqual(pending, []);
});

// I01–I10 closure (CTO directive 2026-12-08, Campaign 11 D-15). The invariants
// file is the authoritative local architecture. Each invariant needs a row with
// the operator's text unchanged, an owner and independent acceptance evidence.
// Enforcement and witness fields are L7's; while open they are reported, never
// invented.

const INVARIANTS = "docs/architecture/compiler-native-invariants.yaml";
const INVARIANT_IDS = Array.from({ length: 10 }, (_, i) => `I${String(i + 1).padStart(2, "0")}`);
const CLOSURE_FIELDS = ["enforcement", "positive_witness", "negative_witness"] as const;

interface InvariantRow {
  id: string;
  title: string;
  quote: string;
  owner: string;
  enforcement: Record<string, unknown>;
  positive_witness: Record<string, unknown>;
  negative_witness: Record<string, unknown>;
  independent_acceptance_evidence: string[];
}

interface InvariantsFile {
  schema: string;
  adr: string;
  source: { path: string; revision: string; sha256: string };
  quotes_sha256: string;
  invariants: InvariantRow[];
}

const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");

/** `## NN. Title` sections of the operator source, keyed by invariant id. */
function operatorSections(markdown: string): Map<string, { title: string; body: string }> {
  const sections = new Map<string, { title: string; body: string }>();
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const heading = /^## (\d\d)\. (.+)$/.exec(lines[i] ?? "");
    if (!heading) continue;
    const end = lines.findIndex((line, j) => j > i && line.startsWith("## "));
    const body = lines.slice(i + 1, end < 0 ? undefined : end).join("\n");
    sections.set(`I${heading[1]}`, {
      title: heading[2] ?? "",
      body: `${body.replace(/^\n+|\n+$/g, "")}\n`,
    });
  }
  return sections;
}

const loadInvariants = (): InvariantsFile => parse(read(INVARIANTS)) as InvariantsFile;

test("C11-L0-9: every invariant I01-I10 has exactly one complete row", (t) => {
  const file = loadInvariants();
  assert.equal(file.schema, "website-bot.compiler-native-invariants/v1");
  assert.equal(file.adr, ADR_0024);
  assert.deepEqual(
    file.invariants.map((row) => row.id),
    INVARIANT_IDS,
    "invariant rows must be exactly I01-I10, in order",
  );
  const open: string[] = [];
  for (const row of file.invariants) {
    assert.ok(row.quote.trim(), `${row.id} has no quoted text`);
    assert.ok(row.owner.trim(), `${row.id} has no owner`);
    assert.ok(
      row.independent_acceptance_evidence.length > 0,
      `${row.id} has no acceptance evidence`,
    );
    for (const field of CLOSURE_FIELDS) {
      const value = row[field];
      assert.ok(value && typeof value === "object", `${row.id} has no ${field} row`);
      if (value.status === "open") open.push(`${row.id}.${field}`);
    }
  }
  // Open enforcement and witness fields are L7's to land. They are reported so
  // the closure state is visible in every run; an open row is not closed.
  t.diagnostic(`open invariant fields (L7): ${open.length ? open.join(", ") : "none"}`);
});

test("C11-L0-10: quoted invariant text is unchanged from the operator source", (t) => {
  const file = loadInvariants();
  // The quotes cannot drift from the digest recorded when they were taken.
  assert.equal(
    sha256(file.invariants.map((row) => row.quote).join("")),
    file.quotes_sha256,
    "quoted invariant text no longer matches its recorded digest",
  );
  assert.match(file.source.sha256, /^[0-9a-f]{64}$/);
  const sourcePath = join(ROOT, file.source.path);
  if (!existsSync(sourcePath)) {
    // The source lives in the Campaign 11 pack (PR #422). Until it is on this
    // tree, only the recorded digest above binds the quotes.
    t.diagnostic(
      `operator source ${file.source.path} absent from this tree; source comparison NOT_RUN`,
    );
    return;
  }
  const source = readFileSync(sourcePath);
  assert.equal(
    sha256(source),
    file.source.sha256,
    "operator source changed since the quotes were taken",
  );
  const sections = operatorSections(source.toString("utf-8"));
  for (const row of file.invariants) {
    const section = sections.get(row.id);
    assert.ok(section, `operator source has no section for ${row.id}`);
    assert.equal(row.title, section.title, `${row.id} title differs from the operator source`);
    assert.equal(row.quote, section.body, `${row.id} quote differs from the operator source`);
  }
});

test("C11-L0-11: ADR-0024 and the AGENTS.md lock cite the invariants file", () => {
  assert.ok(read(ADR_0024).includes("(../architecture/compiler-native-invariants.yaml)"));
  assert.ok(
    section(read("AGENTS.md"), "Locked Decisions").includes(`\`${INVARIANTS}\``),
    "AGENTS.md Locked Decisions does not cite the invariants file",
  );
});

// Audit #423 at d407aaf (A1, A1b, A2): accepted ADRs that depend on legacy
// assembly carry dispositions, ADR-0007's conflicting decisions are superseded
// with an append-only notice, and legacy assembly is never called a rollback.
test("C11-L0-12: ADR-0007 and ADR-0015 are disposed; ADR-0007 carries the notice", () => {
  const census = parse(read(CENSUS)) as Census;
  for (const path of [ADR_0007, ADR_0015]) {
    assert.ok(
      census.records.some((r) => r.path === path),
      `census has no record for ${path}`,
    );
  }
  assert.ok(
    census.records.some((r) => r.path === ADR_0007 && r.disposition === "superseded"),
    "ADR-0007's conflicting decisions are not recorded as superseded",
  );
  const notice = leadingBlock(section(read(ADR_0007), "Status"));
  assert.match(notice, /^> \*\*Superseded in part \(2026-12-08, operator\)\*\*/);
  assert.ok(notice.includes(`(${ADR_0024_FILE})`), "ADR-0007 notice does not link ADR-0024");
  assert.ok(
    read(ADR_0007).includes("Website-Bot writes it initially; SEO-Bot edits it thereafter"),
  );
  const supersedes = section(read(ADR_0024), "Supersedes");
  assert.ok(supersedes.includes("ADR-0007"), "ADR-0024 Supersedes does not name ADR-0007");
});

test("C11-L0-13: legacy assembly is never described as a rollback path", () => {
  const census = read(CENSUS);
  assert.doesNotMatch(census, /rollback[- ]only/i, "census calls a legacy path rollback-only");
  const adr = section(read(ADR_0024), "Decision");
  assert.match(adr, /never regenerates/);
});
