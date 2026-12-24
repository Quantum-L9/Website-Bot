// L9_META: layer=test, role=build_sandbox_boundary, status=active, version=1.0.0
//
// The trusted-shell boundary (ADR-0023 §1-§5; campaign-10 CREATIVE_PR1_SPEC.md):
// - generated output cannot change head metadata, canonical, robots, sitemap,
//   JSON-LD, navigation, the logo bytes, the accessibility floor or the CSP,
//   nor anything the discoverability gate reads (shell integrity, E4);
// - generated presentation consumes accepted content verbatim: injected copy,
//   FAQ or claim text is rejected (text authority);
// - the static CSP holds: no inline code survives the post-build validator;
// - OD-2: a silent preset fallback is impossible. The pre-validator and the
//   declared presentation modes retired (ADR-0024; Campaign 11 M5-RET-GEN):
//   tests/unit/c11-m5-ret-gen.test.ts carries their fail-closed refusal.
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  bodySlotStrings,
  inlineCodeFindings,
  postvalidateDist,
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
import {
  SANDBOX_IMAGE_SOURCE,
  SANDBOX_LOCKFILE,
  sandboxContainerAbandoned,
  sandboxOwner,
  sandboxSourceDigest,
  sha256File,
} from "../../src/build-sandbox/runner.js";
import { posthogConfiguration, shellPolicy } from "../../src/build-sandbox/shell-policy.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  BUILD_ISOLATION_ENV,
  buildIsolation,
  declaredShellOrigins,
  SiteBuildStage,
  sandboxLockfileFor,
} from "../../src/stages/SiteBuildStage.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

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
  // M5-RET-GEN: a generated body that once passed the retired validators is refused as well.
  assert.throws(
    () =>
      presentationEvidence({
        declaredMode: "generated",
        generatedBodyPresent: true,
        generatedBodyValid: true,
      }),
    (error: unknown) =>
      error instanceof PresentationModeError && error.code === "RETIRED_PRESENTATION_MODE",
  );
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
  const cloud = "'self' https://us.i.posthog.com https://us-assets.i.posthog.com;";
  assert.ok(full.header.includes(`script-src ${cloud}`), full.header);
  assert.ok(full.header.includes(`connect-src ${cloud}`), full.header);
  assert.match(full.header, /form-action 'self' https:\/\/forms\.example/);
  assert.match(full.header, /frame-src https:\/\/www\.cognitoforms\.com/);
  assert.deepEqual(full.declaredOrigins.sort(), [
    "https://forms.example",
    "https://us-assets.i.posthog.com",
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

void test("CSP: PostHog Cloud admits its region's assets origin, any other host only itself", () => {
  const sources = (analyticsOrigin: string, name: string) =>
    shellPolicy({ analyticsOrigin })
      .header.split("; ")
      .find((entry) => entry.startsWith(`${name} `))
      ?.split(" ")
      .slice(1);
  for (const [host, ...assets] of [
    ["https://us.i.posthog.com", "https://us-assets.i.posthog.com"],
    ["https://eu.i.posthog.com", "https://eu-assets.i.posthog.com"],
    // Self-hosted, proxied, or only resembling a cloud host: one origin, and never a derived one.
    ["https://analytics.example.com"],
    ["https://us.i.posthog.com.example.com"],
    ["https://us.i.posthog.com:8443"],
  ] as const) {
    for (const name of ["script-src", "connect-src"])
      assert.deepEqual(sources(host, name), ["'self'", host, ...assets], `${host} ${name}`);
    assert.deepEqual(shellPolicy({ analyticsOrigin: host }).declaredOrigins, [host, ...assets]);
  }
  assert.doesNotMatch(shellPolicy().header, /https:/);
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
    assert.deepEqual(declaredShellOrigins(dir), [
      "https://eu.i.posthog.com",
      "https://eu-assets.i.posthog.com",
    ]);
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

type Lock = {
  packages: Record<
    string,
    {
      version?: string;
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    }
  >;
};
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const REALIZED = "realized/sce-gdr-02";
const siteOverrides = (path: string) =>
  json<{ overrides?: Record<string, string> }>(path).overrides ?? {};
/** The template with its one placeholder filled, which is all that keeps it from being JSON. */
const templateOverrides = () =>
  (
    JSON.parse(
      readFileSync("templates/sce-gdr-02/package.json.template", "utf8").replaceAll(
        /<<l9:[^>]+>>/g,
        "x",
      ),
    ) as { overrides?: Record<string, string> }
  ).overrides;

/**
 * The packages a lockfile holds at another major version than some package in it asks for. `npm ci`
 * accepts such an entry only when the package.json beside the lockfile overrides that package.
 */
function forcedVersions(lock: Lock): Set<string> {
  const forced = new Set<string>();
  const major = (version: string) => /\d+/.exec(version)?.[0];
  for (const [path, entry] of Object.entries(lock.packages))
    for (const [name, range] of Object.entries({
      ...entry.dependencies,
      ...entry.optionalDependencies,
    })) {
      // The nearest node_modules on the way up, as node resolves it.
      let from = path;
      let found = lock.packages[`${from ? `${from}/` : ""}node_modules/${name}`];
      while (!found && from) {
        from = from.slice(0, Math.max(0, from.lastIndexOf("node_modules/") - 1));
        found = lock.packages[`${from ? `${from}/` : ""}node_modules/${name}`];
      }
      if (!found?.version || !/^[~^]?\d/.test(range) || range.includes("||")) continue;
      if (major(range) !== major(found.version)) forced.add(name);
    }
  return forced;
}

void test("every compiled site carries the image's overrides, and the image's lockfile holds those versions", () => {
  const image = siteOverrides("build-sandbox/image/package.json");
  assert.ok(Object.keys(image).length > 0);
  assert.deepEqual(templateOverrides(), image, "the template");
  const sites = readdirSync(REALIZED).filter((name) =>
    existsSync(join(REALIZED, name, "package.json")),
  );
  assert.ok(sites.length >= 6);
  for (const site of sites)
    assert.deepEqual(siteOverrides(join(REALIZED, site, "package.json")), image, site);
  const lock = json<Lock>("build-sandbox/image/package-lock.json");
  for (const [name, version] of Object.entries(image))
    for (const [path, entry] of Object.entries(lock.packages))
      if (path.endsWith(`node_modules/${name}`)) assert.equal(entry.version, version, path);
});

void test("the published package.json explains every version its lockfile forces, so npm ci takes the pair", () => {
  for (const site of ["quantumaipartners_com.v1", "ci-test-client"]) {
    const path = join(REALIZED, site, "package.json");
    const lock = JSON.parse(sandboxLockfileFor(json(path))) as Lock;
    const forced = forcedVersions(lock);
    assert.ok(forced.size > 0, "the lockfile forces something, or this test proves nothing");
    const overrides = siteOverrides(path);
    assert.deepEqual(
      [...forced].filter((name) => !(name in overrides)),
      [],
      `${site}: npm ci would call these missing from the lockfile`,
    );
    assert.deepEqual(json<{ dependencies: unknown }>(path).dependencies, {
      ...lock.packages[""]?.dependencies,
    });
  }
});

void test("the sandbox build refuses a package.json whose dependencies or overrides are not the image's", async () => {
  const isolation = process.env[BUILD_ISOLATION_ENV];
  process.env[BUILD_ISOLATION_ENV] = "sandbox";
  const sandbox = {
    image: "stand-in",
    identity: async () => ({ lockfileSha256: sha256File(SANDBOX_LOCKFILE) }),
  };
  try {
    for (const [field, change] of [
      ["overrides", undefined],
      ["overrides", { "css-what": "8.1.0" }],
      ["dependencies", { astro: "7.4.14" }],
      [null, null],
    ] as const) {
      const ctx = fixtureContext();
      try {
        await realizeCompilerPathFixture(ctx);
        const path = join(ctx.outputDir, "package.json");
        const lockfile = join(ctx.outputDir, "package-lock.json");
        const generated = json<Record<string, unknown>>(path);
        if (field) writeFileSync(path, JSON.stringify({ ...generated, [field]: change }));
        const run = new SiteBuildStage(undefined, undefined, () => sandbox as never).run(ctx);
        if (field) {
          await assert.rejects(
            run,
            (error: unknown) =>
              error instanceof BuildError &&
              error.code === "BUILD_FAILED" &&
              error.message.startsWith(`the generated package.json ${field} differ from the build`),
          );
          assert.ok(!existsSync(lockfile), "no lockfile is published beside it");
        } else {
          // The compiler's own package.json passes, and the stand-in goes no further.
          await assert.rejects(run, (error: unknown) => !/differ from the build/.test(`${error}`));
          assert.ok(existsSync(lockfile));
        }
      } finally {
        cleanupContext(ctx);
      }
    }
  } finally {
    if (isolation === undefined) delete process.env[BUILD_ISOLATION_ENV];
    else process.env[BUILD_ISOLATION_ENV] = isolation;
  }
});

// Codex P1/P2 on #406: the boundary is enforced in the build path, and a
// generated build is accepted only when every route rendered its body.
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

void test("text authority edges: whole sentences only; slot styles are judged", () => {
  assert.deepEqual(visibleTextUnits("<h2><span>We</span> <b>are</b></h2><p>x</p>"), [
    "We are",
    "x",
  ]);
  const accepted = ["We are not the cheapest roofer in town. We serve Travis County."];
  const labels = new Set<string>();
  // M5-RET-GEN: judged by textAuthorityFindings directly; presentationBoundary retired (M5-POSTV-2).
  const run = (slot: string) => ({
    verdict:
      textAuthorityFindings("repair/index.html", shellPage(slot), accepted, labels).length > 0
        ? "BLOCK"
        : "PASS",
  });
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
  assert.deepEqual(
    slotElementFindings("a.html", shellPage("<style>p{color:red}</style><p>x</p>")).map(
      (f) => f.rule,
    ),
    ["slot-element"],
  );
  const shell = new Set(["sr-only", "site-nav"]);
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
void test("no generated JavaScript: refused in the body slot", () => {
  const slot = (inner: string) =>
    slotElementFindings("a.html", shellPage(inner)).map((f) => f.rule);
  assert.deepEqual(slot('<a href="java&#9;script:alert(1)">x</a>'), ["slot-script"]);
  assert.deepEqual(slot('<img src="/a.png" alt="" onerror="x()">'), ["slot-script"]);
  assert.deepEqual(slot('<a href="data:text/html,<b>x</b>">x</a>'), ["slot-script"]);
});
