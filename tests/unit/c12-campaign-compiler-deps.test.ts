// L9_META: layer=test, role=c12_campaign_compiler_deps, status=active, version=1.0.0
//
// Campaign 12: the learning-plane runner driving compiler-path candidates. The pipeline
// (compile, astro build, evaluators) is a deterministic double that measures the candidate's
// presentation spec the way the real evaluators measured QAP v1: a truncated narrow nav
// label while the current route is shown, empty bands while sections keep a `chapter`
// rhythm, and fonts that no presentation change can ship. Everything else is the real
// runner, the real mutation catalog, the real envelope generator and the real dimension
// mapping.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import {
  atomicWriteManifest,
  buildCampaignManifest,
} from "../../src/campaigns/campaign-manifest.js";
import {
  type CandidatePipeline,
  compilerCampaignDeps,
  type EvaluatedReports,
  loadSiteCampaignConfig,
} from "../../src/campaigns/compiler-deps.js";
import { mutationById, mutationsFor } from "../../src/campaigns/presentation-mutations.js";
import { runCampaign } from "../../src/campaigns/runner.js";
import { siteExpectations } from "../../src/campaigns/site-expectations.js";
import {
  type CandidateObservation,
  dimensionResultsFor,
  observeCandidate,
} from "../../src/campaigns/site-quality-dimensions.js";
import type { LayoutModel } from "../../src/validation/rendered-layout/checks.js";
import { DEFAULT_RENDER_VIEWPORTS, screenshotName } from "../../src/validation/rendered-site.js";
import { completeReports, layoutReport } from "../helpers/campaignReports.js";

const ROOT = process.cwd();
const CONFIG = loadSiteCampaignConfig(ROOT, "config/campaigns/quantumaipartners_com.json");
const QAP_SPEC = parse(readFileSync(join(ROOT, CONFIG.presentation_source), "utf8"));

const ROUTES = siteExpectations(ROOT, CONFIG.compile_request).routes;

/** Layout measured from a spec, the way the real probe measured the QAP v1 build. */
function layoutOf(spec: Record<string, unknown>): EvaluatedReports["layout"] {
  const text = JSON.stringify(spec);
  const chapters = (text.match(/"chapter"/g) ?? []).length;
  const showsRoute = /"show_current_route":true/.test(text);
  const model: LayoutModel = {
    route: "/",
    viewport: { name: "mobile", width: 390, height: 844 },
    textBoxes: [],
    decorations: [],
    labels: showsRoute
      ? [
          {
            selector: ".nav-narrow summary",
            text: "Menu Revenue Operations",
            scrollWidth: 323,
            clientWidth: 115,
            navigation: true,
          },
        ]
      : [],
    marks: [],
    bands: Array.from({ length: chapters + 1 }, (_, index) => ({
      top: index * 1000,
      bottom: index * 1000 + 100,
      section: index,
    })),
    fonts: [{ role: "body", family: "Inter" }],
    fontFaces: [],
  };
  return layoutReport(ROUTES, [model]);
}

function fakePipeline(campaignRoot: string): CandidatePipeline & { compiles: string[] } {
  const compiles: string[] = [];
  const candidateOf = (path: string) => /candidates\/(C\d+)/.exec(path)?.[1] ?? "?";
  return {
    compiles,
    identity: "fake-compiler@0",
    async compile(requestPath) {
      compiles.push(candidateOf(requestPath));
      const request = parse(readFileSync(join(ROOT, requestPath), "utf8"));
      mkdirSync(join(ROOT, request.output_root), { recursive: true });
      return {
        status: "succeeded",
        output_digest: "sha256:out",
        receipt_digest: "sha256:r",
        files: 1,
      };
    },
    async build(_realized, workDir) {
      mkdirSync(join(workDir, "dist"), { recursive: true });
      return { dist: join(workDir, "dist") };
    },
    async evaluate(dist, evidenceDir) {
      const id = candidateOf(dist);
      mkdirSync(join(evidenceDir, "screenshots"), { recursive: true });
      for (const route of ROUTES)
        for (const { name } of DEFAULT_RENDER_VIEWPORTS)
          writeFileSync(join(evidenceDir, "screenshots", screenshotName(route, name)), "png");
      const spec = parse(
        readFileSync(join(campaignRoot, "candidates", id, "presentation.yaml"), "utf8"),
      );
      return { ...completeReports(ROUTES), layout: layoutOf(spec) };
    },
  };
}

function campaign(id: string, forced?: string[]) {
  const buildRoot = join(ROOT, "build");
  mkdirSync(buildRoot, { recursive: true });
  const campaignRoot = mkdtempSync(join(buildRoot, `c12-${id}-`));
  atomicWriteManifest(
    campaignRoot,
    buildCampaignManifest({
      campaign_id: id,
      source_url: `compiler:${CONFIG.compile_request}`,
      site_slug: CONFIG.site,
      context_signature: CONFIG.context_signature,
    }),
  );
  const pipeline = fakePipeline(campaignRoot);
  const events: string[] = [];
  const make = () =>
    compilerCampaignDeps({
      root: ROOT,
      campaignRoot,
      config: CONFIG,
      pipeline,
      forcedMutations: forced,
      watch: (event) => events.push(event),
    });
  return {
    campaignRoot,
    pipeline,
    events,
    make,
    dispose: () => rmSync(campaignRoot, { recursive: true, force: true }),
  };
}

void test("catalog: each finding class steps an existing enum field, generic over any spec", () => {
  assert.deepEqual(
    mutationsFor("vertical-gap-excess").map((m) => m.id),
    ["rhythm-step-down", "gutter-step-down"],
  );
  assert.deepEqual(
    mutationsFor("font-not-shipped"),
    [],
    "fonts are a TEMPLATE fix, never a presentation one",
  );
  const down = mutationById("rhythm-step-down").apply(QAP_SPEC);
  assert.ok(down);
  assert.ok(down.changed.includes("visual_system.space.default_rhythm"));
  assert.equal(
    down.spec.visual_system &&
      (down.spec.visual_system as never as { space: { default_rhythm: string } }).space
        .default_rhythm,
    "normal",
  );
  assert.equal(
    (QAP_SPEC as { visual_system: { space: { default_rhythm: string } } }).visual_system.space
      .default_rhythm,
    "chapter",
    "the source spec is never mutated in place",
  );
  const tight = { visual_system: { space: { default_rhythm: "tight" } }, routes: [] };
  assert.equal(mutationById("rhythm-step-down").apply(tight), null, "a bound is not crossed");
  const hidden = mutationById("narrow-hide-current-route").apply(QAP_SPEC);
  assert.deepEqual(hidden?.changed, ["navigation.narrow.show_current_route"]);
  assert.equal(mutationById("narrow-hide-current-route").apply(hidden?.spec ?? {}), null);
  assert.equal(
    mutationsFor("vertical-gap-excess").some((m) => m.id === "rhythm-step-up"),
    false,
  );
});

void test("mapper: unmeasured dimensions are INCONCLUSIVE; verdicts compare finding counts", () => {
  const observe = (
    id: string,
    spec: Record<string, unknown>,
    ranLayout = true,
  ): CandidateObservation =>
    observeCandidate({
      candidate_id: id,
      expected: { routes: ROUTES },
      ...completeReports(ROUTES),
      layout: ranLayout ? layoutOf(spec) : null,
      siteQuality: null,
    });
  const c0 = observe("C0", QAP_SPEC);
  const c1 = observe("C1", mutationById("narrow-hide-current-route").apply(QAP_SPEC)?.spec ?? {});
  const results = dimensionResultsFor({
    campaign_id: "t",
    current: c1,
    baseline: c0,
    champion: null,
  });
  const by = (dimension: string) => results.find((result) => result.dimension === dimension);
  assert.equal(results.length, 24);
  assert.equal(by("responsive.navigation")?.status, "INCONCLUSIVE", "site-quality did not run");
  assert.equal(by("visual.coherence")?.status, "FAIL");
  assert.equal(by("visual.coherence")?.verdict_vs_baseline, "NON_REGRESSED");
  assert.equal(by("seo.metadata")?.status, "INCONCLUSIVE", "titles and descriptions unread");
  assert.equal(by("seo.internal_links")?.status, "PASS");
  assert.equal(by("conversion.trust_visibility")?.inconclusive_reason, "person");
  const noLayout = observe("C2", QAP_SPEC, false);
  const blind = dimensionResultsFor({
    campaign_id: "t",
    current: noLayout,
    baseline: c0,
    champion: null,
  });
  assert.equal(
    blind.find((result) => result.dimension === "visual.spacing")?.status,
    "INCONCLUSIVE",
  );
  const baseline = dimensionResultsFor({
    campaign_id: "t",
    current: c0,
    baseline: c0,
    champion: c0,
  });
  assert.equal(baseline.find((r) => r.dimension === "visual.spacing")?.verdict_vs_baseline, null);
});

void test("mapper: with the same number of findings, a materially larger overrun regresses", () => {
  const withGap = (id: string, secondTop: number): CandidateObservation => {
    const model: LayoutModel = {
      route: "/",
      viewport: { name: "mobile", width: 390, height: 844 },
      textBoxes: [],
      decorations: [],
      labels: [],
      marks: [],
      bands: [
        { top: 1000, bottom: 1100, section: 1 },
        { top: secondTop, bottom: secondTop + 100, section: 2 },
      ],
      fonts: [],
      fontFaces: [],
    };
    return observeCandidate({
      candidate_id: id,
      expected: { routes: ROUTES },
      ...completeReports(ROUTES),
      layout: layoutReport(ROUTES, [model]),
    });
  };
  // Limit 211 px at 844 px tall: a 400 px gap overruns by 189 px.
  const reference = withGap("C0", 1500);
  const spacing = (current: CandidateObservation) =>
    dimensionResultsFor({ campaign_id: "t", current, baseline: reference, champion: null }).find(
      (result) => result.dimension === "visual.spacing",
    );
  assert.equal(spacing(withGap("C1", 1800))?.verdict_vs_baseline, "REGRESSED");
  assert.equal(spacing(withGap("C2", 1300))?.verdict_vs_baseline, "IMPROVED");
  assert.equal(spacing(withGap("C3", 1505))?.verdict_vs_baseline, "NON_REGRESSED", "below 8 px");
  assert.equal(spacing(withGap("C4", 1200))?.verdict_vs_baseline, "IMPROVED", "no finding left");
  assert.equal(spacing(withGap("C1", 1800))?.measurements.excess_px, 489);
});

void test("loop: fixes the hard gate, then spacing, then reviews the best version with the template-only font finding open", async () => {
  const run = campaign("loop");
  try {
    const deps = run.make();
    const outcome = await runCampaign({
      campaignRoot: run.campaignRoot,
      deps: { ...deps, watch: (e) => run.events.push(e) },
      until: "reviewable",
    });
    deps.settle();
    // C1 already clears every gate; the loop goes on while a useful change is left.
    assert.ok(
      run.events.some((event) =>
        /^REVIEW CHECK C2 \(nothing useful is left to change: .*visual\.coherence.*TEMPLATE/.test(
          event,
        ),
      ),
      run.events.join("\n"),
    );
    assert.equal(outcome.terminal, "REVIEWABLE");
    assert.equal(outcome.campaign.champion?.candidate_id, "C2");
    const review = await deps.reviewPackage("C2");
    assert.deepEqual(
      review.questions.map((question) => question.dimension),
      ["conversion.trust_visibility"],
    );
    assert.deepEqual(
      [...new Set(review.failures.map((finding) => finding.check))],
      ["font-not-shipped"],
    );
    const ledger = JSON.parse(readFileSync(join(run.campaignRoot, "proposals.json"), "utf8"));
    assert.deepEqual(
      ledger.proposals.map((p: { mutation_id: string; settled: string }) => [
        p.mutation_id,
        p.settled,
      ]),
      [
        ["narrow-hide-current-route", "PROMOTED"],
        ["rhythm-step-down", "PROMOTED"],
      ],
    );
    assert.ok(run.events.includes("PROMOTE C1") && run.events.includes("PROMOTE C2"));
    const learnings = JSON.parse(
      readFileSync(join(run.campaignRoot, "campaign-learning.json"), "utf8"),
    );
    assert.equal(learnings.length, 2);
    assert.ok(
      learnings.every((event: { outcome: string }) => event.outcome === "CONFIRMED_FOR_CAMPAIGN"),
    );
    // Each event records what was measured: the parent's status, the candidate's verdict.
    assert.deepEqual(
      learnings.map((event: { before: unknown; after: unknown }) => [event.before, event.after]),
      [
        [{ quality_result: "FAIL" }, { quality_result: "IMPROVED" }],
        [{ quality_result: "FAIL" }, { quality_result: "IMPROVED" }],
      ],
    );
    // C2's spec differs from C0's in exactly the mutated fields and nothing else.
    const c2 = readFileSync(join(run.campaignRoot, "candidates/C2/presentation.yaml"), "utf8");
    assert.doesNotMatch(c2, /chapter/);
    assert.match(c2, /show_current_route: false/);
    const request = parse(
      readFileSync(join(run.campaignRoot, "candidates/C2/compile-request.yaml"), "utf8"),
    );
    const original = parse(readFileSync(join(ROOT, CONFIG.compile_request), "utf8"));
    assert.deepEqual(request.outputs, original.outputs, "outputs are the site's own");
    assert.deepEqual(request.compilation_profile, original.compilation_profile);
    const changedInputs = request.semantic_inputs.filter(
      (input: { digest: string }, i: number) => input.digest !== original.semantic_inputs[i].digest,
    );
    assert.deepEqual(
      changedInputs.map((input: { ref: string }) => input.ref),
      ["website-bot.presentation-spec/quantumaipartners_com.v1"],
    );
  } finally {
    run.dispose();
  }
});

void test("rejection: an operator-named inferior hypothesis is built, measured and rejected", async () => {
  const run = campaign("reject", ["rhythm-step-up"]);
  try {
    const tightened = mutationById("rhythm-step-down").apply(QAP_SPEC);
    assert.ok(tightened);
    const deps = run.make();
    const outcome = await runCampaign({
      campaignRoot: run.campaignRoot,
      deps: { ...deps, watch: (e) => run.events.push(e) },
      until: "reviewable",
      maxCandidates: 1,
    });
    deps.settle();
    assert.equal(outcome.terminal, "EXHAUSTED");
    assert.equal(outcome.campaign.champion, null, "the inferior candidate never became champion");
    assert.ok(run.events.some((event) => event.startsWith("QUALITY improves 0 / regresses 1")));
    assert.ok(
      run.events.some((event) =>
        /^REJECT C1 \(first challenger: .*regressed: visual\.spacing/.test(event),
      ),
      "a rejected first challenger is reported with its reasons",
    );
    const [event] = JSON.parse(
      readFileSync(join(run.campaignRoot, "campaign-learning.json"), "utf8"),
    );
    assert.equal(event.outcome, "REJECTED");
    assert.deepEqual(event.after, { quality_result: "REGRESSED" });
  } finally {
    run.dispose();
  }
});

void test("resume: a failed build is not reused, so a transient failure is built again", async () => {
  const run = campaign("retry-build");
  try {
    const build = run.pipeline.build;
    let failures = 1;
    run.pipeline.build = async (realized, workDir) =>
      failures-- > 0 ? { error: "npm install: registry unreachable" } : build(realized, workDir);
    await assert.rejects(run.make().evaluateCandidate("C0"), /did not build \(build-failed/);
    const second = run.make();
    await second.evaluateCandidate("C0");
    assert.deepEqual(run.pipeline.compiles, ["C0", "C0"], "the failed candidate is realized again");
    assert.deepEqual(second.reused, []);
  } finally {
    run.dispose();
  }
});

void test("resume: a finished candidate is reused, and an interrupted proposal is proposed again unchanged", async () => {
  const run = campaign("resume");
  try {
    const first = run.make();
    await first.evaluateCandidate("C0");
    assert.deepEqual(run.pipeline.compiles, ["C0"]);
    const second = run.make();
    await second.evaluateCandidate("C0");
    assert.deepEqual(run.pipeline.compiles, ["C0"], "C0 is not compiled twice");
    assert.deepEqual(second.reused, ["C0"]);
    const manifest = JSON.parse(
      readFileSync(join(run.campaignRoot, "campaign-manifest.json"), "utf8"),
    );
    const index = await second.evaluateCandidate("C0");
    const failure = await second.selectFailure?.(index);
    assert.ok(failure);
    assert.equal(
      failure.primary_dimension,
      "responsive.navigation",
      "the hard gate is chosen first",
    );
    const planA = await second.proposeMutation({ campaign: manifest, failure, learnings: [] });
    const planB = await run.make().proposeMutation({ campaign: manifest, failure, learnings: [] });
    assert.equal(planA.candidate_id, "C1");
    assert.equal(planB.candidate_id, "C1", "the interrupted round's proposal, not a new one");
    assert.equal(planB.integrity.payload_digest, planA.integrity.payload_digest);
  } finally {
    run.dispose();
  }
});

void test("resume: every candidate, not only C0, is measured again when its inputs are not the recorded ones", async () => {
  const run = campaign("resume-inputs");
  try {
    const first = run.make();
    await runCampaign({
      campaignRoot: run.campaignRoot,
      deps: first,
      until: "reviewable",
      maxCandidates: 1,
    });
    assert.deepEqual(run.pipeline.compiles, ["C0", "C1"]);
    const measured = () => run.pipeline.compiles.splice(0);
    measured();
    await run.make().evaluateCandidate("C1");
    assert.deepEqual(measured(), [], "nothing changed: nothing is built");

    // Another compiler: C1's old measurements are another build's.
    run.pipeline.identity = "fake-compiler@1";
    await run.make().evaluateCandidate("C1");
    assert.deepEqual(measured(), ["C0", "C1"]);

    // Measurements that are not the ones the recorded build wrote.
    const observation = join(run.campaignRoot, "candidates/C1/observation.json");
    writeFileSync(observation, readFileSync(observation, "utf8").replace('"C1"', '"C9"'));
    const index = await run.make().evaluateCandidate("C1");
    assert.deepEqual(measured(), ["C1"]);
    assert.equal(index.candidate_id, "C1");

    // A receipt from before the rules were an input.
    const dir = join(run.campaignRoot, "candidates/C1");
    const receipt = JSON.parse(readFileSync(join(dir, "build-receipt.json"), "utf8"));
    const sha = (text: string | Buffer) =>
      `sha256:${createHash("sha256").update(text).digest("hex")}`;
    receipt.input_digest = sha(
      [receipt.spec_sha256, receipt.request_sha256, run.pipeline.identity].join("\n"),
    );
    writeFileSync(join(dir, "build-receipt.json"), JSON.stringify(receipt));
    await run.make().evaluateCandidate("C1");
    assert.deepEqual(measured(), ["C1"], "the rules version is part of the input digest");
  } finally {
    run.dispose();
  }
});

void test("config: a campaign root outside the repository is refused", () => {
  assert.throws(
    () =>
      compilerCampaignDeps({
        root: ROOT,
        campaignRoot: "/",
        config: CONFIG,
        pipeline: fakePipeline("/"),
      }),
    /must be inside the repository/,
  );
  const bad = join(mkdtempSync(join(ROOT, "build", "c12-cfg-")), "bad.json");
  writeFileSync(bad, JSON.stringify({ schema: "website-bot.site-campaign-config/v1", site: "x" }));
  assert.throws(() => loadSiteCampaignConfig(ROOT, bad), /missing business_name/);
  rmSync(join(bad, ".."), { recursive: true, force: true });
});
