// L9_META: layer=test, role=realization_byte_order, status=active, version=1.0.0
//
// Lane L-WBDIGEST-2: the realization drift lists and the realized-tree check order paths in
// code-unit (byte) order, never by locale. '.' (U+002E) sorts before '_' (U+005F), so
// conformance.py comes before conformance_ir.py whatever the runtime's ICU collation says.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  type RealizationEvidence,
  realizationDrift,
} from "../../src/pipeline/evidence/RealizationEvidence.js";
import { verifyRealizedTree } from "../../src/realization/semanticCompiler.js";

const DIGEST = `sha256:${"a".repeat(64)}`;

function realizationWith(paths: string[]): RealizationEvidence {
  return {
    output_files: paths.map((path) => ({ path, digest: DIGEST })),
    post_realization_transformations: [],
  } as unknown as RealizationEvidence;
}

void test("realizationDrift lists unrecorded and added paths in byte order", () => {
  const drift = realizationDrift(realizationWith(["src/conformance_ir.py", "src/conformance.py"]), [
    { path: "src/conformance_ir.py", sha256: "b".repeat(64) },
    { path: "src/conformance.py", sha256: "c".repeat(64) },
    { path: "extra_ir.lock", sha256: "d".repeat(64) },
    { path: "extra.lock", sha256: "e".repeat(64) },
  ]);
  assert.deepEqual(drift.unrecorded, ["src/conformance.py", "src/conformance_ir.py"]);
  assert.deepEqual(drift.added, ["extra.lock", "extra_ir.lock"]);
});

void test("verifyRealizedTree reports a mismatch with both file lists in byte order", () => {
  const root = mkdtempSync(join(tmpdir(), "realized-order-"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "conformance_ir.py"), "IR = 1\n");
  writeFileSync(join(root, "src", "conformance.py"), "CONFORMANCE = 1\n");
  const result = {
    provenance: {
      target_observation: {
        observations: [
          { relative_path: "src/conformance_ir.py", observed_content_digest: DIGEST },
          { relative_path: "src/missing.py", observed_content_digest: DIGEST },
        ],
      },
    },
  } as unknown as Parameters<typeof verifyRealizedTree>[1];
  assert.throws(
    () => verifyRealizedTree(root, result),
    (error: Error) => {
      assert.match(
        error.message,
        /realized files \["src\/conformance\.py","src\/conformance_ir\.py"\] differ from the compiler's recorded outputs \["src\/conformance_ir\.py","src\/missing\.py"\]/,
      );
      return true;
    },
  );
});
