// L9_META: layer=source, role=tracked_file, status=active, version=1.0.0

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { comparePaths, digestDirectory, sha256Text } from "../../src/services/hashing.js";

// '.' is U+002E and '_' is U+005F, so code-unit (byte) order puts
// "conformance.py" before "conformance_ir.py". Locale collation can reorder
// them, which is why directory digests must not use localeCompare.
const FILES: Record<string, string> = {
  "conformance_ir.py": "IR = 1\n",
  "conformance.py": "CONFORMANCE = 1\n",
};

test("comparePaths orders '.' before '_' (code-unit order)", () => {
  assert.ok(comparePaths("conformance.py", "conformance_ir.py") < 0);
  assert.ok(comparePaths("conformance_ir.py", "conformance.py") > 0);
  assert.equal(comparePaths("conformance.py", "conformance.py"), 0);
  assert.deepEqual(["conformance_ir.py", "conformance.py"].sort(comparePaths), [
    "conformance.py",
    "conformance_ir.py",
  ]);
});

test("digestDirectory sorts files in byte order, not locale order", () => {
  const root = mkdtempSync(join(tmpdir(), "wb-hash-order-"));
  try {
    for (const [name, content] of Object.entries(FILES)) writeFileSync(join(root, name), content);

    const result = digestDirectory(root);

    assert.deepEqual(
      result.files.map((file) => file.path),
      ["conformance.py", "conformance_ir.py"],
    );

    const expected = sha256Text(
      ["conformance.py", "conformance_ir.py"]
        .map((name) => {
          const content = Buffer.from(FILES[name] as string, "utf-8");
          return `${name}\0${sha256Text(FILES[name] as string)}\0${content.byteLength}\n`;
        })
        .join(""),
    );
    assert.equal(result.digest, expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
