// L9_META: layer=script, role=qap_visual_gallery, status=active, version=1.0.0
//
// Campaign 9, lane VIS-1: put real screenshots of the five Quantum AI Partners
// pages in front of the operator, at zero provider cost.
//
// 1. Builds the five-route QAP site exactly as tests/e2e-replay/qap-replay.test.ts
//    case (a) does: the real CLI (scripts/run-pipeline.ts), local-proof,
//    --redesign, the committed spec, SEO-Bot answered by the recorded responses
//    in fixtures/replay-qap/seo-bot behind qap-seo-bot-proxy.ts with no fault,
//    DeepSeek / Gemini answered only by replay-preload.mjs, L9_MEMORY_MODE=disabled.
//    Any request outside the fixtures fails the run; nothing live is called.
// 2. Serves the built dist with StaticDistServer (src/validation/rendered-site.ts).
// 3. Captures, with the repository's Playwright Chromium, every route the build
//    produced (read from dist, not assumed) at desktop 1440 wide and mobile
//    390 wide (device scale factor 2): a full-page screenshot and the
//    above-the-fold viewport of each.
// 4. Writes the PNGs, gallery.html (self-contained, relative images only, no
//    external request), gallery.json and outcome.md into --out.
//
// It judges nothing. The assessment is written by a person (or agent) looking
// at the images.
//
// Usage: npm run visual:gallery:qap -- [--out <dir>] [--run-id <id>]
// Default --out: docs/evidence/campaign-9/<YYYYMMDD>-qap-gallery-<n>, the
// first <n> not yet used. Exit 0 when every route was captured, 1 otherwise.

import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { StaticDistServer } from "../../src/validation/rendered-site.js";
import { routeFileName } from "../../src/validation/route-file-name.js";
import { startQapSeoBotProxy } from "../../tests/e2e-replay/qap-seo-bot-proxy.js";

const REPO = resolve(import.meta.dirname, "..", "..");
const FIXTURES = join(REPO, "fixtures", "replay-qap");
const SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
const PRELOAD = join(REPO, "tests", "e2e-replay", "replay-preload.mjs");
const CLIENT_ID = "quantumaipartners_com";
// The request qap-replay.test.ts realizes this recording with.
const COMPILE_REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
const BUILD_ID = "qap-replay";
const API_KEY = "replay-machine-key";
const RUN_TIMEOUT_MS = 600_000;

/** Same allow-list as qap-replay.test.ts; nothing credential-bearing. */
const PASSTHROUGH = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "PLAYWRIGHT_BROWSERS_PATH",
  "L9_SEMANTIC_COMPILER_ROOT",
  "npm_config_cache",
  "NPM_CONFIG_CACHE",
  "npm_config_registry",
  "NPM_CONFIG_REGISTRY",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "https_proxy",
  "http_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
];

interface Viewport {
  name: "desktop" | "mobile";
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile: boolean;
}

const VIEWPORTS: readonly Viewport[] = [
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false },
  { name: "mobile", width: 390, height: 844, deviceScaleFactor: 2, isMobile: true },
];

interface PreloadEntry {
  kind: string;
  host: string;
  path: string;
}

interface Shot {
  route: string;
  viewport: Viewport["name"];
  kind: "full" | "fold";
  file: string;
  width_px: number;
  height_px: number;
  bytes: number;
}

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((argument) => argument.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function today(): string {
  return new Date().toISOString().slice(0, 10).replaceAll("-", "");
}

function defaultOut(): string {
  const base = join(REPO, "docs", "evidence", "campaign-9");
  for (let n = 1; ; n += 1) {
    const candidate = join(base, `${today()}-qap-gallery-${n}`);
    if (!existsSync(candidate)) return candidate;
  }
}

/** git from a fixed system location, never looked up through PATH. */
const GIT = ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"].find((candidate) =>
  existsSync(candidate),
);

function git(args: string[]): string {
  if (!GIT) return "UNKNOWN";
  const result = spawnSync(GIT, args, { cwd: REPO, encoding: "utf-8" });
  return result.status === 0 ? result.stdout.trim() : "UNKNOWN";
}

function runPipeline(
  env: NodeJS.ProcessEnv,
  args: string[],
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--import", PRELOAD, "scripts/run-pipeline.ts", ...args],
      { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
    );
    const killTree = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has already exited.
      }
    };
    const timer = setTimeout(killTree, RUN_TIMEOUT_MS);
    let output = "";
    const sink = (chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      output += text;
      process.stderr.write(text);
    };
    child.stdout.on("data", sink);
    child.stderr.on("data", sink);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      killTree();
      resolvePromise({ code, output });
    });
  });
}

/** Every HTML page the build wrote, as the route a visitor requests; the 404 page excluded. */
function routesFromDist(distDir: string): string[] {
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".html")) continue;
      const rel = relative(distDir, full).split(sep).join("/");
      if (rel === "404.html" || rel.startsWith("404/")) continue;
      routes.push(
        rel === "index.html"
          ? "/"
          : `/${rel.replace(/\/?index\.html$/, "").replace(/\.html$/, "")}`,
      );
    }
  };
  walk(distDir);
  // Home first, then the rest alphabetically.
  const rank = (route: string): string => (route === "/" ? "" : route);
  return routes.sort((a, b) => rank(a).localeCompare(rank(b)));
}

/** The routes SEO-Bot's recorded blueprint planned, to check the build against. */
function plannedRoutes(): string[] {
  const blueprint = JSON.parse(
    readFileSync(join(FIXTURES, "seo-bot", "03-seo-content-blueprint.json"), "utf-8"),
  ) as { body: { payload: { routes: Array<{ route_id: string }> } } };
  return blueprint.body.payload.routes.map((route) => route.route_id);
}

/** Files and page anchors of a route. */
const slug = routeFileName;

/** PNG pixel size from the IHDR chunk. */
function pngSize(file: string): { width: number; height: number } {
  const header = readFileSync(file).subarray(16, 24);
  return { width: header.readUInt32BE(0), height: header.readUInt32BE(4) };
}

const SCROLL_THROUGH = `(async () => {
  const step = Math.max(200, Math.floor(window.innerHeight / 2));
  for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
    window.scrollTo(0, y);
    await new Promise((done) => setTimeout(done, 60));
  }
  window.scrollTo(0, 0);
})()`;

async function capture(baseUrl: string, routes: string[], out: string): Promise<Shot[]> {
  const shots: Shot[] = [];
  const browser = await chromium.launch({ headless: true });
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.deviceScaleFactor,
        isMobile: viewport.isMobile,
        hasTouch: viewport.isMobile,
        reducedMotion: "reduce",
      });
      // Only the local server is reachable; anything else is recorded and refused.
      const foreign: string[] = [];
      await context.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(baseUrl) || url.startsWith("data:")) return route.continue();
        foreign.push(url);
        return route.abort();
      });
      const page = await context.newPage();
      for (const route of routes) {
        await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
        // String expressions: this file is compiled without the DOM lib, as
        // src/validation/rendered-site.ts does for its in-page code.
        await page.evaluate("document.fonts.ready.then(() => undefined)");
        // Walk the page once so lazy images and reveal-on-scroll content load
        // as a visitor's scroll would load them, then return to the top.
        await page.evaluate(SCROLL_THROUGH);
        await page.waitForLoadState("networkidle");
        for (const kind of ["full", "fold"] as const) {
          const file = `${slug(route)}--${viewport.name}--${kind}.png`;
          const path = join(out, file);
          await page.screenshot({ path, fullPage: kind === "full", animations: "disabled" });
          const size = pngSize(path);
          shots.push({
            route,
            viewport: viewport.name,
            kind,
            file,
            width_px: size.width,
            height_px: size.height,
            bytes: statSync(path).size,
          });
          console.error(`captured ${file} ${size.width}x${size.height}`);
        }
      }
      await context.close();
      if (foreign.length > 0)
        throw new Error(`the built site requested hosts outside dist: ${foreign.join(", ")}`);
    }
  } finally {
    await browser.close();
  }
  return shots;
}

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function galleryHtml(
  routes: string[],
  shots: Shot[],
  meta: { revision: string; date: string },
): string {
  const find = (route: string, viewport: string, kind: string) =>
    shots.find((s) => s.route === route && s.viewport === viewport && s.kind === kind);
  const figure = (shot: Shot | undefined, label: string) =>
    shot
      ? `<figure><figcaption>${escapeHtml(label)} <span>${shot.width_px}&times;${shot.height_px}px</span></figcaption><a href="${escapeHtml(shot.file)}"><img loading="lazy" src="${escapeHtml(shot.file)}" alt="${escapeHtml(`${shot.route} ${label}`)}"></a></figure>`
      : `<figure><figcaption>${escapeHtml(label)}: missing</figcaption></figure>`;
  const sections = routes
    .map(
      (route) => `<section id="${escapeHtml(slug(route))}">
<h2>${escapeHtml(route)}</h2>
<h3>Above the fold</h3>
<div class="row fold">${figure(find(route, "desktop", "fold"), "Desktop 1440")}${figure(find(route, "mobile", "fold"), "Mobile 390 @2x")}</div>
<h3>Full page</h3>
<div class="row full">${figure(find(route, "desktop", "full"), "Desktop 1440")}${figure(find(route, "mobile", "full"), "Mobile 390 @2x")}</div>
</section>`,
    )
    .join("\n");
  const nav = routes.map((r) => `<a href="#${escapeHtml(slug(r))}">${escapeHtml(r)}</a>`).join(" ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QAP replay gallery</title>
<style>
:root{--bg:#f4f4f5;--fg:#18181b;--muted:#52525b;--card:#fff;--line:#d4d4d8}
@media (prefers-color-scheme:dark){:root{--bg:#18181b;--fg:#f4f4f5;--muted:#a1a1aa;--card:#27272a;--line:#3f3f46}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
header{padding:16px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:1}
header p{margin:4px 0;color:var(--muted)}nav a{margin-right:12px;color:inherit}
main{padding:16px;max-width:1600px;margin:0 auto}section{margin-bottom:48px}
.row{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,1fr);gap:16px;align-items:start}
figure{margin:0;background:var(--card);border:1px solid var(--line);padding:8px}
figcaption{font-size:13px;color:var(--muted);margin-bottom:6px}figcaption span{float:right}
img{display:block;width:100%;height:auto}
@media (max-width:700px){.row{grid-template-columns:1fr}}
</style></head><body>
<header><strong>Quantum AI Partners: offline replay build</strong>
<p>Recorded content (fixtures/replay-qap), not freshly generated. Website-Bot ${escapeHtml(meta.revision)}, captured ${escapeHtml(meta.date)}. Click an image for full size.</p>
<nav>${nav}</nav></header>
<main>
${sections}
</main></body></html>
`;
}

function outcomeMd(input: {
  runId: string;
  started: string;
  revision: string;
  dirty: boolean;
  pipelineCode: number | null;
  refused: PreloadEntry[];
  replayed: number;
  routes: string[];
  planned: string[];
  shots: Shot[];
  buildSeconds: number;
  captureSeconds: number;
  error?: string;
}): string {
  const ok = input.shots.length === input.routes.length * VIEWPORTS.length * 2 && !input.error;
  const totalBytes = input.shots.reduce((sum, s) => sum + s.bytes, 0);
  const rows = input.shots
    .map(
      (s) =>
        `| ${s.route} | ${s.viewport} | ${s.kind} | \`${s.file}\` | ${s.width_px}x${s.height_px} | ${Math.round(s.bytes / 1024)} KB |`,
    )
    .join("\n");
  return `# ${input.runId}

| Field | Content |
|---|---|
| Run | \`${input.runId}\`, ${input.started} UTC, lane VIS-1 (coding agent), \`npm run visual:gallery:qap\` |
| Purpose | Campaign 9 objective 2 ("Seen"), lane VIS-1: desktop and mobile screenshots of every QAP page for the operator's visual judgement (D12) |
| Revisions | Website-Bot \`${input.revision}\`${input.dirty ? " (working tree had uncommitted changes)" : ""}. SEO-Bot: no live SEO-Bot; its responses are the recording in \`fixtures/replay-qap/seo-bot\` (SEO-Bot \`02265d5\`, preflight re-recorded at \`7cbe2db\`; see \`fixtures/replay-qap/README.md\`) |
| Mode and input | local-proof, \`--redesign\`, spec \`${SPEC}\`, compile request \`${COMPILE_REQUEST}\`, build \`${BUILD_ID}\`, \`L9_MEMORY_MODE=disabled\`. Recorded providers only: SEO-Bot replay behind \`qap-seo-bot-proxy.ts\` with no fault, DeepSeek and Gemini via \`replay-preload.mjs\`. Same as \`tests/e2e-replay/qap-replay.test.ts\` case (a) |
| Result | ${ok ? "completed" : "failed"}: pipeline exit ${String(input.pipelineCode)}, ${input.replayed} replayed provider requests, ${input.refused.length} refused; ${input.shots.length} screenshots of ${input.routes.length} routes |
| Failure | ${input.error ? escapeHtml(input.error) : "none"} |
| Measurements | build ${input.buildSeconds.toFixed(0)} s, capture ${input.captureSeconds.toFixed(0)} s, 0 live provider calls, 0 USD, ${Math.round(totalBytes / 1024)} KB of PNG |
| Gates | ${input.pipelineCode === 0 ? "the pipeline completed with its own gates, as in replay case (a); visual QA was answered by the authored pass verdict `fixtures/replay-qap/deepseek/visual-qa-zz-local-build-pass.json`, which is evidence that the judge path ran, not that the site looks right" : "the pipeline did not complete; see Failure"}. No judge ran on these screenshots |
| Judge reports | none: no machine judge ran in this lane (D12: the operator judges) |
| Follow-up | \`assessment.md\` in this directory; the operator's decision feeds gate G3 and lane VIS-2 |

## Routes

Read from the built \`dist\`: ${input.routes.map((r) => `\`${r}\``).join(", ")}. Planned by the recorded SEO content blueprint: ${input.planned.map((r) => `\`${r}\``).join(", ")}.

## Captures

Viewports: desktop 1440x900 at device scale 1; mobile 390x844 at device scale 2 (touch, mobile user agent). \`full\` is the whole page; \`fold\` is the first viewport. Animations disabled, reduced motion, page scrolled once before capture so lazy content loads. Every request outside the local server was refused.

| Route | Viewport | Kind | File | Pixels | Size |
|---|---|---|---|---|---|
${rows}

## What this evidence cannot show

- The copy is recorded, not freshly generated: SEO-Bot's responses were recorded on 2026-11-29 from thin-facts model replies written only from the spec. A live run's copy will differ.
- The QAP spec disables image generation, so imagery is only what the spec and templates provide.
- No machine judge ran on these images. The pipeline's visual-QA verdict in this replay is a hand-written pass.
- One browser (Chromium) and two viewport widths. No tablet width, no other engine, no real device.

## Re-run

\`\`\`bash
npm ci
npx playwright install chromium      # the browser build this repository's Playwright pins
bash scripts/c11/install-semantic-compiler.sh   # then export L9_SEMANTIC_COMPILER_ROOT
npm run visual:gallery:qap            # writes docs/evidence/campaign-9/<YYYYMMDD>-qap-gallery-<n>/
npm run visual:gallery:qap -- --out <dir>
\`\`\`

No provider credential; the compiler installer reads its private repository. Network: the package registry, and Playwright's browser download once if that browser build is not already installed (CI installs it the same way). Open \`gallery.html\` from the directory; it makes no external request.
`;
}

interface ReplayBuild {
  code: number | null;
  /** ": Pipeline FAILED: ..." when the pipeline reported one. */
  failureLine?: string;
  entries: PreloadEntry[];
  seconds: number;
}

/** The replay build of qap-replay.test.ts case (a): recorded SEO-Bot, no fault, no live call. */
async function buildReplaySite(
  evidenceDir: string,
  outputDir: string,
  log: string,
): Promise<ReplayBuild> {
  const start = Date.now();
  const seoBot = await startQapSeoBotProxy(join(FIXTURES, "seo-bot"), API_KEY, []);
  let run: { code: number | null; output: string };
  try {
    const env: NodeJS.ProcessEnv = {};
    for (const name of PASSTHROUGH) if (process.env[name]) env[name] = process.env[name];
    const replayEnv: Readonly<Record<string, string>> = {
      REPLAY_FIXTURES_DIR: FIXTURES,
      REPLAY_LOG: log,
      SEO_BOT_URL: seoBot.url,
      SEO_BOT_API_KEY: API_KEY,
      DEEPSEEK_API_KEY: "replay-not-a-key",
      GEMINI_API_KEY: "replay-not-a-key",
      L9_MEMORY_MODE: "disabled",
      INFISICAL_CLIENT_ID: "",
      INFISICAL_CLIENT_SECRET: "",
      INFISICAL_PROJECT_ID: "",
      NODE_ENV: "test",
    };
    for (const [name, value] of Object.entries(replayEnv)) env[name] = value;
    run = await runPipeline(env, [
      "--mode=local-proof",
      "--redesign",
      `--spec=${SPEC}`,
      `--compile-request=${COMPILE_REQUEST}`,
      `--build-id=${BUILD_ID}`,
      `--evidence-dir=${evidenceDir}`,
      `--output-dir=${outputDir}`,
    ]);
  } finally {
    await seoBot.close();
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colour codes from pino output
  const failure = run.output.replace(/\u001b\[[0-9;]*m/g, "").match(/Pipeline FAILED: .*/)?.[0];
  const entries = existsSync(log)
    ? readFileSync(log, "utf-8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as PreloadEntry)
    : [];
  return {
    code: run.code,
    failureLine: failure ? `: ${failure}` : undefined,
    entries,
    seconds: (Date.now() - start) / 1000,
  };
}

async function main(): Promise<number> {
  const out = resolve(argValue("out") ?? defaultOut());
  const runId = argValue("run-id") ?? out.split(sep).pop() ?? "qap-gallery";
  const started = new Date().toISOString().replace("T", " ").slice(0, 19);
  mkdirSync(out, { recursive: true });

  const work = mkdtempSync(join(tmpdir(), "wb-qap-gallery-"));
  const evidenceDir = join(work, "evidence");
  const outputDir = join(work, "site");
  const log = join(work, "replay.jsonl");
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });

  const planned = plannedRoutes();
  let pipelineCode: number | null = null;
  let entries: PreloadEntry[] = [];
  let routes: string[] = [];
  let shots: Shot[] = [];
  let error: string | undefined;
  let buildSeconds = 0;
  let captureSeconds = 0;
  try {
    const build = await buildReplaySite(evidenceDir, outputDir, log);
    pipelineCode = build.code;
    entries = build.entries;
    buildSeconds = build.seconds;
    const refused = entries.filter((entry) => entry.kind !== "replayed");
    const distDir = join(outputDir, "dist");
    if (pipelineCode !== 0)
      throw new Error(`pipeline exited ${String(pipelineCode)}${build.failureLine ?? ""}`);
    if (refused.length > 0)
      throw new Error(`requests outside the replay fixtures: ${JSON.stringify(refused)}`);
    if (!existsSync(join(distDir, "index.html")))
      throw new Error("the build wrote no dist/index.html");

    routes = routesFromDist(distDir);
    const missing = planned.filter((route) => !routes.includes(route));
    if (missing.length > 0) throw new Error(`planned routes not built: ${missing.join(", ")}`);

    const captureStart = Date.now();
    const server = await new StaticDistServer().start(distDir);
    try {
      shots = await capture(server.baseUrl, routes, out);
    } finally {
      await server.close();
    }
    captureSeconds = (Date.now() - captureStart) / 1000;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
    console.error(`FAILED: ${error}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  }

  const revision = git(["rev-parse", "--short=12", "HEAD"]);
  const dirty = git(["status", "--porcelain", "--untracked-files=no"]) !== "";
  const refused = entries.filter((entry) => entry.kind !== "replayed");
  writeFileSync(
    join(out, "gallery.json"),
    `${JSON.stringify(
      {
        schema: "website-bot.qap-visual-gallery/v1",
        run_id: runId,
        captured_at: started,
        website_bot_revision: revision,
        spec: SPEC,
        build_id: BUILD_ID,
        pipeline_exit_code: pipelineCode,
        replayed_requests: entries.length - refused.length,
        refused_requests: refused,
        planned_routes: planned,
        built_routes: routes,
        viewports: VIEWPORTS,
        shots,
        error: error ?? null,
      },
      null,
      2,
    )}\n`,
    "utf-8",
  );
  // The repository's formatter owns JSON layout; the record must pass it as written.
  spawnSync(
    join(REPO, "node_modules", ".bin", "biome"),
    ["format", "--write", join(out, "gallery.json")],
    {
      cwd: REPO,
      stdio: "ignore",
    },
  );
  if (shots.length > 0)
    writeFileSync(
      join(out, "gallery.html"),
      galleryHtml(routes, shots, { revision, date: started }),
      "utf-8",
    );
  writeFileSync(
    join(out, "outcome.md"),
    outcomeMd({
      runId,
      started,
      revision,
      dirty,
      pipelineCode,
      refused,
      replayed: entries.length - refused.length,
      routes,
      planned,
      shots,
      buildSeconds,
      captureSeconds,
      error,
    }),
    "utf-8",
  );
  const complete = !error && shots.length === routes.length * VIEWPORTS.length * 2;
  console.log(
    `${complete ? "OK" : "FAILED"}: ${shots.length} screenshots of ${routes.length} routes in ${out}`,
  );
  return complete ? 0 : 1;
}

process.exitCode = await main();
