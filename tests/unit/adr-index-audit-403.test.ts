// L9_META: layer=test, role=adr_index_independent_audit, status=active, version=1.0.0
//
// Campaign 10 independent audit of Website-Bot PR #403 (head 361234e), docs-only
// ADR-0023. The auditor adds tests only.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ADR_DIR = join(import.meta.dirname, "..", "..", "docs", "adr");

// AUDIT-403-1. docs/adr/README.md is the ADR index, and it records that an ADR
// "absent from this index entirely" led to a number collision. ADR-0023 is
// added Accepted but is not listed, so the next author reading the table
// assigns ADR-0023 again.
test("AUDIT-403-1: the ADR index lists ADR-0023", () => {
  const index = readFileSync(join(ADR_DIR, "README.md"), "utf-8");
  assert.ok(
    index.includes("(ADR-0023-generated-presentation-in-trusted-shell.md)"),
    "docs/adr/README.md has no row for ADR-0023",
  );
});
