// L9_META: layer=test, role=c11_m2_compiler_path, status=active, version=1.0.0
//
// Campaign 11 6c, CTO decision D-23 (#439). Unit witnesses for the compiler-native path the M2
// replay witness (tests/e2e-replay/qap-replay.test.ts, case m2) exercises end to end:
//   Q1  rendered-site validation expects the presentation spec's section order on the compiler
//       path, and fails typed unless every blueprint section appears in it exactly once;
//   Q2  with compiler realization selected the image planner never plans the static home-hero
//       illustration, and plans only spec-declared slots;
//   Q3  the compile request is built from the run's own evidence (DomainSpec, accepted content,
//       delivered images), never the committed inputs, and a missing run input is a typed failure.
//   E11 the M2 compiler install lies outside the repository (L6-FIX1): the installer defaults to
//       the runner's temp directory and refuses, typed, a root inside the working tree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import type { BuildContext, ImageSlotSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { ResolvedImageAsset } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import { buildFactoryExecutionPlan } from "../../src/pipeline/FactoryExecutionPlan.js";
import { deliveredImages, siteImageRegistry } from "../../src/realization/deliveredImages.js";
import {
  buildRunRequest,
  type RunRequestTemplate,
} from "../../src/realization/runCompileRequest.js";
import { planImageAssets } from "../../src/services/images/ImageAssetPlanner.js";
import { ImageAssetPlanningStage } from "../../src/stages/ImageAssetPlanningStage.js";
import { presentationSectionOrder } from "../../src/stages/RenderedSiteValidationStage.js";
import { validateGeneratedSite } from "../../src/validation/validate-generated-site.js";
import { QAP_SPEC, qapContentPackage } from "../fixtures/c11-compiler-realization/runInputs.js";

const ROOT = process.cwd();
const CLIENT = "quantumaipartners_com";
const REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
/** The QAP DomainSpec's routes, as the validator's route contracts. */
const QAP_ROUTE_CONTRACTS = (
  parse(readFileSync(join(ROOT, QAP_SPEC), "utf-8")) as {
    routes: Array<{ slug: string; title: string; components: string[] }>;
  }
).routes;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

// ── Q1 ──────────────────────────────────────────────────────────────────────────────────────

const BLUEPRINT = ["s1", "s2", "s3", "s4"];

void test("Q1 positive: the expected order is the presentation spec's, presentation-only units dropped", () => {
  const presented = {
    sections: [{ content: ["s1", "s2"] }, { content: ["s4", "s3"] }, { content: ["faqs"] }],
  };
  assert.deepEqual(presentationSectionOrder("/", presented, BLUEPRINT), ["s1", "s2", "s4", "s3"]);
});

void test("Q1 negative: a presentation spec that drops, repeats or omits the route is a typed failure", () => {
  const typed = (pattern: RegExp) => (error: unknown) =>
    error instanceof BuildError &&
    error.code === "RENDERED_SITE_VALIDATION_FAILED" &&
    pattern.test(error.message);
  assert.throws(
    () => presentationSectionOrder("/", { sections: [{ content: ["s1", "s2", "s4"] }] }, BLUEPRINT),
    typed(/s3 appears 0 times/),
  );
  assert.throws(
    () =>
      presentationSectionOrder(
        "/",
        { sections: [{ content: ["s1", "s2", "s3", "s4"] }, { content: ["s2"] }] },
        BLUEPRINT,
      ),
    typed(/s2 appears 2 times/),
  );
  assert.throws(() => presentationSectionOrder("/x", undefined, BLUEPRINT), typed(/no route \/x/));
});

// ── Q2 ──────────────────────────────────────────────────────────────────────────────────────

const HERO: ImageSlotSpec = {
  id: "/:hero",
  placement: "/:hero",
  required: true,
  preferredSources: ["provided", "generated"],
};
const plan = (staticIllustration?: boolean) =>
  planImageAssets({
    slots: [HERO],
    provided: [],
    sourceCandidates: [],
    generationEnabled: false,
    vertical: "ai_revops_crm_transformation",
    ...(staticIllustration === undefined ? {} : { staticIllustration }),
  });

void test("Q2 positive: the legacy path still fills an eligible hero with the static illustration", () => {
  assert.equal(plan().assets[0]?.resolution.source, "static-illustration");
});

void test("Q2 negative: with compiler realization the hero is never filled by a static illustration", () => {
  assert.equal(plan(false).assets[0]?.resolution.source, "unresolved");
});

void test("Q2: the plan gives the image planner the compiler selection exactly when realization is selected", () => {
  const plannerOf = (realization?: { mode: "semantic-compiler"; requestPath: string }) =>
    buildFactoryExecutionPlan({
      mode: "local-proof",
      buildIntent: "REDESIGN_IMPROVE",
      specPath: QAP_SPEC,
      ...(realization ? { realization } : {}),
    }).stages.find((stage) => stage instanceof ImageAssetPlanningStage) as unknown as {
      options: { compilerRealization?: boolean };
    };
  // Legacy assembly is retired (M5-RET-ASM): a plan with no realization selected is refused, so
  // there is no planner without the compiler selection.
  assert.throws(() => plannerOf(), /no compiler realization selected/);
  assert.equal(
    plannerOf({ mode: "semantic-compiler", requestPath: REQUEST }).options.compilerRealization,
    true,
  );
});

// ── Q3 ──────────────────────────────────────────────────────────────────────────────────────

function runContext(scratch: string, overrides: Partial<BuildContext> = {}): BuildContext {
  const logo = join(scratch, "locked-quantum-logo.jpg");
  writeFileSync(logo, "logo bytes");
  const asset = {
    slotId: "locked-quantum-logo",
    placement: "global:logo",
    source: "provided",
    absolutePath: logo,
    outputFileName: "locked-quantum-logo.jpg",
    altText: "Quantum AI Partners official logo",
    mimeType: "image/jpeg",
    width: 10,
    height: 10,
    byteLength: 10,
    sha256: sha256("logo bytes"),
    disposition: "approved-client-owned",
  } as ResolvedImageAsset;
  const reference = { ...asset, placement: "/:gallery", disposition: "reference-only" };
  return {
    clientId: CLIENT,
    buildId: `m2-unit-${process.pid}`,
    domainSpecPath: QAP_SPEC,
    // The run's loaded DomainSpec: the lead-capture input is derived from it and the run's
    // verification evidence (R-02). This context carries no evidence, so nothing is verified.
    domainSpec: (
      parse(
        readFileSync(join(ROOT, "semantic/quantumaipartners_com.semantic-spec.yaml"), "utf-8"),
      ) as {
        body: BuildContext["domainSpec"];
      }
    ).body,
    structuredContentPackage: qapContentPackage(),
    // The schema stage's output (R-05). This run produced none, so none is placed.
    generatedSchemas: new Map(),
    resolvedImages: new Map([
      ["global:logo", asset],
      ["/:gallery", reference as ResolvedImageAsset],
    ]),
    ...overrides,
  } as unknown as BuildContext;
}

function withScratch(check: (scratch: string) => void): void {
  // Under build/ so every run input stays inside the compiler workspace.
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const scratch = mkdtempSync(join(ROOT, "build", "c11-m2-unit-"));
  try {
    check(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(join(ROOT, "build", "realization-inputs", CLIENT, `m2-unit-${process.pid}`), {
      recursive: true,
      force: true,
    });
  }
}

const template = () => parse(readFileSync(join(ROOT, REQUEST), "utf-8")) as RunRequestTemplate;

void test("Q3 positive: the run's request pins the run's DomainSpec, content and approved images, not the committed files", () => {
  withScratch((scratch) => {
    const ctx = runContext(scratch);
    const committed = template();
    const run = buildRunRequest(committed, ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC });
    const inputsDir = `build/realization-inputs/${CLIENT}/${ctx.buildId}`;
    assert.equal(run.inputsDir, inputsDir);
    const pinned = [run.request.semantic_spec, ...(run.request.semantic_inputs ?? [])];
    for (const pin of pinned) {
      if (pin.ref.startsWith("website-bot.presentation-spec/")) continue;
      // The operator's redirect map is a decision, not run evidence: it ships exactly as committed.
      if (pin.ref.startsWith("website-bot.redirects/")) {
        assert.deepEqual(
          pin,
          committed.semantic_inputs?.find((input) => input.ref === pin.ref),
        );
        continue;
      }
      assert.ok(String(pin.path).startsWith(`${inputsDir}/`), `${pin.ref} is a run input`);
      assert.equal(pin.digest, `sha256:${sha256(readFileSync(join(ROOT, String(pin.path))))}`);
    }
    const content = JSON.parse(
      readFileSync(join(ROOT, inputsDir, "structured-content-package.json"), "utf-8"),
    );
    assert.deepEqual(content.payload, qapContentPackage().payload);
    // Only the approved, client-owned image is delivered, and only as the run named it.
    const delivered = JSON.parse(
      readFileSync(join(ROOT, inputsDir, "delivered-images.json"), "utf-8"),
    );
    assert.deepEqual(
      delivered.images.map((image: { placement: string; src: string }) => [
        image.placement,
        image.src,
      ]),
      [["global:logo", "/images/locked-quantum-logo.jpg"]],
    );
    // R-02: with no verification evidence in the run, no form action and no primary action ship,
    // whatever the committed lead-capture document says.
    const leadCapture = JSON.parse(
      readFileSync(join(ROOT, inputsDir, "lead-capture.json"), "utf-8"),
    );
    assert.equal(leadCapture.form_action, null);
    assert.equal(leadCapture.primary_action, null);
    // R-05: likewise its structured data.
    const structuredData = JSON.parse(
      readFileSync(join(ROOT, inputsDir, "structured-data.json"), "utf-8"),
    );
    assert.deepEqual([structuredData.site_wide, structuredData.per_route], [[], {}]);
    const assets = run.request.outputs.filter((output) => output.path.startsWith("public/images/"));
    assert.deepEqual(
      assets.map((output) => [output.path, output.asset?.path]),
      [
        [
          "public/images/locked-quantum-logo.jpg",
          relative(ROOT, join(scratch, "locked-quantum-logo.jpg")),
        ],
      ],
    );
    // The committed template is untouched.
    assert.deepEqual(committed, template());
    // The same evidence rebuilds the same request bytes (resume, I04).
    const again = buildRunRequest(template(), ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC });
    assert.deepEqual(again.request, run.request);
    assert.deepEqual(siteImageRegistry(deliveredImages(ctx.resolvedImages?.values() ?? [])), {
      "global:logo": {
        src: "/images/locked-quantum-logo.jpg",
        alt: "Quantum AI Partners official logo",
        width: 10,
        height: 10,
        source: "provided",
      },
    });
  });
});

void test("Q3 negative: a missing run input or a changed image is a typed failure, never the committed file", () => {
  withScratch((scratch) => {
    const typed = (pattern: RegExp) => (error: unknown) =>
      error instanceof BuildError &&
      error.code === "COMPILER_REALIZATION_FAILED" &&
      pattern.test(error.message);
    assert.throws(
      () =>
        buildRunRequest(template(), runContext(scratch, { structuredContentPackage: undefined }), {
          workspaceRoot: ROOT,
          specPath: QAP_SPEC,
        }),
      typed(/accepted no SEO-Bot structured content package/),
    );
    assert.throws(
      () =>
        buildRunRequest(template(), runContext(scratch), {
          workspaceRoot: ROOT,
          specPath: undefined,
        }),
      typed(/needs the run's DomainSpec path/),
    );
    const ctx = runContext(scratch);
    writeFileSync(join(scratch, "locked-quantum-logo.jpg"), "different bytes");
    assert.throws(
      () => buildRunRequest(template(), ctx, { workspaceRoot: ROOT, specPath: QAP_SPEC }),
      typed(/global:logo: .* but the run recorded/),
    );
  });
});

// ── G02 (M5 finding): the compiler-realized robots route ─────────────────────────────────────

void test("G02: validateGeneratedSite accepts the recorded QAP-v1 output, whose robots is the compiler's route", () => {
  const recorded = join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1");
  assert.ok(
    existsSync(join(recorded, "src/pages/robots.txt.ts")),
    "the shell realizes robots as a route",
  );
  assert.ok(
    !existsSync(join(recorded, "public/robots.txt")),
    "no robots file outside the compiler",
  );
  validateGeneratedSite(recorded, QAP_ROUTE_CONTRACTS);
});

void test("G02 negative: a site with neither robots source is refused, naming both", () => {
  const recorded = join(ROOT, "realized/sce-gdr-02/quantumaipartners_com.v1");
  const copy = mkdtempSync(join(tmpdir(), "c11-g02-"));
  try {
    cpSync(recorded, copy, { recursive: true });
    rmSync(join(copy, "src/pages/robots.txt.ts"));
    assert.throws(
      () => validateGeneratedSite(copy, QAP_ROUTE_CONTRACTS),
      (error: unknown) =>
        error instanceof BuildError &&
        error.code === "SITE_ASSEMBLY_FAILED" &&
        /public\/robots\.txt or src\/pages\/robots\.txt\.ts/.test(error.message),
    );
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

// L6-FIX1: E11 (Website-Bot holds no compiler copy) scans the working tree, and on push Gate 5
// runs make test-fast after make repo-c11-m2 in the same checkout. The installer therefore never
// places the compiler inside the repository.
function runInstaller(env: Record<string, string>) {
  const clean = { ...process.env };
  delete clean.L9_SEMANTIC_COMPILER_TOKEN;
  delete clean.L9_SEMANTIC_COMPILER_ROOT;
  return spawnSync("bash", ["scripts/c11/install-semantic-compiler.sh"], {
    cwd: ROOT,
    env: { ...clean, ...env },
    encoding: "utf8",
  });
}

test("E11 (L6-FIX1): the installer refuses, typed, a compiler root inside the repository", () => {
  const result = runInstaller({
    L9_SEMANTIC_COMPILER_ROOT: join(ROOT, ".cache", "l9-semantic-compiler-engine"),
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(
    result.stderr,
    /^COMPILER_UNAVAILABLE: compiler root .* lies inside the repository/m,
  );
  assert.equal(existsSync(join(ROOT, ".cache", "l9-semantic-compiler-engine")), false);
});

test("without a credential the installer never touches a folder it did not make", () => {
  const temp = mkdtempSync(join(tmpdir(), "wb-installer-"));
  const root = join(temp, "l9-semantic-compiler-engine");
  try {
    for (const git of [undefined, "gitdir: /elsewhere/.git/worktrees/engine\n"]) {
      mkdirSync(root);
      writeFileSync(join(root, "work.txt"), "uncommitted");
      if (git) writeFileSync(join(root, ".git"), git);
      const result = runInstaller({ RUNNER_TEMP: temp, GIT_ALLOW_PROTOCOL: "none" });
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /^COMPILER_UNAVAILABLE: .* it is left as it is/m);
      assert.equal(readFileSync(join(root, "work.txt"), "utf8"), "uncommitted");
      assert.deepEqual(readdirSync(temp), ["l9-semantic-compiler-engine"]);
      rmSync(root, { recursive: true });
    }
    // A failed fetch leaves nothing behind that a later run would take for a checkout.
    mkdirSync(root);
    assert.equal(runInstaller({ RUNNER_TEMP: temp, GIT_ALLOW_PROTOCOL: "none" }).status, 2);
    assert.deepEqual(readdirSync(temp), ["l9-semantic-compiler-engine"]);
    assert.deepEqual(readdirSync(root), []);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

/**
 * The installer with stand-ins for what it calls, all in a throwaway directory: git makes a checkout
 * of one file, python3 a virtual environment that installs nothing, and rm only works in here.
 */
function runInstallerWith(temp: string, hooks: { fetch?: string; moved?: string }, env = {}) {
  const bin = join(temp, "bin");
  mkdirSync(bin);
  const tool = (name: string, body: string) =>
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  const real = (name: string) => {
    const found = spawnSync("bash", ["-c", `command -v ${name}`], { encoding: "utf8" });
    return found.stdout.trim();
  };
  const moved = hooks.moved ?? "true";
  tool(
    "git",
    `echo "\${GIT_DIR:-}\${GIT_WORK_TREE:-}\${GIT_INDEX_FILE:-}" >> "${temp}/git-env"
if [[ "$1" == rev-parse ]]; then echo "${ROOT}"; exit 0; fi
into="$2"
case " $* " in
  *" init "*) mkdir -p "$into/.git" ;;
  *" fetch "*) ${hooks.fetch ?? "true"} ;;
  *" checkout "*) echo pinned > "$into/pin.txt" ;;
esac`,
  );
  tool(
    "python3",
    `if [[ "$1 $2" == "-m venv" ]]; then mkdir -p "$3/bin"; printf '#!/bin/sh\\n' > "$3/bin/pip"; chmod +x "$3/bin/pip"; exit 0; fi
"${real("python3")}" "$@" || exit $?
if [[ "$2" == *os.rename* ]]; then ${moved}; fi`,
  );
  tool("mv", `"${real("mv")}" "$@" || exit $?; ${moved}`);
  tool("npx", "exit 0");
  tool(
    "rm",
    `for path in "$@"; do case "$path" in -*|"${temp}"/?*) ;; *) echo "rm $path" >> "${temp}/refused"; exit 1 ;; esac; done; "${real("rm")}" "$@"`,
  );
  return runInstaller({
    RUNNER_TEMP: temp,
    PATH: `${bin}:${process.env.PATH}`,
    GIT_ALLOW_PROTOCOL: "none",
    ...env,
  });
}
const ENGINE = "l9-semantic-compiler-engine";
/** What a run left in its directory, without the stand-ins. */
const left = (temp: string) =>
  readdirSync(temp)
    .filter((name) => !["bin", "git-env"].includes(name))
    .sort();
function inThrowaway(check: (temp: string) => void): void {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "wb-installer-")));
  try {
    check(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

test("the installer moves a fetched pin into place, an empty directory included", () => {
  for (const empty of [false, true])
    inThrowaway((temp) => {
      if (empty) mkdirSync(join(temp, ENGINE));
      const result = runInstallerWith(temp, {});
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(left(temp), [ENGINE]);
      assert.deepEqual(readdirSync(join(temp, ENGINE)).sort(), [".git", ".venv", "pin.txt"]);
    });
});

test("an install that finished meanwhile is neither replaced nor filled with a second one", () => {
  inThrowaway((temp) => {
    const root = join(temp, ENGINE);
    const result = runInstallerWith(temp, {
      fetch: `mkdir -p "${root}/.git"; echo other > "${root}/pin.txt"`,
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^COMPILER_UNAVAILABLE: .* it is left as it is/m);
    assert.deepEqual(left(temp), [ENGINE]);
    assert.deepEqual(readdirSync(root).sort(), [".git", "pin.txt"]);
    assert.equal(readFileSync(join(root, "pin.txt"), "utf8"), "other\n");
  });
});

test("an interrupt leaves no half-made compiler, just past the move included", () => {
  for (const [hooks, status] of [
    [{ moved: "kill -TERM $PPID; sleep 0.2" }, 143],
    [{ moved: "kill -INT $PPID; sleep 0.2" }, 130],
    [{ fetch: "kill -TERM $PPID; sleep 0.2" }, 143],
  ] as const)
    inThrowaway((temp) => {
      const result = runInstallerWith(temp, hooks);
      assert.equal(result.status, status, result.stderr);
      assert.deepEqual(left(temp), [], JSON.stringify(hooks));
    });
});

test("the installer works on its own checkout, whatever repository its caller's git points at", () => {
  inThrowaway((temp) => {
    const result = runInstallerWith(
      temp,
      {},
      { GIT_DIR: join(temp, "x"), GIT_WORK_TREE: temp, GIT_INDEX_FILE: join(temp, "index") },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(join(temp, "git-env"), "utf8"), /^\n+$/, "git saw none of them");
  });
});

test("the installer refuses the file system's own root", () => {
  // No credential, so nothing would be removed even without the refusal; and rm is a stand-in.
  inThrowaway((temp) => {
    const result = runInstallerWith(temp, {}, { L9_SEMANTIC_COMPILER_ROOT: "/" });
    assert.equal(result.status, 2, result.stderr);
    assert.match(
      result.stderr,
      /^COMPILER_UNAVAILABLE: compiler root \/ is the whole file system/m,
    );
    assert.deepEqual(left(temp), []);
  });
});

test("the installer refuses a root that contains the repository", () => {
  // A throwaway repository, and no transport: whatever the installer does, it reaches nothing real.
  const outer = realpathSync(mkdtempSync(join(tmpdir(), "wb-installer-outer-")));
  const repo = join(outer, "repo");
  try {
    for (const file of [
      "config/semantic-compiler.json",
      "scripts/c11/install-semantic-compiler.sh",
    ])
      cpSync(join(ROOT, file), join(repo, file), { recursive: true });
    assert.equal(spawnSync("git", ["init", "--quiet", repo]).status, 0);
    const result = spawnSync("bash", ["scripts/c11/install-semantic-compiler.sh"], {
      cwd: repo,
      env: {
        ...process.env,
        GIT_ALLOW_PROTOCOL: "none",
        L9_SEMANTIC_COMPILER_ROOT: outer,
        L9_SEMANTIC_COMPILER_TOKEN: "not-a-token",
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /^COMPILER_UNAVAILABLE: compiler root .* contains the repository/m);
    assert.deepEqual(readdirSync(outer), ["repo"]);
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test("E11 (L6-FIX1): the installer's default root is the runner temp directory, outside the repository", () => {
  const temp = mkdtempSync(join(tmpdir(), "wb-l6-fix1-"));
  try {
    // No git transport is allowed, so nothing is fetched and the failure names the root.
    const result = runInstaller({ RUNNER_TEMP: temp, GIT_ALLOW_PROTOCOL: "none" });
    assert.equal(result.status, 2, result.stderr);
    const expected = join(temp, "l9-semantic-compiler-engine");
    assert.ok(
      /^COMPILER_UNAVAILABLE: cannot fetch .* without a credential into (.+?) \(pin /m.exec(
        result.stderr,
      )?.[1] === expected,
      `default root is not ${expected}: ${result.stderr}`,
    );
    assert.equal(relative(ROOT, expected).startsWith(".."), true);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
