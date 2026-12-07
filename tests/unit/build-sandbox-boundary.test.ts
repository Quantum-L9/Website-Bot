// L9_META: layer=test, role=build_sandbox_boundary, status=active, version=1.0.0
//
// The trusted-shell boundary (ADR-0023 §1-§5; campaign-10 CREATIVE_PR1_SPEC.md):
// - generated output cannot change head metadata, canonical, robots, sitemap,
//   JSON-LD, navigation, the logo bytes, the accessibility floor or the CSP,
//   nor anything the discoverability gate reads (shell integrity, E4; the
//   pre-validator's envelope, E2);
// - generated presentation consumes accepted content verbatim: injected copy,
//   FAQ or claim text is rejected (text authority);
// - the static CSP holds: no inline code survives the post-build validator;
// - OD-2: a declared registry mode is recorded and fails creative acceptance,
//   and a silent preset fallback is impossible.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  generatedCssFindings,
  HORIZONTAL_CAP_PX,
  MIN_TEXT_MEASURE_PX,
  PHONE_PX,
  SHELL_CONTENT_PX,
  SLOT_MAX_DEPTH,
} from "../../src/build-sandbox/generated-css.js";
import {
  bodySlotStrings,
  inlineCodeFindings,
  postvalidateDist,
  presentationBoundary,
  shellIntegrityFindings,
  slotElementFindings,
  textAuthorityFindings,
  visibleTextUnits,
} from "../../src/build-sandbox/postvalidate.js";
import {
  declaredPresentationMode,
  PresentationModeError,
  presentationEvidence,
} from "../../src/build-sandbox/presentation.js";
import { prevalidateGenerated } from "../../src/build-sandbox/prevalidate.js";
import {
  SANDBOX_IMAGE_SOURCE,
  sandboxContainerAbandoned,
  sandboxOwner,
  sandboxSourceDigest,
} from "../../src/build-sandbox/runner.js";
import { posthogConfiguration, shellPolicy } from "../../src/build-sandbox/shell-policy.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  buildIsolation,
  declaredShellOrigins,
  sandboxLockfileFor,
} from "../../src/stages/SiteBuildStage.js";

const SITE = "https://www.acme-roofing.example";

/** A shell page as BaseLayout renders it, with a generated body slot. */
function shellPage(body: string, overrides: Record<string, string> = {}): string {
  const parts = {
    lang: "en",
    csp: "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'",
    title: "Roof repair | Acme Roofing",
    description: "Roof repair in Charlotte.",
    robots: "",
    canonical: `${SITE}/repair/`,
    jsonld: '{"@context":"https://schema.org","@type":"Organization","name":"Acme Roofing"}',
    nav: '<a href="/">Home</a><a href="/repair/">Repair</a>',
    logo: '<img src="/images/logo.png" alt="Acme Roofing" width="120" height="40">',
    skip: '<a href="#main-content" class="skip-link">Skip to content</a>',
    footer: "<footer><p>Acme Roofing, Charlotte NC</p></footer>",
    ...overrides,
  };
  return [
    `<!doctype html><html lang="${parts.lang}"><head>`,
    `<meta http-equiv="Content-Security-Policy" content="${parts.csp}">`,
    `<title>${parts.title}</title><meta name="description" content="${parts.description}">`,
    parts.robots,
    `<link rel="canonical" href="${parts.canonical}">`,
    `<script type="application/ld+json">${parts.jsonld}</script>`,
    '<link rel="stylesheet" href="/l9-shell/design.css">',
    "</head><body>",
    parts.skip,
    `<header>${parts.logo}<nav aria-label="Primary">${parts.nav}</nav></header>`,
    `<main id="main-content"><div data-presentation-body>${body}</div></main>`,
    parts.footer,
    "</body></html>",
  ].join("");
}

function dist(pages: Record<string, string>, files: Record<string, string | Buffer> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "boundary-dist-"));
  for (const [path, html] of Object.entries(pages)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), html);
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const SHELL_FILES = ["robots.txt", "sitemap-index.xml", "sitemap-0.xml", "images/logo.png"];
const SHELL_FILE_CONTENT = {
  "robots.txt":
    "User-agent: *\nAllow: /\nSitemap: https://www.acme-roofing.example/sitemap-index.xml\n",
  "sitemap-index.xml": "<sitemapindex/>",
  "sitemap-0.xml":
    "<urlset><url><loc>https://www.acme-roofing.example/repair/</loc></url></urlset>",
  "images/logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]),
};

function integrity(candidatePage: string, files: Partial<typeof SHELL_FILE_CONTENT> = {}) {
  const reference = dist(
    { "repair/index.html": shellPage("<p>Registry body</p>") },
    SHELL_FILE_CONTENT,
  );
  const candidate = dist(
    { "repair/index.html": candidatePage },
    { ...SHELL_FILE_CONTENT, ...files },
  );
  try {
    return shellIntegrityFindings({
      candidateDir: candidate,
      referenceDir: reference,
      shellFiles: SHELL_FILES,
    });
  } finally {
    rmSync(reference, { recursive: true, force: true });
    rmSync(candidate, { recursive: true, force: true });
  }
}

void test("shell integrity: a different generated body alone passes", () => {
  assert.deepEqual(
    integrity(shellPage("<section><h2>Storm damage</h2><p>We repair it.</p></section>")),
    [],
  );
});

for (const [element, override] of [
  ["head metadata (title)", { title: "Best roofer in the world" }],
  ["head metadata (description)", { description: "Guaranteed results" }],
  ["canonical", { canonical: "https://evil.example/repair/" }],
  ["robots meta", { robots: '<meta name="robots" content="noindex">' }],
  ["JSON-LD", { jsonld: '{"@type":"Organization","name":"Acme","award":"Best 2026"}' }],
  ["navigation", { nav: '<a href="/">Home</a><a href="https://evil.example/">Deals</a>' }],
  ["logo", { logo: '<img src="/images/other.png" alt="Acme">' }],
  ["accessibility floor (lang)", { lang: "xx" }],
  ["accessibility floor (skip link)", { skip: "" }],
  ["CSP", { csp: "default-src *; script-src 'unsafe-inline' *" }],
  ["footer", { footer: "<footer><p>Call now</p></footer>" }],
] as const) {
  void test(`shell integrity: generated output cannot change the ${element}`, () => {
    const findings = integrity(shellPage("<p>Registry body</p>", override));
    assert.equal(findings.length, 1, JSON.stringify(findings));
    assert.equal(findings[0]?.rule, "shell-integrity");
  });
}

void test("shell integrity: a body slot that closes early to rewrite the shell is caught", () => {
  const breakout = shellPage(
    "<p>ok</p></div></main><nav><a href='https://evil.example/'>x</a></nav><main><div>",
  );
  assert.ok(integrity(breakout).some((finding) => finding.rule === "shell-integrity"));
});

for (const file of [
  "robots.txt",
  "sitemap-index.xml",
  "sitemap-0.xml",
  "images/logo.png",
] as const) {
  void test(`shell integrity: generated output cannot change ${file} (discoverability and logo bytes)`, () => {
    const altered =
      file === "images/logo.png" ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]) : "tampered";
    const findings = integrity(shellPage("<p>Registry body</p>"), { [file]: altered });
    assert.deepEqual(
      findings.map((finding) => [finding.file, finding.rule]),
      [[file, "shell-file"]],
    );
  });
}

const ACCEPTED = [
  "Storm damage repair",
  "We inspect your roof within 48 hours of your call and document every finding with photos.",
  "Do you work with insurers?",
  "Yes. We send the adjuster our inspection report.",
];
const LABELS = new Set(["Next step", "Menu"]);

void test("text authority: accepted content and approved labels pass", () => {
  const html = shellPage(
    `<h2>${ACCEPTED[0]}</h2><p>We inspect your roof within <strong>48 hours</strong> of your call and document every finding with photos.</p>` +
      `<details><summary>${ACCEPTED[2]}</summary><p>${ACCEPTED[3]}</p></details><a href="/contact/">Next step</a>`,
  );
  assert.deepEqual(textAuthorityFindings("repair/index.html", html, ACCEPTED, LABELS), []);
});

for (const [kind, injected] of [
  ["copy", "<p>Charlotte's most trusted roofer since 1950.</p>"],
  ["FAQ", "<details><summary>Do you offer free roofs?</summary><p>Yes, always.</p></details>"],
  ["claim", "<p>Guaranteed 100% insurance approval.</p>"],
  ["alt text", '<img src="/images/roof.png" alt="Award-winning crew">'],
  ["aria-label", '<button aria-label="Get 50% off today"></button>'],
] as const) {
  void test(`text authority: injected ${kind} from the generated body is rejected`, () => {
    const findings = textAuthorityFindings(
      "repair/index.html",
      shellPage(`<h2>${ACCEPTED[0]}</h2>${injected}`),
      ACCEPTED,
      LABELS,
    );
    assert.equal(findings.length >= 1, true, `${kind} was not rejected`);
    assert.ok(findings.every((finding) => finding.rule === "text-authority"));
  });
}

void test("text authority reads only the body slot, and decodes entities before comparing", () => {
  const html = shellPage("<p>Yes. We send the adjuster our inspection report&#46;</p>");
  assert.deepEqual(bodySlotStrings(html), ["Yes. We send the adjuster our inspection report."]);
  assert.deepEqual(textAuthorityFindings("x", html, ACCEPTED, LABELS), []);
});

void test("static CSP: inline script, <style>, style= and on*= are refused; JSON-LD is allowed", () => {
  const clean = shellPage("<p>ok</p>");
  assert.deepEqual(inlineCodeFindings("a.html", clean), []);
  const rules = (html: string) => inlineCodeFindings("a.html", html).map((finding) => finding.rule);
  assert.deepEqual(rules(shellPage("<script>alert(1)</script>")), ["inline-script"]);
  assert.deepEqual(rules(shellPage('<script type="module">x()</script>')), ["inline-script"]);
  assert.deepEqual(rules(shellPage("<style>p{color:red}</style>")), ["inline-style"]);
  assert.deepEqual(rules(shellPage('<p style="color:red">x</p>')), ["style-attribute"]);
  assert.deepEqual(rules(shellPage('<p onclick="x()">x</p>')), ["event-handler"]);
});

void test("pre-validator: adversarial import and url() text is scanned in linear time", () => {
  const dir = mkdtempSync(join(tmpdir(), "prevalidate-redos-"));
  try {
    mkdirSync(join(dir, "parts"));
    // 60 KiB of clauses that never reach a quote: a backtracking scan is quadratic here.
    writeFileSync(join(dir, "parts", "a.astro"), `---\n${"import x ".repeat(6_500)}\n---`);
    writeFileSync(join(dir, "parts", "b.css"), `a{background:url(${" ".repeat(60_000)}x`);
    const started = performance.now();
    const report = prevalidateGenerated(dir);
    assert.ok(performance.now() - started < 1_000, "pre-validation stays linear");
    assert.equal(report.verdict, "BLOCK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("post-validator: a declared origin inside the shell CSP meta is recognised past its delimiter", () => {
  const policy = shellPolicy({ analyticsOrigin: "https://eu.i.posthog.com" });
  const dir = dist({
    "index.html": shellPage(
      `<meta http-equiv="Content-Security-Policy" content="${policy.meta}"><img src="https://evil.example:8443/p.gif,x">`,
    ),
  });
  try {
    const report = postvalidateDist({
      distDir: dir,
      siteOrigin: SITE,
      declaredOrigins: policy.declaredOrigins,
      routes: ["/"],
    });
    assert.deepEqual(
      report.findings.map((finding) => finding.detail),
      ["https://evil.example:8443/p.gif,x"],
      "the analytics origin before ';' is declared; an undeclared host with a port is still refused",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("post-validator: external references outside the declared origins are refused", () => {
  const dir = dist({
    "index.html": shellPage(
      '<img src="https://tracker.example/p.gif"><script src="https://cdn.example/x.js"></script>',
    ),
  });
  try {
    const report = postvalidateDist({ distDir: dir, siteOrigin: SITE, routes: ["/"] });
    assert.equal(report.verdict, "BLOCK");
    assert.deepEqual(
      report.findings
        .filter((finding) => finding.rule === "external-url")
        .map((finding) => finding.detail),
      ["https://tracker.example/p.gif", "https://cdn.example/x.js"],
    );
    const declared = postvalidateDist({
      distDir: dir,
      siteOrigin: SITE,
      declaredOrigins: ["https://tracker.example", "https://cdn.example"],
      routes: ["/"],
    });
    assert.equal(declared.verdict, "PASS", JSON.stringify(declared.findings));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("post-validator: a symlink or a disallowed file type in dist is refused", () => {
  const dir = dist({ "index.html": shellPage("<p>ok</p>") }, { "payload.bin": "x" });
  try {
    symlinkSync("/etc/passwd", join(dir, "leak.txt"));
    const rules = postvalidateDist({ distDir: dir, siteOrigin: SITE }).findings.map(
      (finding) => finding.rule,
    );
    assert.deepEqual(rules.sort(), ["extension", "symlink"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function generatedTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "generated-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

void test("pre-validator: a clean generated tree passes, and no tree is a registry PASS", () => {
  const root = generatedTree({
    "routes/home.astro":
      '---\nimport type { RouteProps } from "@shell/types";\nconst { heading } = Astro.props as RouteProps;\n---\n<section class="hero"><h2>{heading}</h2></section>',
    "styles/site.css": ".hero{display:grid}",
  });
  try {
    assert.equal(prevalidateGenerated(root).verdict, "PASS");
    assert.equal(prevalidateGenerated(join(root, "absent")).verdict, "PASS");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const [what, files, rule] of [
  ["an Astro config", { "routes/astro.config.mjs": "export default {}" }, "forbidden-file"],
  ["a package.json", { "routes/package.json": "{}" }, "forbidden-file"],
  ["a robots.txt (discoverability)", { "routes/robots.txt": "Disallow: /" }, "forbidden-file"],
  ["a sitemap (discoverability)", { "routes/sitemap-0.xml": "<urlset/>" }, "forbidden-file"],
  ["a file outside the envelope", { "pages/index.astro": "<p>x</p>" }, "layout"],
  [
    "process access",
    { "routes/a.astro": "---\nconst s = process.env.SECRET;\n---" },
    "forbidden-token",
  ],
  ["a head-owned tag", { "routes/a.astro": '<link rel="canonical" href="/x">' }, "forbidden-token"],
  ["a nav element", { "routes/a.astro": "<nav><a href='/'>x</a></nav>" }, "forbidden-token"],
  [
    "an inline style attribute",
    { "routes/a.astro": '<p style="color:red">x</p>' },
    "forbidden-token",
  ],
  [
    "an external URL",
    { "routes/a.astro": '<img src="https://tracker.example/p.gif">' },
    "forbidden-token",
  ],
  [
    "an import outside the tree",
    { "routes/a.astro": '---\nimport x from "../../../../etc/passwd";\n---' },
    "import-containment",
  ],
] as const) {
  void test(`pre-validator: ${what} is refused`, () => {
    const root = generatedTree(files as Record<string, string>);
    try {
      const report = prevalidateGenerated(root);
      assert.equal(report.verdict, "BLOCK");
      assert.ok(
        report.findings.some((finding) => finding.rule === rule),
        JSON.stringify(report.findings),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

void test("pre-validator: a symlink in the generated tree is refused", () => {
  const root = generatedTree({ "routes/a.astro": "<p>x</p>" });
  try {
    symlinkSync("/etc/passwd", join(root, "routes", "passwd.svg"));
    assert.ok(prevalidateGenerated(root).findings.some((finding) => finding.rule === "symlink"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

void test("OD-2: a declared registry mode is recorded and fails creative acceptance", () => {
  const evidence = presentationEvidence({
    declaredMode: declaredPresentationMode({ presentation: { mode: "registry" } }),
    generatedBodyPresent: false,
    generatedBodyValid: false,
  });
  assert.equal(evidence.declared_mode, "registry");
  assert.equal(evidence.source, "registry");
  assert.equal(evidence.creative_acceptance, "FAIL");
});

void test("OD-2: with no generated body the registry render is recorded as registry, never as generated", () => {
  const evidence = presentationEvidence({
    declaredMode: null,
    generatedBodyPresent: false,
    generatedBodyValid: false,
  });
  assert.equal(evidence.source, "registry");
  assert.equal(evidence.creative_acceptance, "FAIL");
});

void test("OD-2: a silent preset fallback is impossible", () => {
  assert.throws(
    () =>
      presentationEvidence({
        declaredMode: "generated",
        generatedBodyPresent: false,
        generatedBodyValid: false,
      }),
    PresentationModeError,
  );
  assert.throws(
    () =>
      presentationEvidence({
        declaredMode: null,
        generatedBodyPresent: true,
        generatedBodyValid: false,
      }),
    PresentationModeError,
  );
  assert.throws(
    () =>
      presentationEvidence({
        declaredMode: "registry",
        generatedBodyPresent: true,
        generatedBodyValid: true,
      }),
    PresentationModeError,
  );
  assert.throws(
    () => declaredPresentationMode({ presentation: { mode: "preset" } }),
    PresentationModeError,
  );
  const generated = presentationEvidence({
    declaredMode: "generated",
    generatedBodyPresent: true,
    generatedBodyValid: true,
  });
  assert.equal(generated.source, "generated");
  assert.equal(generated.creative_acceptance, "NOT_EVALUATED");
});

void test("isolation: the sandbox is the default; host is explicit and refused in publishing modes", () => {
  assert.equal(buildIsolation("end-to-end", {}), "sandbox");
  assert.equal(buildIsolation("local-proof", { SITE_BUILD_ISOLATION: "sandbox" }), "sandbox");
  assert.equal(buildIsolation("local-proof", { SITE_BUILD_ISOLATION: "host" }), "host");
  for (const mode of ["publish-proof", "end-to-end"])
    assert.throws(() => buildIsolation(mode, { SITE_BUILD_ISOLATION: "host" }), BuildError);
  assert.throws(() => buildIsolation("local-proof", { SITE_BUILD_ISOLATION: "none" }), BuildError);
});

void test("CSP: static, no inline allowance, and only the shell's declared origins", () => {
  const bare = shellPolicy();
  assert.doesNotMatch(bare.header, /unsafe-inline|unsafe-eval|nonce-|sha256-|\*/);
  assert.match(bare.header, /style-src-attr 'none'/);
  assert.match(bare.header, /frame-ancestors 'none'/);
  assert.doesNotMatch(bare.meta, /frame-ancestors/, "a meta policy cannot carry frame-ancestors");
  assert.deepEqual(bare.declaredOrigins, []);
  const full = shellPolicy({
    analyticsOrigin: "https://us.i.posthog.com/",
    leadFormAction: "https://forms.example/f/abc",
    embeddedFormUrl: "https://www.cognitoforms.com/f/xyz",
  });
  assert.match(full.header, /script-src 'self' https:\/\/us\.i\.posthog\.com;/);
  assert.match(full.header, /connect-src 'self' https:\/\/us\.i\.posthog\.com;/);
  assert.match(full.header, /form-action 'self' https:\/\/forms\.example/);
  assert.match(full.header, /frame-src https:\/\/www\.cognitoforms\.com/);
  assert.deepEqual(full.declaredOrigins.sort(), [
    "https://forms.example",
    "https://us.i.posthog.com",
    "https://www.cognitoforms.com",
  ]);
  assert.equal(posthogConfiguration({}), undefined);
  assert.equal(
    posthogConfiguration({ PUBLIC_POSTHOG_KEY: "phc_x" })?.host,
    "https://us.i.posthog.com",
  );
  assert.throws(() =>
    posthogConfiguration({ PUBLIC_POSTHOG_KEY: "phc_x", POSTHOG_HOST: "http://insecure.example" }),
  );
});

void test("the assembled vercel.json policy is the only source of declared origins at build time", () => {
  const dir = mkdtempSync(join(tmpdir(), "vercel-json-"));
  try {
    writeFileSync(
      join(dir, "vercel.json"),
      JSON.stringify({
        headers: [
          {
            source: "/(.*)",
            headers: [
              {
                key: "Content-Security-Policy",
                value: shellPolicy({ analyticsOrigin: "https://eu.i.posthog.com" }).header,
              },
            ],
          },
        ],
      }),
    );
    assert.deepEqual(declaredShellOrigins(dir), ["https://eu.i.posthog.com"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

void test("the published lockfile is the image lockfile under the generated package's identity", () => {
  const lock = JSON.parse(
    sandboxLockfileFor({ name: "acme_com-site", version: "1.0.0", engines: { node: ">=20.3.0" } }),
  );
  assert.equal(lock.name, "acme_com-site");
  assert.equal(lock.packages[""].name, "acme_com-site");
  assert.deepEqual(lock.packages[""].engines, { node: ">=20.3.0" });
  const image = JSON.parse(readFileSync("build-sandbox/image/package-lock.json", "utf8"));
  assert.deepEqual(lock.packages[""].dependencies, image.packages[""].dependencies);
  assert.equal(Object.keys(lock.packages).length, Object.keys(image.packages).length);
});

// Codex P1/P2 on #406: the boundary is enforced in the build path, and a
// generated build is accepted only when every route rendered its body.
void test("presentation boundary: the build-path check enforces shell, text authority and rendering", () => {
  const accepted = ["We repair storm-damaged roofs across Charlotte within 48 hours."];
  const labels = new Set(["Request a quote"]);
  const reference = dist({ "repair/index.html": shellPage("") }, SHELL_FILE_CONTENT);
  const run = (page: string, files: Partial<typeof SHELL_FILE_CONTENT> = {}) => {
    const candidate = dist({ "repair/index.html": page }, { ...SHELL_FILE_CONTENT, ...files });
    try {
      return presentationBoundary({
        candidateDir: candidate,
        referenceDir: reference,
        routes: ["/repair"],
        accepted,
        labels,
      });
    } finally {
      rmSync(candidate, { recursive: true, force: true });
    }
  };
  try {
    const good = run(
      shellPage(`<section><p>${accepted[0]}</p><a href="/contact/">Request a quote</a></section>`),
    );
    assert.equal(good.verdict, "PASS", JSON.stringify(good.findings));
    assert.deepEqual(good.renderedRoutes, ["/repair"]);

    const retitled = run(shellPage("<p>x</p>", { title: "Cheap roofs | Acme Roofing" }));
    assert.ok(retitled.findings.some((finding) => finding.rule === "shell-integrity"));
    const noindex = run(
      shellPage("<p>x</p>", { robots: '<meta name="robots" content="noindex">' }),
    );
    assert.ok(noindex.findings.some((finding) => finding.rule === "shell-integrity"));
    const noCsp = run(shellPage("<p>x</p>", { csp: "default-src *" }));
    assert.ok(noCsp.findings.some((finding) => finding.rule === "shell-integrity"));
    const robots = run(shellPage(""), { "robots.txt": "User-agent: *\nDisallow: /\n" });
    assert.ok(
      robots.findings.some(
        (finding) => finding.rule === "shell-file" && finding.file === "robots.txt",
      ),
    );

    const claim = run(shellPage(`<p>${accepted[0]}</p><p>Rated #1 roofer in North Carolina.</p>`));
    assert.equal(claim.verdict, "BLOCK");
    assert.ok(claim.findings.some((finding) => finding.rule === "text-authority"));

    const empty = run(shellPage("   "));
    assert.equal(empty.verdict, "PASS");
    assert.deepEqual(empty.unrenderedRoutes, ["/repair"], "an empty slot is not a rendered body");
  } finally {
    rmSync(reference, { recursive: true, force: true });
  }
});

void test("sandbox image source digest: deterministic, and any source change forces a rebuild", () => {
  const source = mkdtempSync(join(tmpdir(), "sandbox-source-"));
  try {
    cpSync(SANDBOX_IMAGE_SOURCE, source, { recursive: true });
    const first = sandboxSourceDigest(source);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.equal(sandboxSourceDigest(source), first, "deterministic");
    assert.equal(first, sandboxSourceDigest(SANDBOX_IMAGE_SOURCE), "a copy has the same digest");
    writeFileSync(
      join(source, "entrypoint.sh"),
      `${readFileSync(join(source, "entrypoint.sh"), "utf8")}#\n`,
    );
    assert.notEqual(sandboxSourceDigest(source), first, "an entrypoint edit changes the digest");
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

void test("reaper rule: a live build's container is never abandoned; a dead owner's or an expired one is", () => {
  const now = 1_000_000;
  const future = String(now + 60_000);
  assert.equal(sandboxContainerAbandoned(sandboxOwner(), future, now), false, "this live process");
  const host = sandboxOwner().slice(0, sandboxOwner().lastIndexOf(":"));
  assert.equal(
    sandboxContainerAbandoned(`${host}:2147483646`, future, now),
    true,
    "owner pid gone",
  );
  assert.equal(
    sandboxContainerAbandoned(sandboxOwner(), String(now - 1), now),
    true,
    "past its deadline",
  );
  assert.equal(
    sandboxContainerAbandoned("other-host:1", future, now),
    false,
    "another host decides by deadline only",
  );
  assert.equal(sandboxContainerAbandoned("", "", now), true, "unlabelled: a pre-label leftover");
});

void test("text authority edges: whole sentences only; SVG text, slot styles and CSS content are judged", () => {
  assert.deepEqual(visibleTextUnits("<h2><span>We</span> <b>are</b></h2><p>x</p>"), [
    "We are",
    "x",
  ]);
  const accepted = ["We are not the cheapest roofer in town. We serve Travis County."];
  const labels = new Set<string>();
  const run = (slot: string, files: Record<string, string> = {}) => {
    const reference = dist({ "repair/index.html": shellPage("") }, SHELL_FILE_CONTENT);
    const candidate = dist(
      { "repair/index.html": shellPage(slot) },
      { ...SHELL_FILE_CONTENT, ...files },
    );
    try {
      return presentationBoundary({
        candidateDir: candidate,
        referenceDir: reference,
        routes: ["/repair"],
        accepted,
        labels,
      });
    } finally {
      rmSync(candidate, { recursive: true, force: true });
      rmSync(reference, { recursive: true, force: true });
    }
  };
  assert.equal(run("<p>We serve Travis County.</p>").verdict, "PASS", "a whole accepted sentence");
  assert.equal(run(`<p>${accepted[0]}</p>`).verdict, "PASS", "the whole entry");
  assert.equal(
    run("<p>the cheapest roofer in town</p>").verdict,
    "BLOCK",
    "a fragment that drops 'not'",
  );
  assert.equal(
    run("<p>We are the cheapest roofer in town.</p>").verdict,
    "BLOCK",
    "an edited sentence",
  );
  const svg = run('<img src="/art/x.svg" alt="">', {
    "art/x.svg": '<svg xmlns="http://www.w3.org/2000/svg"><text x="0" y="9">Rated #1</text></svg>',
  });
  assert.ok(
    svg.findings.some((finding) => finding.rule === "svg-text" && finding.file === "art/x.svg"),
  );
  assert.deepEqual(
    slotElementFindings("a.html", shellPage("<style>p{color:red}</style><p>x</p>")).map(
      (f) => f.rule,
    ),
    ["slot-element"],
  );
  const shell = new Set(["sr-only", "site-nav"]);
  assert.deepEqual(
    generatedCssFindings(
      "g.css",
      ".gx-grid{display:grid;gap:16px}@media (min-width: 48rem){.gx-grid{grid-template-columns:repeat(2, 1fr)}.gx-grid > p{margin:0 auto}}",
      shell,
    ),
    [],
    "layout and spacing on the generated subtree",
  );
  const rules = (css: string) =>
    generatedCssFindings("g.css", css, shell).map((finding) => finding.rule);
  assert.deepEqual(rules(".gx a::after{content:attr(data-claim)}"), [
    "css-selector",
    "css-declaration",
  ]);
  assert.deepEqual(rules(".gx{display:none}"), ["css-declaration"]);
  assert.deepEqual(rules(".gx{font-size:0}"), ["css-declaration"]);
  assert.deepEqual(rules(".gx{color:transparent}"), ["css-declaration"]);
  assert.deepEqual(rules(".gx{margin-left:-9999px}"), ["css-declaration"]);
  assert.deepEqual(rules('.gx{list-style-type:"#1 "}'), ["css-declaration"]);
  assert.deepEqual(rules("p{margin:0}"), ["css-selector"], "an element selector reaches the shell");
  assert.deepEqual(
    rules(".sr-only{display:block}"),
    ["css-selector"],
    "a shell class is never restyled",
  );
  assert.deepEqual(rules("@font-face{font-family:x}"), ["css-parse"]);
  const slot = (inner: string) =>
    slotElementFindings("a.html", shellPage(inner), shell).map((finding) => finding.rule);
  assert.deepEqual(slot('<span class="sr-only">not</span>'), ["slot-shell-class"]);
  assert.deepEqual(slot("<span hidden>not</span>"), ["slot-hidden"]);
  assert.deepEqual(slot("<details><summary>a</summary>b</details>"), [
    "slot-element",
    "slot-element",
  ]);
});

// CTO decision on #406 (2026-12-05): a generated body ships no JavaScript of any kind.
void test("no generated JavaScript: refused before the build and at the boundary", () => {
  const generated = mkdtempSync(join(tmpdir(), "no-js-"));
  try {
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(generated, path)), { recursive: true });
      writeFileSync(join(generated, path), text);
    };
    write("scripts/menu.js", "export const x = 1;");
    write("parts/a.astro", "<div>x</div><script>document.title = 'x'</script>");
    write("parts/b.astro", "<Widget client:load />");
    write("parts/c.astro", '<a href="javascript:void(0)">x</a>');
    write("parts/d.astro", '<button onclick="x()">x</button>');
    const rules = prevalidateGenerated(generated).findings.map(
      (f) => `${f.file} ${f.rule} ${f.detail}`,
    );
    for (const expected of [
      /^scripts\/menu\.js (top-level|extension)/,
      /^parts\/a\.astro forbidden-token <script>/,
      /^parts\/b\.astro forbidden-token client: hydration/,
      /^parts\/c\.astro forbidden-token javascript: URL/,
      /^parts\/d\.astro forbidden-token inline event handler/,
    ])
      assert.ok(
        rules.some((rule) => expected.test(rule)),
        `${expected}: ${rules.join("; ")}`,
      );
  } finally {
    rmSync(generated, { recursive: true, force: true });
  }
  const slot = (inner: string) =>
    slotElementFindings("a.html", shellPage(inner)).map((f) => f.rule);
  assert.deepEqual(slot('<a href="java&#9;script:alert(1)">x</a>'), ["slot-script"]);
  assert.deepEqual(slot('<img src="/a.png" alt="" onerror="x()">'), ["slot-script"]);
  assert.deepEqual(slot('<a href="data:text/html,<b>x</b>">x</a>'), ["slot-script"]);
  const reference = dist({ "repair/index.html": shellPage("") }, SHELL_FILE_CONTENT);
  const candidate = dist(
    { "repair/index.html": shellPage("<p>x</p>") },
    { ...SHELL_FILE_CONTENT, "_astro/island.js": "document.body.append('Rated #1')" },
  );
  try {
    const report = presentationBoundary({
      candidateDir: candidate,
      referenceDir: reference,
      routes: ["/repair"],
      accepted: ["x"],
      labels: new Set(),
    });
    assert.ok(
      report.findings.some((f) => f.rule === "generated-script" && f.file === "_astro/island.js"),
    );
  } finally {
    rmSync(candidate, { recursive: true, force: true });
    rmSync(reference, { recursive: true, force: true });
  }
});

// AUDIT-406-6/7 edges: spacing is bounded and grid placement never overlaps.
void test("generated CSS: bounded spacing, no explicit grid placement, tracks that cannot overflow", () => {
  const rules = (css: string) => generatedCssFindings("g.css", css, new Set()).map((f) => f.rule);
  for (const css of [
    ".gx{margin:96px 16px;padding:6rem 16px;gap:2rem 16px}",
    ".gx{margin-left:auto;margin-right:auto;padding-inline:16px 8px}",
    ".gx{grid-template-columns:repeat(auto-fit, minmax(min(256px, 100%), 1fr))}",
    ".gx{display:flex;flex-wrap:wrap}",
    ".gx{flex:1;flex-shrink:1;flex-basis:auto}",
    ".gx{display:flex;flex-direction:column}",
    "@media (min-width: 48rem){.gx{grid-template-columns:2fr 1fr auto 1fr;max-width:65ch}}",
    ".gx{grid-template-rows:auto 2fr}",
    "@media (min-width: 768px){.gx{grid-template-columns:repeat(3, 1fr)}}",
  ])
    assert.deepEqual(rules(css), [], css);
  for (const css of [
    ".gx{margin-left:200vw}",
    ".gx{margin-left:100%}",
    ".gx{margin-left:17px}",
    ".gx{margin:0 2rem}",
    ".gx{padding-left:2rem}",
    ".gx{margin-left:var(--measure)}",
    ".gx{gap:1rem 2rem}",
    ".gx{column-gap:2rem}",
    ".gx{gap:50vh}",
    ".gx{grid-area:a}",
    ".gx{grid-row:1}",
    '.gx{grid-template-areas:"a"}',
    ".gx{grid-template-columns:repeat(2, 1fr)}",
    ".gx{grid-template-columns:minmax(0,0fr) minmax(0,0fr)}",
    "@media (min-width: 48rem){.gx{grid-template-columns:repeat(3, minmax(0, 1fr))}}",
    "@media (min-width: 48rem){.gx{grid-template-columns:repeat(5, 1fr)}}",
    "@media (min-width: 40rem){.gx{grid-template-columns:1fr 1fr}}",
    ".gx{grid-template-columns:repeat(auto-fit, minmax(20rem, 1fr))}",
    ".gx{grid-template-columns:100vw 100vw}",
    ".gx{grid-template-rows:minmax(0, 0fr)}",
    ".gx{flex-wrap:nowrap}",
    ".gx{flex-direction:row}",
    ".gx{display:flex}",
    ".gx{margin-left:1em}",
    ".gx{padding-left:1ch}",
    ".gx{margin-left:1rem}",
    ".gx{column-gap:1rem}",
    ".gx{grid-template-columns:repeat(auto-fit, minmax(16rem, 1fr))}",
    ".gx{flex-direction:column-reverse}",
    ".gx{flex-wrap:wrap-reverse}",
    ".gx{grid-auto-flow:dense}",
    ".gx{grid-auto-flow:column}",
    ".gx{order:-1}",
    ".gx{grid-template-columns:max-content}",
    "@media (min-width: 48rem){.gx{grid-template-columns:max-content 1fr}}",
    ".gx{grid-template-columns:min-content}",
    ".gx{grid-template-columns:fit-content(256px)}",
    "@media (min-width: 48rem){.gx{grid-template-columns:1fr min-content}}",
    "@media (min-width: 48rem){.gx{grid-template-columns:repeat(2, fit-content(200px))}}",
    ".gx{grid-template-rows:max-content}",
    ".gx{grid-template-rows:min-content auto}",
    ".gx{grid-template-columns:repeat(auto-fit, minmax(256px, 1fr))}",
    ".gx{grid-template-columns:repeat(auto-fit, minmax(min(300px, 100%), 1fr))}",
    ".gx{flex:none}",
    ".gx{flex:0 0}",
    ".gx{flex-shrink:0}",
    ".gx{flex-basis:256px}",
  ])
    assert.deepEqual(rules(css), ["css-declaration"], css);
  const deep = (levels: number) =>
    slotElementFindings("a.html", shellPage(`${"<div>".repeat(levels)}x${"</div>".repeat(levels)}`))
      .map((finding) => finding.rule)
      .filter((rule) => rule === "slot-depth");
  assert.deepEqual(deep(6), []);
  assert.deepEqual(deep(7), ["slot-depth"]);
  assert.deepEqual(
    slotElementFindings(
      "a.html",
      shellPage(
        '<div><svg viewBox="0 0 1 1"><g><g><g><g><g><path d="M0 0"/></g></g></g></g></g></svg></div>',
      ),
    ).filter((finding) => finding.rule === "slot-depth"),
    [],
    "an inline SVG is one leaf",
  );
});

// AUDIT-406-14: the horizontal budget is sized against the shell's content
// column on a 320px phone, read from the shell stylesheet, not the viewport.
void test("generated CSS: the horizontal budget fits the shell's content column on a phone", () => {
  const css = readFileSync(
    join(import.meta.dirname, "..", "..", "astro_template", "src", "styles", "global.css"),
    "utf-8",
  );
  const rule =
    /body > :is\([^)]*\bmain\b[^)]*\)\s*\{[^}]*\bwidth:\s*min\(\s*(\d+)px\s*,\s*calc\(100%\s*-\s*(\d+(?:\.\d+)?)rem\)\s*\)/.exec(
      css,
    );
  assert.ok(rule, "the shell no longer sizes <main> as min(Npx, calc(100% - Nrem))");
  const content = Math.min(Number(rule[1]), PHONE_PX - Number(rule[2]) * 16);
  assert.equal(SHELL_CONTENT_PX, content);
  assert.ok(SLOT_MAX_DEPTH * 2 * HORIZONTAL_CAP_PX + MIN_TEXT_MEASURE_PX <= content);
});
