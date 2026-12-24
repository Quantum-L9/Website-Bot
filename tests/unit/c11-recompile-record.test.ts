// L9_META: layer=test, role=c11_recompile_record, status=active, version=1.0.0
//
// The run record beside a realized tree says what the last compile changed. A note given after a first
// run had already bound the new tree used to be dropped, so the committed record of QAP v2 went on
// saying "only src/styles/global.css changed" of trees in which much more had.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { UNDESCRIBED, updateRunRecord } from "../../scripts/c11/recompile.js";

test("a run record describes the tree it is bound to, or says that nobody has", () => {
  const root = mkdtempSync(join(tmpdir(), "c11-record-"));
  try {
    const request = { output_root: "realized/site" };
    const record = join(root, "realized/site.run.json");
    mkdirSync(join(root, "realized/site"), { recursive: true });
    writeFileSync(join(root, "request.yaml"), "a: 1");
    const tree = (text: string) => writeFileSync(join(root, "realized/site/page"), text);
    const said = () => JSON.parse(readFileSync(record, "utf8")).compile.determinism as string;
    writeFileSync(
      record,
      JSON.stringify({
        compile: { request: { digest: "" }, determinism: "first", realized_tree_digest: "" },
      }),
    );
    tree("one");
    updateRunRecord(root, "request.yaml", request, "the page is new");
    assert.equal(said(), "the page is new. Earlier record: first");
    updateRunRecord(root, "request.yaml", request, "the page is new");
    assert.equal(said(), "the page is new. Earlier record: first", "once");

    tree("two");
    updateRunRecord(root, "request.yaml", request);
    updateRunRecord(root, "request.yaml", request);
    assert.equal(said(), `${UNDESCRIBED}the page is new. Earlier record: first`);
    updateRunRecord(root, "request.yaml", request, "the page says two");
    assert.equal(
      said(),
      "the page says two. Earlier record: the page is new. Earlier record: first",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
