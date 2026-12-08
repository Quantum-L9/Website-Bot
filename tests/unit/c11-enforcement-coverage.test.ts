// L9_META: layer=test, role=c11_enforcement_coverage, status=active, version=1.0.0
//
// Campaign 11 L7 (D-15): enforcement is sufficient only when every architectural
// invariant I01-I10 maps to enforcement with positive and negative witnesses.
// This test fails when the coverage map in enforcement/obligations.yaml leaves
// an invariant, obligation or listed attack uncovered, names a witness that does
// not exist, or names a test file that make test-fast does not run.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = process.cwd();
const PACK = "docs/campaigns/campaign-11-sce-gdr-02";
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

interface Witness {
  file: string;
  title: string;
  attack?: string;
  status?: "RUN" | "NOT_RUN" | "OPEN_FINDING";
  contract?: string;
  finding?: string;
}
interface Obligation {
  id: string;
  statement: string;
  invariants: string[];
  validator: string;
  ci_job: string;
  positive: Witness[];
  negative: Witness[];
}
interface Finding {
  id: string;
  obligations: string[];
  owner: string;
  witness?: string;
  /** The finding's record file, with owner and routing. */
  record?: string;
}
interface CoverageMap {
  test_files: Record<string, string>;
  obligations: Obligation[];
  findings: Finding[];
  closure_matrix: { path: string };
}

const map = parse(read(`${PACK}/enforcement/obligations.yaml`)) as CoverageMap;
const byId = new Map(map.obligations.map((obligation) => [obligation.id, obligation]));

/** I01-I10 from the operator's invariant text, by section number. */
function invariantIds(): string[] {
  return [...read(`${PACK}/COMPILER_NATIVE_INVARIANTS.md`).matchAll(/^## (\d{2})\. /gm)].map(
    (match) => `I${match[1]}`,
  );
}

/**
 * Whether a witness title exists in its test file: either literally, or as a
 * table-driven title (`Ek negative (${attack}...)`) whose table holds a string
 * the title's attack starts with.
 */
function titleExists(text: string, title: string): boolean {
  if (text.includes(title)) return true;
  const match = /^(E\d+(?:\/E\d+)?) (positive|negative) \((.+)\)$/.exec(title);
  if (!match) return false;
  const [, obligation, kind, inner] = match;
  const literals = [...text.matchAll(/"([^"\n]{3,})"/g)].map(([, literal]) => literal);
  // Table-driven titles: `Ek kind (<fixed prefix>${row}...)`, the row taken from a table literal.
  const head = `${obligation} ${kind} (`;
  for (let at = text.indexOf(head); at !== -1; at = text.indexOf(head, at + 1)) {
    const open = text.indexOf("${", at + head.length);
    if (open === -1) break;
    const prefix = text.slice(at + head.length, open);
    if (prefix.includes("\n") || !inner.startsWith(prefix)) continue;
    const row = inner.slice(prefix.length);
    if (literals.some((literal) => row.startsWith(literal))) return true;
  }
  return false;
}

void test("coverage: the invariant source declares exactly I01-I10", () => {
  assert.deepEqual(
    invariantIds(),
    Array.from({ length: 10 }, (_, index) => `I${String(index + 1).padStart(2, "0")}`),
  );
});

void test("coverage: the map carries exactly the obligations the L7 spec lists", () => {
  const spec = read(`${PACK}/lanes/L7-regression-enforcement.md`);
  const listed = [
    ...new Set([...spec.matchAll(/^\| (E\d+) \|/gm)].map((match) => match[1])),
  ].sort();
  assert.deepEqual([...byId.keys()].sort(), listed);
  assert.equal(listed.length, 15);
});

void test("coverage: every invariant I01-I10 is covered by at least one obligation", () => {
  const known = new Set(invariantIds());
  const covered = new Set(map.obligations.flatMap((obligation) => obligation.invariants));
  for (const id of known) assert.ok(covered.has(id), `${id} has no enforcement obligation`);
  for (const id of covered) assert.ok(known.has(id), `unknown invariant ${id}`);
});

void test("coverage: the L7 spec's invariant mapping is honoured", () => {
  const spec = read(`${PACK}/lanes/L7-regression-enforcement.md`);
  for (const [, invariant, obligations] of spec.matchAll(/^\| (I\d{2}) [^|]+\| ([^|]+)\|/gm)) {
    for (const id of obligations.match(/E\d+/g) ?? [])
      assert.ok(
        byId.get(id)?.invariants.includes(invariant),
        `${id} must cover ${invariant} (L7 spec invariant coverage table)`,
      );
  }
});

void test("coverage: every obligation has positive and negative witnesses that exist in their test files", () => {
  for (const obligation of map.obligations) {
    assert.ok(obligation.positive.length > 0, `${obligation.id} has no positive witness`);
    assert.ok(obligation.negative.length > 0, `${obligation.id} has no negative witness`);
    assert.ok(
      obligation.validator && obligation.ci_job,
      `${obligation.id} names its validator and CI job`,
    );
    for (const witness of [...obligation.positive, ...obligation.negative]) {
      const file = map.test_files[witness.file];
      assert.ok(file, `${obligation.id}: unknown test file key ${witness.file}`);
      assert.ok(
        witness.title.startsWith(obligation.id) || witness.title.startsWith("E6/E15"),
        `${witness.title} belongs to ${obligation.id}`,
      );
      assert.ok(
        titleExists(read(file), witness.title),
        `${obligation.id}: no witness "${witness.title}" in ${file}`,
      );
    }
    for (const witness of obligation.negative)
      assert.ok(witness.attack, `${witness.title} names its attack`);
  }
});

void test("coverage: a NOT_RUN witness names its contract and an open finding executes as a todo witness", () => {
  const findings = new Map(map.findings.map((finding) => [finding.id, finding]));
  for (const obligation of map.obligations)
    for (const witness of [...obligation.positive, ...obligation.negative]) {
      if (witness.status === "NOT_RUN")
        assert.ok(witness.contract, `${witness.title} names its contract`);
      if (witness.status === "OPEN_FINDING") {
        assert.ok(
          witness.finding && findings.has(witness.finding),
          `${witness.title} names a recorded finding`,
        );
        assert.ok(
          read(map.test_files[witness.file]).includes(`todo: "${witness.finding}`),
          `${witness.title} runs as a todo witness carrying ${witness.finding}`,
        );
      }
    }
  for (const finding of map.findings) {
    assert.ok(finding.owner, `${finding.id} names its owner`);
    const carried = map.obligations.some((obligation) =>
      obligation.negative.some((witness) => witness.finding === finding.id),
    );
    assert.ok(carried || finding.witness, `${finding.id} is carried by a witness`);
    if (finding.record) {
      assert.ok(
        existsSync(join(ROOT, finding.record)),
        `${finding.id}: ${finding.record} is missing`,
      );
      const record = read(finding.record);
      assert.ok(
        record.startsWith(`# ${finding.id}:`),
        `${finding.record} is the record of ${finding.id}`,
      );
      for (const field of ["| Owner |", "| Routing |"])
        assert.ok(
          record.includes(field),
          `${finding.record} names its ${field.slice(2, -2).toLowerCase()}`,
        );
    }
  }
});

void test("coverage: every enforcement test file runs in make test-fast (Analyze (central Core))", () => {
  const recipe =
    read("Repo.mk")
      .split(/^repo-test-fast:/m)[1]
      ?.split(/^repo-test:/m)[0] ?? "";
  for (const file of Object.values(map.test_files))
    assert.ok(recipe.includes(file), `${file} is not in repo-test-fast`);
});

void test(
  "coverage: every invariant has a row in the closure matrix, and its L7 obligations match this map",
  existsSync(join(ROOT, map.closure_matrix.path))
    ? {}
    : {
        skip: `NOT_RUN: ${map.closure_matrix.path} is created by L0 (PR 423); L7 fills its enforcement rows once it lands`,
      },
  () => {
    const matrix = parse(read(map.closure_matrix.path)) as {
      invariants: Array<{
        id: string;
        l7_initial_obligations?: string;
        enforcement?: { status?: string; obligations?: string[] };
      }>;
    };
    const rows = new Map(matrix.invariants.map((row) => [row.id, row]));
    for (const id of invariantIds()) {
      const row = rows.get(id);
      assert.ok(row, `${id} has no closure matrix row`);
      if (row.enforcement?.status === "filled") {
        const mapped = map.obligations.filter((o) => o.invariants.includes(id)).map((o) => o.id);
        assert.deepEqual(
          row.enforcement.obligations,
          mapped,
          `${id}: the filled enforcement row must match this map`,
        );
      }
      for (const obligation of row.l7_initial_obligations?.match(/E\d+/g) ?? [])
        assert.ok(
          byId.get(obligation)?.invariants.includes(id),
          `${obligation} must cover ${id} (closure matrix)`,
        );
    }
  },
);
