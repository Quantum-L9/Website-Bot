// L9_META: layer=test, role=drawn_list_links, status=active, version=1.0.0
//
// A diagram that holds a whole list stands in its place, so it prints what the list would have: every
// word, and every link the content package places in one of its items. The build needs npm, no compiler.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";

const ROOT = process.cwd();
const CONTENT = /^(export const content: ContentRoute\[\] = )(.*);$/m;
/** The showcase's drawn network; without its edges it is a flow, which stands in for its list. */
const NETWORK = /"edges":\[[^\]]*\],"form":"network"/;

test("a list drawn as a diagram keeps the links in its items", { timeout: 600_000 }, async () => {
  const work = mkdtempSync(join(tmpdir(), "drawn-list-links-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, "realized/sce-gdr-02/l9-showcase"), tree, { recursive: true });
    const path = join(tree, "src/data/site.ts");
    const text = readFileSync(path, "utf8");
    assert.match(text, NETWORK);
    const routes = JSON.parse(CONTENT.exec(text)?.[2] ?? "null");
    routes[0].contextual_links = [
      {
        section_id: "network",
        block_index: 1,
        item_index: 0,
        target_route_id: "/contact",
        anchor_text: "what the page should say",
      },
    ];
    writeFileSync(
      path,
      text
        .replace(NETWORK, '"form":"flow"')
        .replace(CONTENT, (_line, head: string) => `${head}${JSON.stringify(routes)};`),
    );
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      tree,
      join(work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const html = readFileSync(join((built as { dist: string }).dist, "index.html"), "utf8");
    const drawn = /<figure class="[^"]*drawn-list[^"]*"[\s\S]*?<\/figure>/.exec(html)?.[0] ?? "";
    assert.match(drawn, /Specification.*<a href="\/contact">what the page should say<\/a>/);
    const words = drawn.replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
    for (const item of routes[0].sections.find(
      (section: { section_id: string }) => section.section_id === "network",
    ).blocks[1].items)
      assert.ok(words.includes(item), item);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
