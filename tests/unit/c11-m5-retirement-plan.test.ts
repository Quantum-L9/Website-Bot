// L9_META: layer=test, role=c11_m5_retirement_plan_contract, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) sub-campaign M5, lane M5-PLAN.
// Spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/M5-PLAN-retirement.md.
//
// The retirement plan is a claim that every superseded legacy entry point has a governed exit
// (I10, E13, D-10). This test makes the claim fail when it stops being true:
// - every census record of class code, pipeline_definition or test has a plan entry, and every
//   census id an entry cites names a census record at the entry's path;
// - every SiteAssemblerStage responsibility of the L6 inventory (R-01..R-26) is carried with its
//   L6 classification unchanged;
// - an entry that retires anything carries parity, acceptance and rollback requirements, each naming
//   a test file and title or an auditor check; acceptance is always the auditor's AUDIT PASS comment
//   on the retirement PR (audit_verdict.py), never a file; EXISTS requirements resolve, NOT_BUILT
//   requirements name a declared lane;
// - no rollback requirement invokes the legacy assembler (E10, D-13);
// - every blocker an entry names is declared.
// The checker is a pure function so the negative cases run against altered copies of the plan.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = process.cwd();
const CAMPAIGN = "docs/campaigns/campaign-11-sce-gdr-02";
const PLAN = `${CAMPAIGN}/retirement/m5-retirement-plan.yaml`;
const CENSUS = `${CAMPAIGN}/census/legacy-realization-census.yaml`;
const RESPONSIBILITIES = `${CAMPAIGN}/integration/legacy-responsibilities.yaml`;
const COVERED_CLASSES = ["code", "pipeline_definition", "test"];
const DISPOSITIONS = new Set(["retain", "migrate", "replace", "retire"]);
const RESPONSIBILITY_KEYS = new Set(["id", "l6_ref", "responsibility", "disposition", "owner"]);
const EVIDENCE_KINDS = ["parity", "acceptance", "rollback"] as const;

type Requirement = {
  kind?: string;
  file?: string;
  title?: string;
  check?: string;
  verdict?: string;
  verdict_ref?: string;
  compares?: string;
  restores?: string;
  invokes_legacy_assembler?: boolean;
  status?: string;
  built_by?: string;
};
type Responsibility = {
  id?: string;
  l6_ref?: string;
  responsibility?: string;
  disposition?: string;
  owner?: string | null;
};
type Entry = {
  id: string;
  path: string;
  census_ids?: string[];
  source?: string;
  class?: string;
  disposition?: string;
  responsibilities?: Responsibility[];
  evidence?: Partial<Record<(typeof EVIDENCE_KINDS)[number], Requirement[]>>;
  blockers?: string[];
};
type Plan = {
  census: string;
  lanes: Record<string, string>;
  blockers: Record<string, unknown>;
  entries: Entry[];
};
type CensusRecord = { id: string; path: string; class: string };
type L6Row = { id: string; classification: string };

function load<T>(path: string): T {
  return parse(readFileSync(join(ROOT, path), "utf8")) as T;
}

const census = load<{ records: CensusRecord[] }>(CENSUS).records;
const l6Rows = load<{ responsibilities: L6Row[] }>(RESPONSIBILITIES).responsibilities;

function retires(entry: Entry): boolean {
  return (
    entry.disposition === "retire" ||
    (entry.responsibilities ?? []).some((row) => row.disposition === "retire")
  );
}

function requirementFindings(entry: Entry, kind: string, req: Requirement, plan: Plan): string[] {
  const at = `${entry.id} ${kind}`;
  const findings: string[] = [];
  if (req.kind === "test") {
    if (!req.file || !req.title) findings.push(`${at}: a test requirement names no file or title`);
  } else if (req.kind === "auditor_check") {
    if (!req.check || !/^AUDIT PASS comment on the retirement PR/.test(req.verdict ?? ""))
      findings.push(`${at}: an auditor check names no check or no AUDIT PASS verdict`);
  } else
    findings.push(`${at}: requirement kind ${String(req.kind)} is neither test nor auditor_check`);
  if (kind === "acceptance" && req.kind !== "auditor_check")
    findings.push(`${at}: acceptance is an auditor check, not a ${String(req.kind)}`);
  if (kind === "parity" && req.kind === "test" && !req.compares)
    findings.push(`${at}: a parity witness does not say what it compares`);
  if (kind === "rollback") {
    if (req.invokes_legacy_assembler !== false)
      findings.push(`${at}: a rollback requirement must not invoke the legacy assembler (E10)`);
    if (!req.restores) findings.push(`${at}: a rollback requirement does not say what it restores`);
  }
  if (req.status === "EXISTS" && req.kind === "auditor_check") {
    if (!/^https:\/\/github\.com\/.+#issuecomment-\d+$/.test(req.verdict_ref ?? ""))
      findings.push(`${at}: an EXISTS auditor check names no AUDIT PASS comment (verdict_ref)`);
  } else if (req.status === "EXISTS") {
    const file = req.file;
    if (!file || !existsSync(join(ROOT, file)))
      findings.push(`${at}: EXISTS names a missing file ${String(file)}`);
    else if (
      req.kind === "test" &&
      !readFileSync(join(ROOT, file), "utf8").includes(req.title ?? "")
    )
      findings.push(`${at}: EXISTS names a title absent from ${file}: ${String(req.title)}`);
  } else if (req.status === "NOT_BUILT") {
    if (!req.built_by || !(req.built_by in plan.lanes))
      findings.push(`${at}: NOT_BUILT names no declared lane (built_by ${String(req.built_by)})`);
  } else findings.push(`${at}: status ${String(req.status)} is neither EXISTS nor NOT_BUILT`);
  return findings;
}

/** Every reason the plan does not cover the census or does not govern a retirement. */
function planFindings(plan: Plan): string[] {
  const findings: string[] = [];
  const byId = new Map(census.map((record) => [record.id, record]));
  const cited = new Set(plan.entries.flatMap((entry) => entry.census_ids ?? []));

  for (const record of census.filter((row) => COVERED_CLASSES.includes(row.class)))
    if (!cited.has(record.id))
      findings.push(`census ${record.id} (${record.class}, ${record.path}) has no plan entry`);

  const ids = new Set<string>();
  for (const entry of plan.entries) {
    if (ids.has(entry.id)) findings.push(`${entry.id}: duplicate entry id`);
    ids.add(entry.id);
    for (const censusId of entry.census_ids ?? []) {
      const record = byId.get(censusId);
      if (!record) findings.push(`${entry.id}: cites unknown census record ${censusId}`);
      else if (record.path !== entry.path)
        findings.push(`${entry.id}: census ${censusId} is ${record.path}, not ${entry.path}`);
    }
    if ((entry.census_ids ?? []).length === 0 && !entry.source)
      findings.push(`${entry.id}: neither a census record nor a source`);
    if (!DISPOSITIONS.has(entry.disposition ?? ""))
      findings.push(
        `${entry.id}: disposition ${String(entry.disposition)} is not retain/migrate/replace/retire`,
      );
    const rows = entry.responsibilities ?? [];
    if (rows.length === 0) findings.push(`${entry.id}: no responsibilities`);
    for (const row of rows) {
      const extra = Object.keys(row).filter((key) => !RESPONSIBILITY_KEYS.has(key));
      if (extra.length > 0)
        findings.push(`${entry.id}/${row.id}: unexpected keys ${extra.join(", ")}`);
      if (!row.id || !row.responsibility)
        findings.push(`${entry.id}: a responsibility has no id or text`);
      if (!DISPOSITIONS.has(row.disposition ?? ""))
        findings.push(`${entry.id}/${row.id}: disposition ${String(row.disposition)} is not D-10`);
      if (row.disposition !== "retire" && !row.owner)
        findings.push(
          `${entry.id}/${row.id}: a ${row.disposition} responsibility names no compiler-path owner`,
        );
      if (row.l6_ref) {
        const l6 = l6Rows.find((candidate) => candidate.id === row.l6_ref);
        if (!l6) findings.push(`${entry.id}/${row.id}: unknown L6 row ${row.l6_ref}`);
        else if (l6.classification !== row.disposition)
          findings.push(
            `${entry.id}/${row.id}: ${row.l6_ref} is ${l6.classification} in the L6 inventory, not ${row.disposition}`,
          );
      }
    }
    for (const blocker of entry.blockers ?? [])
      if (!(blocker in plan.blockers)) findings.push(`${entry.id}: undeclared blocker ${blocker}`);

    if (retires(entry))
      for (const kind of EVIDENCE_KINDS)
        if ((entry.evidence?.[kind] ?? []).length === 0)
          findings.push(`${entry.id}: retires without a ${kind} requirement`);
    for (const kind of EVIDENCE_KINDS)
      for (const req of entry.evidence?.[kind] ?? [])
        findings.push(...requirementFindings(entry, kind, req, plan));
  }

  const carried = new Set(
    plan.entries.flatMap((entry) => (entry.responsibilities ?? []).map((row) => row.l6_ref)),
  );
  for (const row of l6Rows)
    if (!carried.has(row.id)) findings.push(`L6 ${row.id} is carried by no plan entry`);
  return findings;
}

const plan = load<Plan>(PLAN);

function altered(edit: (copy: Plan) => void): Plan {
  const copy = structuredClone(plan);
  edit(copy);
  return copy;
}

function entry(copy: Plan, id: string): Entry {
  const found = copy.entries.find((candidate) => candidate.id === id);
  assert.ok(found, `plan entry ${id}`);
  return found;
}

void test("M5 plan: the committed retirement plan has no finding", () => {
  assert.equal(plan.census, CENSUS);
  assert.deepEqual(planFindings(plan), []);
});

void test("M5 plan: every census code, pipeline_definition and test record is planned", () => {
  const covered = census.filter((row) => COVERED_CLASSES.includes(row.class));
  assert.ok(covered.length >= 17, "the census scan sees the real record set");
  const cited = new Set(plan.entries.flatMap((row) => row.census_ids ?? []));
  assert.deepEqual(
    covered.filter((row) => !cited.has(row.id)).map((row) => row.id),
    [],
  );
});

void test("M5 plan: the brief's named entry points are planned, and the protected Dockerfile is inventory only", () => {
  const paths = new Set(plan.entries.map((row) => row.path));
  for (const path of [
    "src/stages/SiteAssemblerStage.ts",
    "astro_template/src/components/SectionRegistry.ts",
    "src/stages/SiteBuildStage.ts",
    "src/build-sandbox/presentation.ts",
    "src/pipeline/FactoryExecutionPlan.ts",
    "config/stage-version-manifest.json",
    "scripts/run-disposable-site-factory-e2e.ts",
    "scripts/validate-site-factory.ts",
    "DEPLOYMENT.md",
  ])
    assert.ok(paths.has(path), path);
  const docker = plan.entries.find((row) => row.path === "build-sandbox/image/Dockerfile");
  assert.ok(docker);
  assert.equal(docker.disposition, "retain");
  assert.equal(retires(docker), false);
});

void test("M5 plan negative: a census code record with no plan entry is a finding", () => {
  const copy = altered((p) => {
    p.entries = p.entries.filter((row) => row.id !== "M5-SA");
  });
  assert.ok(planFindings(copy).some((f) => /census C11-L0-013 .* has no plan entry/.test(f)));
});

void test("M5 plan negative: a census pipeline_definition or test record with no plan entry is a finding", () => {
  const copy = altered((p) => {
    p.entries = p.entries.filter((row) => !["M5-SVM", "M5-QAP"].includes(row.id));
  });
  const findings = planFindings(copy);
  assert.ok(findings.some((f) => /census C11-L0-012 \(pipeline_definition/.test(f)));
  assert.ok(findings.some((f) => /census C11-L0-029 \(test/.test(f)));
});

void test("M5 plan negative: a census id cited at the wrong path is a finding", () => {
  const copy = altered((p) => {
    entry(p, "M5-SR").census_ids = ["C11-L0-013"];
  });
  assert.ok(planFindings(copy).some((f) => /M5-SR: census C11-L0-013 is src\/stages/.test(f)));
});

for (const kind of EVIDENCE_KINDS)
  void test(`M5 plan negative: a retire entry without a ${kind} requirement is a finding`, () => {
    const copy = altered((p) => {
      delete entry(p, "M5-SA").evidence?.[kind];
    });
    assert.ok(planFindings(copy).includes(`M5-SA: retires without a ${kind} requirement`));
  });

void test("M5 plan negative: an entry that retires only one responsibility still needs all three requirements", () => {
  const copy = altered((p) => {
    const bsb = entry(p, "M5-BSB");
    assert.equal(bsb.disposition, "retain");
    bsb.evidence = undefined;
  });
  const findings = planFindings(copy);
  for (const kind of EVIDENCE_KINDS)
    assert.ok(findings.includes(`M5-BSB: retires without a ${kind} requirement`), kind);
});

void test("M5 plan negative: a requirement in prose alone, with no test title or AUDIT PASS verdict, is a finding", () => {
  const copy = altered((p) => {
    const sa = entry(p, "M5-SA");
    sa.evidence = {
      ...sa.evidence,
      parity: [
        {
          kind: "test",
          file: "tests/unit/x.test.ts",
          status: "NOT_BUILT",
          built_by: "M5-WIT",
          compares: "x",
        },
      ],
      acceptance: [
        { kind: "auditor_check", check: "looks fine", status: "NOT_BUILT", built_by: "AUDIT" },
      ],
    };
  });
  const findings = planFindings(copy);
  assert.ok(findings.includes("M5-SA parity: a test requirement names no file or title"));
  assert.ok(
    findings.includes("M5-SA acceptance: an auditor check names no check or no AUDIT PASS verdict"),
  );
});

void test("M5 plan negative: an EXISTS witness whose title is not in its file, or a NOT_BUILT one with no lane, is a finding", () => {
  const copy = altered((p) => {
    const fep = entry(p, "M5-FEP");
    const parity = fep.evidence?.parity ?? [];
    parity[0] = { ...parity[0], title: "a test nobody wrote" };
    parity[1] = { ...parity[1], built_by: "SOMEONE" };
  });
  const findings = planFindings(copy);
  assert.ok(findings.some((f) => /M5-FEP parity: EXISTS names a title absent/.test(f)));
  assert.ok(findings.some((f) => /M5-FEP parity: NOT_BUILT names no declared lane/.test(f)));
});

void test("M5 plan negative: a rollback that invokes the legacy assembler is a finding (E10)", () => {
  const copy = altered((p) => {
    const rollback = entry(p, "M5-SA").evidence?.rollback ?? [];
    rollback[0] = { ...rollback[0], invokes_legacy_assembler: true };
  });
  assert.ok(
    planFindings(copy).includes(
      "M5-SA rollback: a rollback requirement must not invoke the legacy assembler (E10)",
    ),
  );
});

void test("M5 plan negative: a responsibility reclassified away from the L6 inventory, or dropped, is a finding", () => {
  const changed = altered((p) => {
    const row = (entry(p, "M5-SA").responsibilities ?? []).find((r) => r.l6_ref === "R-03");
    assert.ok(row);
    row.disposition = "retire";
  });
  assert.ok(
    planFindings(changed).some((f) => /R-03 is retain in the L6 inventory, not retire/.test(f)),
  );
  const dropped = altered((p) => {
    const sa = entry(p, "M5-SA");
    sa.responsibilities = (sa.responsibilities ?? []).filter((r) => r.l6_ref !== "R-22");
  });
  assert.ok(planFindings(dropped).includes("L6 R-22 is carried by no plan entry"));
});

void test("M5 plan negative: a surviving responsibility with no compiler-path owner, or an undeclared blocker, is a finding", () => {
  const copy = altered((p) => {
    const fep = entry(p, "M5-FEP");
    (fep.responsibilities ?? [])[0].owner = null;
    fep.blockers = [...(fep.blockers ?? []), "B-NOWHERE"];
  });
  const findings = planFindings(copy);
  assert.ok(
    findings.some((f) =>
      /M5-FEP\/M5-FEP-1: a retain responsibility names no compiler-path owner/.test(f),
    ),
  );
  assert.ok(findings.includes("M5-FEP: undeclared blocker B-NOWHERE"));
});

void test("M5 plan negative: acceptance as a test or a file, or a claimed verdict without its comment, is a finding", () => {
  const copy = altered((p) => {
    const sa = entry(p, "M5-SA");
    const acceptance = sa.evidence?.acceptance ?? [];
    acceptance[0] = { ...acceptance[0], status: "EXISTS" };
    acceptance.push({
      kind: "test",
      file: "tests/unit/c11-m5-retirement-plan.test.ts",
      title: "M5 plan",
      compares: "x",
      status: "EXISTS",
    });
  });
  const findings = planFindings(copy);
  assert.ok(
    findings.includes(
      "M5-SA acceptance: an EXISTS auditor check names no AUDIT PASS comment (verdict_ref)",
    ),
  );
  assert.ok(findings.includes("M5-SA acceptance: acceptance is an auditor check, not a test"));
});

// AUDIT-B1 BEGIN: audit-contributed correctness criterion (L9-AUDIT-001), contributed by the M5
// auditor at Quantum-L9/website-bot#448@ab5bf12. The producer resolves it by changing the plan
// until it passes; it is never weakened, skipped or deleted.
//
// Finding B1: D-23 retires scripts/validate-site-factory.ts only after every assertion it makes on
// a pull request is made in make test-fast, and the F02 obligation map (#446) gives each of those
// assertions a replacement row, F02-V1 to F02-V7. The plan's M5-F02-VALIDATE entry is "the exact
// evidence each retirement requires" (lanes/M5-PLAN-retirement.md), but its parity cites only
// F02-V0, V1, V3, V5 and V7. It drops F02-V2 (design before assembly), F02-V4 (assembly source
// digest) and F02-V6 (browser render of every route) without saying why, so a retirement PR could
// satisfy the plan without evidence that those three assertions moved. Titles below are verbatim
// from tests/unit/c11-f02-assertion-move.test.ts at #446@f1e8985, the head the plan says it checked.
const AUDIT_B1_F02_REPLACEMENTS = [
  "F02-V1: the plan loads a valid DomainSpec and realizes every route it declares",
  "F02-V2: design intelligence runs before assembly and its tokens reach the assembled source",
  "F02-V3: the assembled source passes the generated-site structural validation",
  "F02-V4: assembly evidence carries a source digest that matches its files and the build",
  "F02-V5: the build installs, passes astro check and astro build, and builds every route",
  "F02-V6: a real browser renders every route of the built site and the validation passes",
  "F02-V7: the realized site carries no fabricated sentence, and its content is judged, not NOT_JUDGED",
];

void test("AUDIT-B1 (#448@ab5bf12): the validate-site-factory retirement requires every F02 replacement row as parity evidence", () => {
  const plan = parse(readFileSync(join(ROOT, PLAN), "utf-8")) as {
    entries?: { path?: string; evidence?: { parity?: { file?: string; title?: string }[] } }[];
  };
  const entries = (plan.entries ?? []).filter(
    (candidate) => candidate.path === "scripts/validate-site-factory.ts",
  );
  assert.equal(entries.length, 1, "the plan has one entry for scripts/validate-site-factory.ts");
  const cited = new Set(
    (entries[0]?.evidence?.parity ?? [])
      .filter((req) => req.file === "tests/unit/c11-f02-assertion-move.test.ts")
      .map((req) => req.title),
  );
  const missing = AUDIT_B1_F02_REPLACEMENTS.filter((title) => !cited.has(title));
  assert.deepEqual(
    missing,
    [],
    `the validate-site-factory retirement's parity evidence omits F02 replacement rows:\n${missing.join("\n")}`,
  );
});
