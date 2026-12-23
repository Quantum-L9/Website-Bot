// L9_META: layer=test, role=e2e_replay_pipeline, status=active, version=1.0.0
//
// CI replay end-to-end: the real CLI (scripts/run-pipeline.ts) runs a
// REDESIGN_IMPROVE build in local-proof mode from the committed spec
// fixtures/replay/replay-spec.yaml to a built, browser-validated site and a
// release receipt — with no access to any API provider:
//
//   SEO-Bot build intelligence  -> loopback server (seo-bot-replay-server.ts)
//                                  over the real undici transports
//   DeepSeek text LLM           -> fixtures/replay/deepseek via replay-preload.mjs
//   Gemini images               -> fixtures/replay/gemini via replay-preload.mjs
//   competitor ("donor") pages  -> fixtures/replay/web via replay-preload.mjs
//
// Every other host is refused, and a refused or unmatched request fails the
// test. Not replayed: the generated site's own `npm install` (package
// registry) and the Playwright Chromium binary, exactly as in the other local
// build tests (CI installs both).

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { BuildEconomics } from "../../src/pipeline/evidence/BuildEconomics.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import type { RenderedSiteValidationReport } from "../../src/validation/rendered-site.js";
import { routeContentDigests } from "../../src/validation/route-content-digest.js";
import { fixtureTree, QUALITY_OVERLAY } from "./replay-fixture-tree.js";
import { passthroughEnv, REPO, runPipeline } from "./replay-harness.js";
import { startSeoBotReplayServer } from "./seo-bot-replay-server.js";

const FIXTURES = join(REPO, "fixtures", "replay");
const SPEC = join(FIXTURES, "replay-spec.yaml");
const CLIENT_ID = "replay-plumbing";
const BUILD_ID = "replay-build";
const API_KEY = "replay-machine-key";
const PROVIDER_ATTEMPTS = `/api/build-intelligence/run-evidence/provider-attempts?client_id=${CLIENT_ID}&build_id=${BUILD_ID}`;

interface PreloadEntry {
  kind: "replayed" | "unmatched" | "denied";
  host: string;
  path: string;
  fixture?: string;
  via?: string;
}

void test("REDESIGN local-proof replays end-to-end to a built site and a release receipt", {
  timeout: 600_000,
}, async () => {
  const work = mkdtempSync(join(tmpdir(), "wb-e2e-replay-"));
  const evidenceDir = join(work, "evidence");
  const outputDir = join(work, "site");
  const log = join(work, "replay.jsonl");
  // build/assets/<client>/ is cwd-relative pipeline state (incl. the client
  // cache that survives builds); start from none so the run is hermetic.
  const clientAssets = join(REPO, "build", "assets", CLIENT_ID);
  rmSync(clientAssets, { recursive: true, force: true });

  // The structured-content response carries production-volume copy (the same
  // overlay the site-quality CI build uses): local-proof now stops at the
  // rendered-site quality check, and plumbing-sized copy is below its floors.
  const replay = fixtureTree(work, QUALITY_OVERLAY);
  const seoBot = await startSeoBotReplayServer(join(replay.dir, "seo-bot"), API_KEY);
  try {
    const env: NodeJS.ProcessEnv = passthroughEnv();
    Object.assign(env, {
      REPLAY_FIXTURES_DIR: replay.dir,
      REPLAY_LOG: log,
      SEO_BOT_URL: seoBot.url,
      SEO_BOT_API_KEY: API_KEY,
      DEEPSEEK_API_KEY: "replay-not-a-key",
      GEMINI_API_KEY: "replay-not-a-key",
      L9_MEMORY_MODE: "disabled",
      // D-20 Q-1 (gap G-04): the compiled site's dependency set is not the sandbox image's, so
      // the compiler path builds under host isolation here, as the M2 witness does.
      SITE_BUILD_ISOLATION: "host",
      // Defined-but-empty: a developer's .env.local can never switch on live
      // Infisical hydration inside this run.
      INFISICAL_CLIENT_ID: "",
      INFISICAL_CLIENT_SECRET: "",
      INFISICAL_PROJECT_ID: "",
    });

    const { code, output } = await runPipeline(env, [
      "--mode=local-proof",
      "--redesign",
      `--spec=${SPEC}`,
      `--build-id=${BUILD_ID}`,
      `--evidence-dir=${evidenceDir}`,
      `--output-dir=${outputDir}`,
      // Campaign 11 M4: realized through the pinned semantic compiler (witness W5).
      "--compile-request=semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml",
    ]);
    const tail = output.split("\n").slice(-60).join("\n");

    // 1. Nothing left the boundary that a fixture does not answer.
    const entries: PreloadEntry[] = existsSync(log)
      ? readFileSync(log, "utf-8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as PreloadEntry)
      : [];
    const refused = entries.filter((entry) => entry.kind !== "replayed");
    assert.deepEqual(refused, [], `requests outside the replay fixtures:\n${tail}`);

    // 2. The pipeline converged.
    assert.equal(code, 0, `pipeline exited ${String(code)}:\n${tail}`);
    assert.match(output, /Pipeline complete\. Build: replay-build\. Mode: local-proof/);
    const receipt = output.match(/Receipt: (\S+) \((\w+)\)/);
    assert.ok(receipt, `no release receipt reported:\n${tail}`);
    assert.match(output, /Local proof: [0-9a-f]{64}/);

    // 3. SEO-Bot was called once per build-intelligence step, authenticated.
    assert.deepEqual(
      seoBot.requests.map((request) => `${request.method} ${request.path}`),
      [
        // seo-build-intelligence-preflight stage
        "GET /health",
        "GET /api/build-intelligence/preflight",
        // competitive-intelligence stamps its ordering evidence from that proof;
        // it does not ask for a second one
        "POST /api/build-intelligence/competitive-landscape",
        // after every leg, the build reads SEO-Bot's provider attempts to cost
        // it; while a read is unresolved, it re-reads once before the next leg
        `GET ${PROVIDER_ATTEMPTS}`,
        `GET ${PROVIDER_ATTEMPTS}`,
        "POST /api/build-intelligence/seo-content-blueprint",
        `GET ${PROVIDER_ATTEMPTS}`,
        `GET ${PROVIDER_ATTEMPTS}`,
        "POST /api/build-intelligence/structured-content",
        `GET ${PROVIDER_ATTEMPTS}`,
      ],
    );
    assert.ok(
      seoBot.requests.filter((request) => request.path !== "/health").every((r) => r.authorized),
      "every build-intelligence call carries the machine bearer",
    );
    // These fixtures record no provider-attempts answer, so the replay server
    // answers 404 and SEO-Bot's spend is reported unresolved, never as 0.
    const economics = JSON.parse(
      readFileSync(join(evidenceDir, "build-economics.json"), "utf-8"),
    ) as BuildEconomics;
    assert.equal(economics.combined?.passes[0]?.seo_bot_status, "unresolved");
    assert.match(String(economics.combined?.passes[0]?.seo_bot_reason), /answered 404/);
    assert.equal(economics.combined?.complete, false);
    assert.ok(
      economics.seo_bot?.reads.every(
        (read) => read.status === "unresolved" && read.http_status === 404,
      ),
      "every provider-attempts read is recorded unresolved with its status",
    );
    assert.match(output, /SEO-Bot UNRESOLVED for pass 1/);
    // The evidence outage did not stop the build, but each later leg was
    // admitted with a recorded warning: the cap could not be fully enforced.
    assert.deepEqual(
      economics.seo_bot?.admission_warnings?.map((warning) => warning.leg),
      ["seo_content_blueprint", "structured_content"],
    );
    assert.equal(economics.combined?.cap_enforcement, "partial");
    assert.match(output, /CAP NOT FULLY ENFORCED: 2 SEO-Bot leg\(s\) admitted/);
    assert.doesNotMatch(
      output,
      /\$0\.0000 SEO-Bot/,
      "an unknown SEO-Bot amount is never printed as zero",
    );

    // 4. Every provider fixture was exercised.
    const used = new Set(entries.map((entry) => entry.fixture));
    for (const kind of ["deepseek", "gemini"]) {
      for (const name of readdirJson(join(FIXTURES, kind))) {
        assert.ok(used.has(name), `${kind} fixture ${name} was never replayed`);
      }
    }

    // 5. The persisted evidence chain is complete and internally consistent.
    const store = new FileEvidenceStore({
      clientId: CLIENT_ID,
      buildId: BUILD_ID,
      mode: "local-proof",
      rootDir: evidenceDir,
    });
    const index = await store.initialize();
    assert.equal(index.chain_status, "released", "the run converged to a released chain");
    const chain = await store.validateChain("local-proof");
    assert.deepEqual(chain.errors, [], "release evidence chain validates");
    assert.equal(chain.valid, true);
    const stored = await store.readReleaseReceipt();
    assert.ok(stored, "release receipt persisted");
    assert.equal(stored.value.receipt_id, receipt[1]);
    assert.equal(stored.value.mode, "local-proof");
    assert.equal(stored.value.client_id, CLIENT_ID);
    assert.equal(stored.value.correlation.all_required_identities_match, true);
    assert.ok(stored.value.evidence.build, "receipt references build evidence");
    const quality = stored.value.readiness?.levels.find(
      (entry) => entry.level === "client_build_quality_check",
    );
    assert.equal(quality?.state, "PASS", "the rendered-site quality checker passed this build");
    assert.match(quality?.evidence_ref ?? "", /site-quality-report\.json$/);

    // The real renderer says what each page holds, of exactly the files the build proof names.
    const rendered = JSON.parse(
      readFileSync(join(evidenceDir, "rendered-site-validation.json"), "utf-8"),
    ) as RenderedSiteValidationReport;
    assert.equal(rendered.dist_digest, (await store.readBuild())?.value.distDigest);
    assert.deepEqual(
      routeContentDigests(rendered).map((route) => route.path),
      ["/", "/contact"],
    );

    // 6. The built site carries the replayed structured content.
    const home = readFileSync(join(outputDir, "dist", "index.html"), "utf-8");
    assert.match(home, /<h1[^>]*>Same-Day Plumbing in Raleigh<\/h1>/);
    assert.ok(existsSync(join(outputDir, "dist", "contact", "index.html")), "contact route built");
  } finally {
    await seoBot.close();
    rmSync(work, { recursive: true, force: true });
  }
});

function readdirJson(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".json"));
}
