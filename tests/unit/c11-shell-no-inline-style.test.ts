// L9_META: layer=test, role=c11_shell_no_inline_style, status=active, version=1.0.0
//
// Campaign 11 M4 (trusted-shell policy, R-03 and gap G-04): a compiler-realized page carries no
// style attribute and no inline <style> element, so the build sandbox's post-build validator
// (src/build-sandbox/postvalidate.ts) accepts it. The design tokens and @font-face rules are a
// stylesheet the shell builds (src/pages/theme.css.ts); a ground's light position is a class.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";

const ROOT = process.cwd();
const TEMPLATES = join(ROOT, "templates/sce-gdr-02");
const REALIZED = ["quantumaipartners_com.v1", "quantumaipartners_com.v2", "replay-plumbing"];

function sources(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.astro(\.template)?$/.test(entry.name))
        out.set(relative(root, path), readFileSync(path, "utf-8"));
    }
  };
  walk(root);
  return out;
}

/** The markup of an Astro source: everything after its frontmatter. */
const markup = (source: string) => source.replace(/^---[\s\S]*?\n---\n/, "");

test("no shell template writes a style attribute or an inline style element", () => {
  const templates = sources(TEMPLATES);
  assert.ok(templates.size >= 6, "the shell templates were read");
  for (const [path, source] of templates) {
    const body = markup(source);
    assert.doesNotMatch(body, /\sstyle=/, `${path}: style attribute`);
    assert.doesNotMatch(body, /<style[\s>]/, `${path}: inline <style>`);
  }
});

test("every realized site is the same: no style attribute, no inline style element", () => {
  for (const site of REALIZED) {
    for (const [path, source] of sources(join(ROOT, "realized/sce-gdr-02", site))) {
      const body = markup(source);
      assert.doesNotMatch(body, /\sstyle=/, `${site}/${path}: style attribute`);
      assert.doesNotMatch(body, /<style[\s>]/, `${site}/${path}: inline <style>`);
    }
  }
});

test("the theme is a stylesheet the shell builds, linked by the layout, in every request", () => {
  const layout = readFileSync(join(TEMPLATES, "src/layouts/BaseLayout.astro.template"), "utf-8");
  assert.match(layout, /<link rel="stylesheet" href="\/theme\.css" \/>/);
  const theme = readFileSync(join(TEMPLATES, "src/pages/theme.css.ts.template"), "utf-8");
  assert.match(theme, /themeVariables\(\)/);
  assert.match(theme, /"Content-Type": "text\/css; charset=utf-8"/);
  for (const request of [
    "quantumaipartners_com.v1",
    "quantumaipartners_com.v2",
    "replay-plumbing.v1",
  ]) {
    const parsed = parse(
      readFileSync(join(ROOT, `semantic/sce-gdr-02/${request}.compile-request.yaml`), "utf-8"),
    ) as { outputs: { path: string; template?: { path: string } }[] };
    const output = parsed.outputs.find((entry) => entry.path === "src/pages/theme.css.ts");
    assert.equal(
      output?.template?.path,
      "templates/sce-gdr-02/src/pages/theme.css.ts.template",
      request,
    );
  }
});

test("a ground's light position is a closed class with a matching rule, for every schema token", () => {
  const schema = JSON.parse(
    readFileSync(join(ROOT, "schemas/presentation-spec.schema.json"), "utf-8"),
  ) as { $defs: { ground: { properties: Record<string, { enum?: string[] }> } } };
  const css = readFileSync(join(TEMPLATES, "src/styles/global.css.template"), "utf-8");
  for (const [axis, key] of [
    ["x", "light_x"],
    ["y", "light_y"],
  ] as const) {
    const tokens = schema.$defs.ground.properties[key]?.enum ?? [];
    assert.ok(tokens.length > 0, key);
    // The value is a length CSS accepts as a position. The token itself is not one: "start", "middle"
    // and "below" made the whole background invalid, and the ground was painted flat.
    for (const token of tokens)
      assert.match(
        css,
        new RegExp(`\\.light-${axis}-${token} \\{ --light-${axis}: \\d+%; \\}`),
        `${key} ${token} has its rule`,
      );
  }
});
