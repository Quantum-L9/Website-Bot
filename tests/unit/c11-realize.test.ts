// L9_META: layer=test, role=c11_realize_contract, status=active, version=1.0.0
//
// Campaign 11 lane L3 REALIZE (W3, W8). Spec: docs/campaigns/campaign-11-sce-gdr-02/lanes/L3-realize.md.
//
// QAP-v1 is realized by the pinned L9 semantic compiler from three pinned semantic inputs (the
// DomainSpec envelope, the SEO-Bot content package and the QAP-v1 presentation envelope) through
// templates/sce-gdr-02, which interpret presentation semantics. Always checked:
// - every pin in the request is the current file's sha256;
// - the realized tree is exactly the requested outputs, byte-equal to what the compiler observed
//   (nothing under realized/ was edited after the compile);
// - the compile result names the digest of every input;
// - no template holds a client literal: client id, business name, route path, contact address,
//   site URL, or any hex colour (the palette lives only in the presentation spec);
// - every content section of every route is placed by the presentation spec (W3's "every content
//   section rendered" at the source; the build check is in the lane evidence).
// With L9_SEMANTIC_COMPILER_ROOT naming a compiler checkout at the D-09
// pin (D-09), it also compiles twice from clean roots and asserts both equal the committed tree (W8).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse, stringify } from "yaml";

const ROOT = process.cwd();
const REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
const RESULT = "realized/sce-gdr-02/quantumaipartners_com.v1.compile-result.yaml";
const TEMPLATES = "templates/sce-gdr-02";
const PRESENTATION = "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml";
const CONTENT = "fixtures/replay-qap/seo-bot/04-structured-content.json";
// D-09: the qualified compiler consumption pin (L6 6a, integration/compiler-qualification.yaml).
const COMPILER_PIN = "9294e4ef50621e922fb3d68335c1f9d36a004a0a";

type Pin = { path: string; digest: string };
type Request = {
  semantic_spec: Pin & { ref: string };
  semantic_inputs: (Pin & { ref: string })[];
  compilation_profile: { digest: string };
  outputs: { id: string; path: string; template?: Pin; asset?: Pin }[];
  output_root: string;
};

const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
const fileDigest = (path: string) => sha256(readFileSync(join(ROOT, path)));
const request = (): Request => parse(readFileSync(join(ROOT, REQUEST), "utf8"));
// biome-ignore lint/suspicious/noExplicitAny: the compiler's result document is read field by field.
const result = (): any => parse(readFileSync(join(ROOT, RESULT), "utf8"));

/** A whole-token, case-insensitive match, so "Inter" never matches inside "interpreter". */
const literalPattern = (literal: string) =>
  new RegExp(`(?<![\\w-])${literal.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![\\w-])`, "i");

function files(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile())
        out.set(relative(root, path).replaceAll("\\", "/"), readFileSync(path));
      else assert.fail(`unexpected non-regular file in a realized tree: ${path}`);
    }
  };
  walk(root);
  return out;
}

test("every request pin is the current input's sha256", () => {
  const req = request();
  assert.equal(fileDigest(req.semantic_spec.path), req.semantic_spec.digest);
  for (const input of req.semantic_inputs)
    assert.equal(fileDigest(input.path), input.digest, input.ref);
  assert.equal(
    fileDigest("semantic/sce-gdr-02/compilation-profile.yaml"),
    req.compilation_profile.digest,
  );
  for (const output of req.outputs) {
    const pin = output.template ?? output.asset;
    assert.ok(pin, `${output.id} names a template or an asset`);
    assert.equal(fileDigest(pin.path), pin.digest, output.id);
    if (output.template)
      assert.ok(pin.path.startsWith(`${TEMPLATES}/`), `${output.id} uses the sce-gdr-02 templates`);
  }
  assert.ok(
    req.semantic_inputs.some(
      (input) =>
        input.path ===
        "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.semantic-spec.yaml",
    ),
    "the QAP-v1 presentation envelope is a pinned semantic input",
  );
});

test("the realized tree is exactly the compiler's recorded output (never edited by hand)", () => {
  const req = request();
  const res = result();
  assert.equal(res.status, "succeeded");
  const recorded = new Map<string, string>(
    res.provenance.target_observation.observations.map(
      (o: { relative_path: string; observed_content_digest: string }) => [
        o.relative_path,
        o.observed_content_digest,
      ],
    ),
  );
  const realized = files(join(ROOT, req.output_root));
  const want = req.outputs.map((o) => o.path);
  want.sort((a, b) => a.localeCompare(b));
  const have = [...realized.keys()];
  have.sort((a, b) => a.localeCompare(b));
  assert.deepEqual(have, want, "no file beyond the requested outputs");
  for (const [path, bytes] of realized) assert.equal(sha256(bytes), recorded.get(path), path);
});

test("the compile result names every input's digest (W8 provenance)", () => {
  const req = request();
  const text = readFileSync(join(ROOT, RESULT), "utf8");
  const digests = [
    req.semantic_spec.digest,
    ...req.semantic_inputs.map((input) => input.digest),
    req.compilation_profile.digest,
    ...req.outputs.map((output) => (output.template ?? output.asset)?.digest ?? ""),
  ];
  for (const digest of digests) assert.ok(text.includes(digest), `compile result names ${digest}`);
});

test("templates hold no client literal: id, name, routes, contact, site URL or colour", () => {
  const spec = parse(readFileSync(join(ROOT, request().semantic_spec.path), "utf8")).body;
  const presentation = parse(readFileSync(join(ROOT, PRESENTATION), "utf8"));
  const forbidden = [
    spec.client_id,
    spec.business_name,
    spec.seo_contract?.site_url,
    spec.seo_contract?.contact_email,
    spec.conversion_authority?.primary_action,
    ...spec.routes
      .map((route: { slug: string }) => route.slug)
      .filter((slug: string) => slug !== "/"),
    ...Object.values(presentation.visual_system.palette.roles as Record<string, string>),
    ...Object.values(presentation.visual_system.type.roles as Record<string, string>),
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  const templates = files(join(ROOT, TEMPLATES));
  assert.ok(templates.size > 10, "the template set is present");
  for (const [path, bytes] of templates) {
    const text = bytes.toString("utf8");
    for (const literal of forbidden)
      assert.ok(
        !literalPattern(literal).test(text),
        `${path} contains the client literal ${literal}`,
      );
    assert.doesNotMatch(
      text,
      /#[0-9a-fA-F]{3,8}\b(?![-\w])/,
      `${path} contains a hex colour literal`,
    );
  }
});

test("every content section of every route is placed by the presentation spec (W3)", () => {
  const content = JSON.parse(readFileSync(join(ROOT, CONTENT), "utf8")).payload.routes as {
    path: string;
    sections: { section_id: string }[];
    faqs: unknown[];
  }[];
  const presentation = parse(readFileSync(join(ROOT, PRESENTATION), "utf8"));
  const routes = presentation.routes as { route: string; sections: { content: string[] }[] }[];
  assert.deepEqual(
    routes.map((r) => r.route).sort((a, b) => a.localeCompare(b)),
    content.map((r) => r.path).sort((a, b) => a.localeCompare(b)),
    "the presentation covers exactly the content routes",
  );
  for (const page of content) {
    const placed =
      routes.find((r) => r.route === page.path)?.sections.flatMap((s) => s.content) ?? [];
    for (const section of page.sections)
      assert.ok(
        placed.includes(section.section_id),
        `${page.path}: ${section.section_id} is placed`,
      );
    if (page.faqs.length > 0) assert.ok(placed.includes("faqs"), `${page.path}: faqs are placed`);
  }
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("W8: two clean-root compiles are byte-identical to the committed tree", {
  skip: compilerRoot
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at the D-09 pin (the compiler is not a Website-Bot dependency)",
  timeout: 600_000,
}, () => {
  const root = compilerRoot as string;
  assert.equal(
    execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    COMPILER_PIN,
  );
  const committed = files(join(ROOT, request().output_root));
  for (const run of [1, 2]) {
    const work = mkdtempSync(join(tmpdir(), `c11-realize-${run}-`));
    try {
      const path = join(work, "request.yaml");
      writeFileSync(path, stringify({ ...request(), output_root: join(work, "out") }));
      execFileSync(
        join(root, ".venv/bin/python"),
        ["-m", "l9_semantic_compiler", "compile", path],
        {
          cwd: ROOT,
          stdio: "pipe",
        },
      );
      assert.deepEqual(files(join(work, "out")), committed, `run ${run}`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
});

// ── Fold (routes[].fold, auditor R1) ──────────────────────────────────────────────────────

const REALIZED_LIB = "../../realized/sce-gdr-02/quantumaipartners_com.v1/src/lib/presentation.ts";

test("every route's fold resolves to entries the realized interpreter renders first", async () => {
  const lib = await import(REALIZED_LIB);
  const presentation = parse(readFileSync(join(ROOT, PRESENTATION), "utf8"));
  for (const route of presentation.routes as { route: string; fold: string[] }[]) {
    const plan = lib.routeFold(route.route);
    assert.deepEqual(
      plan?.entries,
      route.fold,
      `${route.route}: the fold plan honours every entry`,
    );
    if (route.fold.includes("lede"))
      assert.equal(typeof plan.ledeBlock, "number", `${route.route}: lede`);
    if (route.fold.includes("primary_action"))
      assert.ok(plan.primary?.href, `${route.route}: action`);
    if (route.fold.includes("channel")) assert.match(plan.channel?.href ?? "", /^mailto:/);
  }
  const section = readFileSync(
    join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1/src/components/Section.astro"),
    "utf8",
  );
  for (const entry of ["heading", "lede", "primary_action", "channel"])
    assert.match(
      section,
      new RegExp(`data-fold-entry=(\\{inFold\\("${entry}"\\)|"${entry}")`),
      entry,
    );
});

test("a fold entry the inputs cannot honour fails closed instead of being dropped", async () => {
  const { foldPlan } = await import(REALIZED_LIB);
  const route = (fold: string[]) => ({
    route: "/x",
    fold,
    sections: [
      { content: ["a"], intent: "introduce", arrangement: { layout: "stack" }, hierarchy: {} },
    ],
  });
  const page = {
    sections: [{ section_id: "a", heading: "H", blocks: [{ kind: "steps", items: ["1"] }] }],
  };
  const context = {
    primary: null,
    contactEmail: undefined,
    markAsset: undefined,
    hasMarkImage: false,
  };
  for (const [entry, pattern] of [
    ["lede", /fold lede/],
    ["primary_action", /fold primary_action/],
    ["channel", /fold channel/],
    ["mark", /fold mark/],
    ["unknown", /unknown fold entry/],
  ] as const)
    assert.throws(() => foldPlan(route([entry]), page, context), pattern, entry);
});

const realizedDist = process.env.C11_REALIZE_DIST;
test("rendered first viewport shows every fold entry above the navigation (1440x900, 390x844)", {
  skip: realizedDist
    ? false
    : "NOT_RUN without a browser build: set C11_REALIZE_DIST to the dist of the realized site built outside the repository (npm install && npm run build), and C11_CHROMIUM to a Chromium binary if Playwright's own is absent",
  timeout: 300_000,
}, async () => {
  const { createServer } = await import("node:http");
  const { extname, join: joinPath } = await import("node:path");
  const { existsSync, statSync } = await import("node:fs");
  const { chromium } = await import("playwright");
  const dist = realizedDist as string;
  const types: Record<string, string> = {
    ".html": "text/html",
    ".css": "text/css",
    ".jpg": "image/jpeg",
  };
  const server = createServer((req, res) => {
    let path = joinPath(dist, decodeURIComponent((req.url ?? "/").split("?")[0]));
    if (existsSync(path) && statSync(path).isDirectory()) path = joinPath(path, "index.html");
    if (!existsSync(path)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    res.end(readFileSync(path));
  }).listen(0);
  const port = (server.address() as { port: number }).port;
  const selectors: Record<string, string> = {
    heading: "main h1",
    lede: "main section:first-of-type .role-lede",
    primary_action: "main section:first-of-type a.action-primary",
    mark: "main section:first-of-type .mark img",
    channel: 'main section:first-of-type a[href^="mailto:"]',
  };
  const presentation = parse(readFileSync(join(ROOT, PRESENTATION), "utf8"));
  const browser = await chromium.launch(
    process.env.C11_CHROMIUM ? { executablePath: process.env.C11_CHROMIUM } : {},
  );
  const failures: string[] = [];
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      const page = await browser.newPage({ viewport });
      for (const route of presentation.routes as { route: string; fold: string[] }[]) {
        await page.goto(`http://127.0.0.1:${port}${route.route}`, { waitUntil: "load" });
        // In-page code is passed as source text: this test compiles without the DOM lib.
        const limit = await page.evaluate<number>(`(() => {
          const nav = document.querySelector("nav.site-nav");
          if (!nav) return innerHeight;
          const box = nav.getBoundingClientRect();
          return getComputedStyle(nav).position === "fixed" && box.top > innerHeight / 2
            ? box.top
            : innerHeight;
        })()`);
        for (const entry of route.fold) {
          const box = await page.locator(selectors[entry]).first().boundingBox();
          if (!box || box.width === 0 || box.y < 0 || box.y + box.height > limit + 0.5)
            failures.push(`${viewport.width}x${viewport.height} ${route.route} ${entry}`);
        }
        const wrapped = await page.evaluate<number>(
          `[...document.querySelectorAll(".nav-routes a")].filter((a) => a.getClientRects().length > 1).length`,
        );
        if (wrapped > 0)
          failures.push(`${viewport.width}x${viewport.height} ${route.route} dock labels wrap`);
      }
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  assert.deepEqual(failures, [], "every fold entry is fully visible above the navigation");
});
