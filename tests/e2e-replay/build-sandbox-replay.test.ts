// L9_META: layer=test, role=build_sandbox_replay_determinism, status=active, version=1.1.0
//
// Runs in CI as part of `npm run e2e:replay` (workflow e2e-replay.yml, job
// "E2E replay — REDESIGN local-proof"), which provides the replay harness and
// Chromium; the sandbox image is built on demand.
//
// Plan PR 1 oracle (CREATIVE_REALIZATION_PLAN.md; ADR-0023 §3): the replay
// fixture, with the quality overlay, builds through the sandbox twice to an
// identical `dist` digest, and each build records sandbox isolation and the
// compiled presentation of its realization (Campaign 11 M4; G-04, G-06). No live model
// or network call is made: the replay preload answers every request from the
// committed fixtures, and the build itself runs with --network none.
//
// Requires Docker, the build sandbox image (SITE_BUILD_SANDBOX_IMAGE, default
// website-bot-build-sandbox:local) and the Playwright Chromium the pipeline's
// donor and rendered-site stages use. Without Docker or the image the test is
// skipped with that reason; it cannot be replaced by a mock.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before } from "node:test";
import { digestDirectory } from "../../src/services/hashing.js";
import { ensureSandboxImage, sandboxSkipReason } from "../helpers/buildSandbox.js";
import { fixtureTree, QUALITY_OVERLAY } from "./replay-fixture-tree.js";
import { passthroughEnv, REPO, runPipeline } from "./replay-harness.js";
import { startSeoBotReplayServer } from "./seo-bot-replay-server.js";

const SPEC = join(REPO, "fixtures", "replay", "replay-spec.yaml");
const API_KEY = "replay-machine-key";
const CLIENT_ID = "replay-plumbing";

const SKIP = await sandboxSkipReason();

before(async () => {
  if (!SKIP) await ensureSandboxImage();
});

interface SandboxRecord {
  isolation: string;
  image: string;
  imageId: string;
  lockfileSha256: string;
  postvalidation: { verdict: string };
  presentation: { source: string; creative_acceptance: string };
}

async function replayBuild(run: string): Promise<{ digest: string; record: SandboxRecord }> {
  const work = mkdtempSync(join(tmpdir(), `wb-sandbox-replay-${run}-`));
  // build/assets/<client>/ is cwd-relative pipeline state (the replay spec's
  // client): start each run from none so the two builds are independent.
  rmSync(join(REPO, "build", "assets", CLIENT_ID), { recursive: true, force: true });
  const replay = fixtureTree(work, QUALITY_OVERLAY);
  const seoBot = await startSeoBotReplayServer(join(replay.dir, "seo-bot"), API_KEY);
  try {
    const env: NodeJS.ProcessEnv = passthroughEnv();
    Object.assign(env, {
      REPLAY_FIXTURES_DIR: replay.dir,
      REPLAY_LOG: join(work, "replay.jsonl"),
      SEO_BOT_URL: seoBot.url,
      SEO_BOT_API_KEY: API_KEY,
      DEEPSEEK_API_KEY: "replay-not-a-key",
      GEMINI_API_KEY: "replay-not-a-key",
      L9_MEMORY_MODE: "disabled",
      INFISICAL_CLIENT_ID: "",
      INFISICAL_CLIENT_SECRET: "",
      INFISICAL_PROJECT_ID: "",
      // The default; stated so a runner's environment cannot select host.
      SITE_BUILD_ISOLATION: "sandbox",
    });
    const outputDir = join(work, "site");
    const { code, output } = await runPipeline(env, [
      "--mode=local-proof",
      "--redesign",
      `--spec=${SPEC}`,
      "--build-id=replay-build",
      `--evidence-dir=${join(work, "evidence")}`,
      `--output-dir=${outputDir}`,
      // Campaign 11 M4: realized through the pinned semantic compiler (witness W5). The sandbox
      // image carries exactly the compiled templates' dependency set (gap G-04 closed).
      "--compile-request=semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml",
    ]);
    assert.equal(
      code,
      0,
      `replay ${run} exited ${String(code)}:\n${output.split("\n").slice(-60).join("\n")}`,
    );
    const record = JSON.parse(
      readFileSync(join(outputDir, ".l9", "build-sandbox.json"), "utf-8"),
    ) as SandboxRecord;
    return { digest: digestDirectory(join(outputDir, "dist")).digest, record };
  } finally {
    await seoBot.close();
    rmSync(work, { recursive: true, force: true });
  }
}

void test("the replay fixture with the quality overlay builds in the sandbox to the same dist digest twice", {
  skip: SKIP,
  timeout: 1_200_000,
}, async () => {
  const first = await replayBuild("a");
  const second = await replayBuild("b");
  for (const { record } of [first, second]) {
    assert.equal(record.isolation, "sandbox");
    assert.match(record.imageId, /^sha256:[0-9a-f]{64}$/);
    assert.match(record.lockfileSha256, /^[0-9a-f]{64}$/);
    assert.equal(record.postvalidation.verdict, "PASS");
    // A compiler-realized source: its presentation is the compiled realization, which carries
    // no creative-acceptance verdict of its own (SiteBuildStage decidePresentation, G-06).
    assert.equal(record.presentation.source, "compiled");
    assert.equal(record.presentation.creative_acceptance, "NOT_EVALUATED");
  }
  assert.equal(first.record.imageId, second.record.imageId);
  assert.equal(first.digest, second.digest, "two sandboxed replay builds give identical dist");
});
