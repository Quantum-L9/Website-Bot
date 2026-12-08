// L9_META: layer=test, role=c11_enforcement_realization, status=active, version=1.0.0
//
// Campaign 11 L7, obligations E1, E3, E6, E7, E15 (invariants I01, I03, I04, I09).
// Positive witnesses run the guards over the committed compiler output; each
// negative witness mutates a disposable copy with exactly one attack and must
// be refused. Witnesses that need L6 6c's stage are reported NOT_RUN with their
// contract until that stage exists.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import test from "node:test";
import {
  qualifiedProducer,
  realizedIntegrityFindings,
} from "../../scripts/validate-l9-boundaries.mjs";
import {
  buildReadinessLadder,
  readinessState,
  validateReadinessLadder,
} from "../../src/pipeline/evidence/ReadinessLadder.js";
import {
  needsCompilerStage,
  pointAtCompilerStage,
  QAP,
  QAP_REQUEST,
  QAP_RESULT,
  ROOT,
  withCopy,
} from "../fixtures/c11-enforcement/repo.js";

const PRODUCER = { compiler: "l9-semantic-compiler", version: "0.19.0" };
const sha256 = (data: string | Buffer) =>
  `sha256:${createHash("sha256").update(data).digest("hex")}`;
const integrity = (root: string) => realizedIntegrityFindings(root, qualifiedProducer(root));
type Node = Record<string, unknown>;
/** The object at a dotted path inside a parsed YAML document. */
const at = (doc: Node, path: string): Node =>
  path.split(".").reduce<Node>((node, key) => node[key] as Node, doc);
const refused = (findings: string[], pattern: RegExp) =>
  assert.ok(
    findings.some((finding) => pattern.test(finding)),
    `expected a refusal matching ${pattern}, got:\n${findings.join("\n") || "(none)"}`,
  );

/* ---------------- E1: no successful compiler-path build without valid evidence ---------------- */

void test("E1 positive: the committed realizations carry valid, bound compiler evidence", () => {
  assert.deepEqual(qualifiedProducer(ROOT), PRODUCER, "the campaign pins the qualified compiler");
  assert.deepEqual(integrity(ROOT), []);
});

void test("E1 negative (missing): a realized tree without a compile-result is refused", () => {
  withCopy(
    (copy) => rmSync(copy.path(QAP_RESULT)),
    (copy) => refused(integrity(copy.root), /realized source without realization evidence/),
  );
});

void test("E1 negative (forged digest): a receipt digest that does not match the bytes is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const snapshot = at(doc, "provenance.incremental.snapshot.output_content_digests");
        snapshot["src/pages/index.astro"] = `sha256:${"0".repeat(64)}`;
      }),
    (copy) => refused(integrity(copy.root), /src\/pages\/index\.astro: edited after compilation/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.output").digest = `sha256:${"1".repeat(64)}`;
      }),
    (copy) => refused(integrity(copy.root), /receipt output digest does not match/),
  );
});

void test("E1 negative (forged compiler): a producer that is not the qualified pin is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.producer_identity").version = "0.18.9";
      }),
    (copy) =>
      refused(integrity(copy.root), /producer version is 0\.18\.9, not the qualified 0\.19\.0/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "receipt.producer_identity").compiler = "website-bot-local-compiler";
      }),
    (copy) => refused(integrity(copy.root), /producer compiler is website-bot-local-compiler/),
  );
});

void test("E1 negative (stale inputs): evidence realized from an earlier input set is refused", () => {
  withCopy(
    (copy) =>
      copy.write("templates/sce-gdr-01/src/pages/page.astro.template", "---\n---\n<main />\n"),
    (copy) =>
      refused(integrity(copy.root), /template for .* changed since realization \(stale evidence\)/),
  );
});

void test("E1 negative (stale tree): evidence from an earlier tree is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const observations = at(doc, "provenance.target_observation").observations as Node[];
        observations[0].observed_content_digest = `sha256:${"2".repeat(64)}`;
      }),
    (copy) =>
      refused(
        integrity(copy.root),
        /receipt observation disagrees with the recorded output digest/,
      ),
  );
});

void test(
  "E1 negative (compiler sha): evidence whose compiler sha or executable digest is not the pin is refused by the realization stage",
  needsCompilerStage(
    "seam-design.md section 7: compiler {repository, full sha, version, distribution digest}; D-20 Q-2",
  ),
  () => pointAtCompilerStage("E1"),
);

/* ---------------- E3: realized source is never edited after compilation ---------------- */

void test("E3 positive: every realized byte is the compiler's", () => {
  const findings = integrity(ROOT).filter((f) =>
    /edited after compilation|unrecorded file|missing from the tree/.test(f),
  );
  assert.deepEqual(findings, []);
});

void test("E3 negative (hand edit): a post-compilation edit to realized source is refused", () => {
  withCopy(
    (copy) =>
      copy.write(
        `${QAP}/src/pages/index.astro`,
        `${copy.read(`${QAP}/src/pages/index.astro`)}\n<!-- hotfix -->\n`,
      ),
    (copy) => refused(integrity(copy.root), /src\/pages\/index\.astro: edited after compilation/),
  );
});

void test("E3 negative (stage or unrecorded transformation): a file added or removed after compilation is refused", () => {
  withCopy(
    (copy) => copy.write(`${QAP}/public/l9-shell/analytics.js`, "window.x=1;\n"),
    (copy) =>
      refused(
        integrity(copy.root),
        /public\/l9-shell\/analytics\.js: not produced by the compiler/,
      ),
  );
  withCopy(
    (copy) => rmSync(copy.path(`${QAP}/src/pages/revops.astro`)),
    (copy) =>
      refused(integrity(copy.root), /src\/pages\/revops\.astro: recorded output is missing/),
  );
});

void test(
  "E3 negative (qualified transformation): a post-realization transformation without a provenance record is refused",
  needsCompilerStage(
    "seam-design.md section 7: post_realization_transformations[] and source_digest_delta",
  ),
  () => pointAtCompilerStage("E3"),
);

/* ---------------- E7: no provenance mismatch or gap ---------------- */

void test("E7 positive: every bound input matches the bytes it was realized from", () => {
  const request = readFileSync(`${ROOT}/${QAP_REQUEST}`, "utf8");
  assert.match(request, /semantic_inputs:/, "the request binds SEO-Bot content");
  assert.deepEqual(integrity(ROOT), []);
});

const BOUND_ELEMENTS: Array<[string, string, RegExp]> = [
  [
    "DomainSpec (semantic spec)",
    "semantic/quantumaipartners_com.semantic-spec.yaml",
    /semantic spec .* changed since realization/,
  ],
  [
    "SEO-Bot content",
    "fixtures/replay-qap/seo-bot/04-structured-content.json",
    /semantic input .* changed since realization/,
  ],
  [
    "template",
    "templates/sce-gdr-01/src/components/Sections.astro.template",
    /template for .* changed since realization/,
  ],
  [
    "asset",
    "inputs/quantum_ai_partners/assets/quantum-ai-partners-logo-LOCKED.jpg",
    /asset for .* changed since realization/,
  ],
  [
    "compilation profile (material configuration)",
    "semantic/sce-gdr-01/compilation-profile.yaml",
    /compilation profile .* changed since realization/,
  ],
];

for (const [element, rel, pattern] of BOUND_ELEMENTS) {
  void test(`E7 negative (${element}): a change to a bound input invalidates the evidence`, () => {
    withCopy(
      (copy) => copy.write(rel, Buffer.concat([readFileSync(copy.path(rel)), Buffer.from("\n")])),
      (copy) => refused(integrity(copy.root), pattern),
    );
  });
}

void test("E7 negative (binding): a result realized from a different spec than the request pins is refused", () => {
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        at(doc, "provenance.semantic_spec").digest = sha256("another spec");
      }),
    (copy) => refused(integrity(copy.root), /realized from a different semantic spec/),
  );
  withCopy(
    (copy) =>
      copy.editYaml(QAP_RESULT, (doc) => {
        const receipt = at(doc, "receipt");
        receipt.inputs = (receipt.inputs as Node[]).filter(
          (input) => !String(input.ref).includes("structured-content"),
        );
      }),
    (copy) => refused(integrity(copy.root), /receipt does not bind semantic input/),
  );
});

void test(
  "E7 negative (compiler identity, contract versions, build dependencies, built-artifact digest, acceptance binding): the realization evidence record refuses a gap or mismatch",
  needsCompilerStage(
    "seam-design.md section 7: website-bot.realization-evidence/v1 binds compiler sha and distribution digest, the five input digests, output and receipt digests; the release receipt binds dist_digest and acceptance evidence",
  ),
  () => pointAtCompilerStage("E7"),
);

/* ---------------- E6 / E15: readiness only from executed realization and verification ---------------- */

void test("E6/E15 positive: an unobserved level is NOT_RUN, never PASS", () => {
  const ladder = buildReadinessLadder();
  validateReadinessLadder(ladder);
  for (const entry of ladder.levels) assert.notEqual(readinessState(ladder, entry.level), "PASS");
});

void test("E6 negative: a readiness PASS with no evidence reference is refused", () => {
  const ladder = buildReadinessLadder();
  const forged = {
    ...ladder,
    levels: ladder.levels.map((entry) => ({ ...entry, state: "PASS", evidence_ref: null })),
  };
  assert.throws(() => validateReadinessLadder(forged));
});

void test("E15 negative: a skipped witness (NOT_RUN without a reason) is not counted as proven", () => {
  const ladder = buildReadinessLadder();
  const silent = {
    ...ladder,
    levels: ladder.levels.map((entry) => ({
      level: entry.level,
      state: "NOT_RUN",
      evidence_ref: null,
    })),
  };
  assert.throws(() => validateReadinessLadder(silent));
});

void test(
  "E6 negative: a release or readiness receipt claiming ready with no recorded compiler run or no rendered-behavior evidence for the realized digest is refused",
  needsCompilerStage(
    "L6 6c: readiness is computed only from a recorded compiler run; the release receipt references the realization evidence and the rendered-site, discoverability and axe evidence for its digest",
  ),
  () => pointAtCompilerStage("E6"),
);

void test(
  "E15 negative: a qualification verdict from a stored receipt or committed-output match without a fresh compile in that run is refused",
  needsCompilerStage(
    "I09 / L6 6c: the qualification boundary runs the compiler in the same run and binds its run identity",
  ),
  () => pointAtCompilerStage("E15"),
);
