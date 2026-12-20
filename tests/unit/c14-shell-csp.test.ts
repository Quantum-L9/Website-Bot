// L9_META: layer=test, role=c14_shell_csp, status=active, version=1.0.0
//
// Campaign 14 PR 2 (R-03, M5-WIT-G05, gap W0-G1): a compiler-realized site carries the trusted
// shell's Content-Security-Policy as a response header and a meta tag, both from the
// website-bot.shell-policy input, and its build never inlines a script or a stylesheet, so the
// policy holds with no 'unsafe-inline'. The build checks need npm and Chromium but no compiler: the
// realized trees are committed.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { committedShellPolicy, shellPolicyText } from "../../scripts/generate-shell-policy.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { PlaywrightSiteRenderer } from "../../src/validation/rendered-site.js";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const CLIENTS = [
  ["quantumaipartners_com.v1", "quantumaipartners_com"],
  ["quantumaipartners_com.v2", "quantumaipartners_com"],
  ["replay-plumbing.v1", "replay-plumbing"],
  ["ci-test-client.v1", "ci-test-client"],
] as const;

type Request = {
  semantic_spec: { path: string };
  semantic_inputs: { ref: string; path: string }[];
  outputs: {
    id: string;
    values?: Record<string, { $select?: { source?: string; selector?: string } }>;
  }[];
  output_root: string;
};
const request = (name: string): Request =>
  parse(read(`semantic/sce-gdr-02/${name}.compile-request.yaml`)) as Request;

function htmlFiles(dist: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".html"))
        out.set(relative(dist, path), readFileSync(path, "utf-8"));
    }
  };
  walk(dist);
  return out;
}

/** Inline code a strict policy refuses: any <style>, any style=, any executable script without src. */
function inlineCode(html: string): string[] {
  const found: string[] = [];
  if (/<style[\s>]/i.test(html)) found.push("<style> element");
  if (/\sstyle=/i.test(html)) found.push("style attribute");
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attributes = match[1] ?? "";
    if (/\ssrc=/i.test(attributes)) continue;
    if (/type="application\/ld\+json"/i.test(attributes)) continue;
    found.push(`inline script ${attributes.trim()}`);
  }
  return found;
}

test("the committed shell-policy documents are what the generator writes, with no declared origin", async () => {
  for (const client of ["quantumaipartners_com", "replay-plumbing", "ci-test-client"]) {
    const doc = await committedShellPolicy(join(ROOT, `semantic/${client}.semantic-spec.yaml`));
    assert.equal(read(`semantic/sce-gdr-02/${client}.shell-policy.json`), shellPolicyText(doc));
    assert.deepEqual(doc.declared_origins, [], `${client}: a committed policy admits no origin`);
    assert.doesNotMatch(doc.header, /unsafe-inline|unsafe-eval/);
  }
});

test("every request binds the shell policy into the vercel.json header and the site data", () => {
  for (const [name, client] of CLIENTS) {
    const req = request(name);
    const input = req.semantic_inputs.find((entry) =>
      entry.ref.startsWith("website-bot.shell-policy/"),
    );
    assert.equal(input?.ref, `website-bot.shell-policy/${client}`, name);
    const vercel = req.outputs.find((output) => output.id === "vercel.json");
    assert.deepEqual(vercel?.values?.csp_header?.$select, {
      source: input?.ref,
      selector: "$.header",
    });
    const site = req.outputs.find((output) => output.id === "src/data/site.ts");
    assert.equal(site?.values?.shell_policy?.$select?.source, input?.ref);
    const realized = JSON.parse(read(`${req.output_root}/vercel.json`)) as {
      headers: { headers: { key: string; value: string }[] }[];
    };
    const header = realized.headers
      .flatMap((entry) => entry.headers)
      .find((h) => h.key === "Content-Security-Policy");
    const doc = JSON.parse(read(input?.path ?? "")) as { header: string };
    assert.equal(header?.value, doc.header, `${name}: realized header is the input's`);
  }
  const templates = [
    "templates/sce-gdr-02/vercel.json.template",
    "templates/sce-gdr-02/src/layouts/BaseLayout.astro.template",
  ];
  // The only absolute URL a shell template may carry is the schema.org vocabulary of its JSON-LD.
  for (const path of templates) {
    const text = read(path);
    const origins = text
      .split(/\b(?=https?:)/)
      .slice(1)
      .map((rest) => rest.slice(0, rest.search(/["'`\s]|$/)))
      .filter((url) => url !== "https://schema.org");
    assert.deepEqual(origins, [], `${path} names no origin`);
  }
});

for (const [name] of [CLIENTS[0], CLIENTS[2]]) {
  test(`${name}: the built site carries the policy meta, no inline code, and renders with zero CSP violations`, {
    timeout: 900_000,
  }, async () => {
    const req = request(name);
    const work = mkdtempSync(join(tmpdir(), "c14-csp-"));
    try {
      const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
        join(ROOT, req.output_root),
        join(work, "site"),
      );
      assert.ok("dist" in built, JSON.stringify(built));
      const dist = (built as { dist: string }).dist;
      const policy = JSON.parse(
        read(
          req.semantic_inputs.find((entry) => entry.ref.startsWith("website-bot.shell-policy/"))
            ?.path ?? "",
        ),
      ) as { meta: string };
      const pages = htmlFiles(dist);
      assert.ok(pages.size > 0);
      for (const [path, html] of pages) {
        assert.ok(
          html.includes(
            `<meta http-equiv="Content-Security-Policy" content="${policy.meta.replaceAll("'", "&#39;")}">`,
          ) ||
            html.includes(`<meta http-equiv="Content-Security-Policy" content="${policy.meta}">`),
          `${path}: policy meta`,
        );
        assert.deepEqual(inlineCode(html), [], path);
      }
      const spec = parse(read(req.semantic_spec.path)) as {
        body: { routes: { slug: string; title: string }[] };
      };
      const report = await new PlaywrightSiteRenderer().render({
        buildId: "c14-csp",
        clientId: name,
        distDir: dist,
        routes: spec.body.routes.map((route) => ({ slug: route.slug, title: route.title })),
        screenshotDir: join(work, "shots"),
      });
      for (const route of report.routes) {
        assert.deepEqual(route.csp_violations ?? [], [], `${route.route} ${route.viewport}`);
        assert.deepEqual(route.external_requests ?? [], [], `${route.route} ${route.viewport}`);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}

test("W0-G1: with the shell's Astro config a small component script and stylesheet are files, never inlined", {
  timeout: 900_000,
}, async () => {
  const req = request("replay-plumbing.v1");
  const work = mkdtempSync(join(tmpdir(), "c14-inline-"));
  try {
    const tree = join(work, "tree");
    cpSync(join(ROOT, req.output_root), tree, { recursive: true });
    mkdirSync(join(tree, "src/pages/probe"), { recursive: true });
    writeFileSync(
      join(tree, "src/components/Tiny.astro"),
      `<p class="tiny" data-tiny>tiny</p>\n<style>.tiny { margin: 0; }</style>\n<script>document.querySelector("[data-tiny]")?.setAttribute("data-ran", "1");</script>\n`,
    );
    writeFileSync(
      join(tree, "src/pages/probe/index.astro"),
      `---\nimport Tiny from "../../components/Tiny.astro";\nimport BaseLayout from "../../layouts/BaseLayout.astro";\n---\n<BaseLayout title="probe" description="probe" currentPath="/probe"><Tiny /></BaseLayout>\n`,
    );
    const built = await compilerPipeline({ root: ROOT, config: {} as never }).build(
      tree,
      join(work, "site"),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const html = readFileSync(join((built as { dist: string }).dist, "probe/index.html"), "utf-8");
    assert.deepEqual(inlineCode(html), [], "nothing inlined");
    assert.match(
      html,
      /<script type="module" src="\/_astro\/[^"]+\.js"/,
      "the small script is a file",
    );
    assert.ok(
      (html.match(/<link rel="stylesheet" href="\/_astro\/[^"]+\.css"/g) ?? []).length >= 1,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
