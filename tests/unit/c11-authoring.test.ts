// L9_META: layer=test, role=c11_semantic_authoring, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L8, milestone M1: schema-constrained semantic
// authoring through the real DesignIntelligenceStage and the real DeepSeek client
// (ADR-0020). Recorded, real-shaped provider replies are replayed through the
// client's transport seam: no network, no spend (D-03). A valid reply becomes a
// schema-valid spec whose envelope digest is pinned as a compile input; every
// invalid reply fails closed with a typed failure and yields no compile input.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  type AuthoringFailureClass,
  authoredPresentationOf,
  authorPresentationSpec,
  DesignIntelligenceStage,
  PRESENTATION_AUTHORING_CONTRACT,
  presentationCompileInput,
} from "../../src/stages/DesignIntelligenceStage.js";

import {
  authoredCompileRequest,
  CONTENT_PATH,
  confinedEvidenceDir,
  makeCtx,
  qapInput,
  readBytes,
  replay,
  SCHEMA_PATH,
  sha256,
} from "../fixtures/c11-authoring/m1.js";

const failsWith =
  (failureClass: AuthoringFailureClass) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof BuildError, "a typed BuildError");
    assert.equal(error.code, "DESIGN_REASONING_FAILED");
    assert.equal(error.recoverable, false);
    assert.equal(error.context?.failure_class, failureClass);
    assert.equal(error.context?.contract, PRESENTATION_AUTHORING_CONTRACT);
    return true;
  };

test("C11-L8-1: a valid recorded reply becomes a schema-valid presentation spec", async () => {
  const { transport, requests } = replay("valid.response.json");
  const ctx = makeCtx(transport);
  const authored = await authorPresentationSpec(ctx, qapInput());

  assert.equal(requests.length, 1, "exactly one provider call: no retry, no escalation");
  // Spend is attributed to the stage that authored (retained economics obligation).
  const usage = ctx.llm.flushUsage();
  assert.deepEqual(
    usage.map((u) => [u.stage, u.taskType, u.status]),
    [["design-intelligence", "strategic_reasoning", "success"]],
  );
  assert.equal(authored.specId, "quantumaipartners_com.authored-replay");
  const schema = JSON.parse(readBytes(SCHEMA_PATH).toString("utf-8"));
  assert.deepEqual(
    validatePresentationSpec(parse(Buffer.from(authored.specBytes).toString("utf-8")), schema),
    [],
  );
  assert.equal(authored.revision, `sha256:${sha256(authored.specBytes)}`);
  const envelope = parse(authored.envelope) as {
    schema: string;
    revision: string;
    provenance: { source: { path: string; sha256: string }; body_schema: { sha256: string } };
  };
  assert.equal(envelope.schema, "l9.semantic-spec/v1");
  assert.equal(envelope.revision, authored.revision);
  assert.equal(envelope.provenance.source.path, qapInput().specPath);
  assert.equal(envelope.provenance.body_schema.sha256, sha256(readBytes(SCHEMA_PATH)));
  assert.equal(authored.inputs.contentPackage.sha256, sha256(readBytes(CONTENT_PATH)));
});

test("C11-L8-2: the authoring request carries the pinned inputs and asks for semantics only", async () => {
  const { transport, requests } = replay("valid.response.json");
  await authorPresentationSpec(makeCtx(transport), qapInput());
  const body = requests[0] as {
    messages: Array<{ role: string; content: string }>;
    thinking: { type: string };
  };
  const system = body.messages.find((m) => m.role === "system")?.content ?? "";
  const user = JSON.parse(body.messages.find((m) => m.role === "user")?.content ?? "{}") as Record<
    string,
    unknown
  >;
  assert.match(system, /website-bot\.presentation-spec\/v1/);
  assert.match(system, /Never write copy/);
  // E8: no prompt asks for site code; the request never names an implementation language.
  assert.doesNotMatch(
    `${system}\n${JSON.stringify(user)}`,
    /\b(astro|html|css|javascript|jsx|tsx)\b/i,
  );
  assert.equal(user.contract, PRESENTATION_AUTHORING_CONTRACT);
  assert.equal(user.spec_id, "quantumaipartners_com.authored-replay");
  assert.deepEqual(user.domain_spec, qapInput().domainSpec);
  assert.equal(
    (user.content_package as { sha256: string }).sha256,
    sha256(readBytes(CONTENT_PATH)),
  );
  assert.ok(user.presentation_spec_schema, "the closed schema is in the request");
  assert.equal(body.thinking.type, "enabled");
});

test("C11-L8-3: the stage authors when selected and the spec bytes trace to the compile input", async () => {
  const { transport, requests } = replay("valid.response.json");
  const ctx = makeCtx(transport);
  await new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx);
  assert.equal(requests.length, 1);
  const authored = authoredPresentationOf(ctx);
  assert.ok(authored, "the stage recorded its authored presentation");

  // Publish exactly what the stage produced, then pin it as a compile input.
  const dir = mkdtempSync(join(tmpdir(), "c11-l8-publish-"));
  const specFile = join(dir, "spec.presentation.yaml");
  const envelopeFile = join(dir, "spec.semantic-spec.yaml");
  writeFileSync(specFile, authored.specBytes);
  writeFileSync(envelopeFile, authored.envelope);
  const input = presentationCompileInput(authored, "authored/spec.semantic-spec.yaml");
  assert.equal(input.ref, "website-bot.presentation-spec/quantumaipartners_com.authored-replay");
  assert.equal(input.digest, `sha256:${sha256(readFileSync(envelopeFile))}`);
  assert.equal(input.revision, `sha256:${sha256(readFileSync(specFile))}`);
});

test("C11-L8-4: authoring is off by default and makes no provider call", async () => {
  const { transport, requests } = replay();
  const ctx = makeCtx(transport);
  await new DesignIntelligenceStage().run(ctx);
  assert.equal(requests.length, 0);
  assert.equal(authoredPresentationOf(ctx), undefined);
});

const REFUSALS: Array<[string, AuthoringFailureClass]> = [
  ["malformed.response.json", "malformed"],
  ["opaque-code.response.json", "opaque_code"],
  ["schema-violation.response.json", "schema_violation"],
  ["truncated.response.json", "truncated"],
  ["identity-mismatch.response.json", "identity_mismatch"],
  ["unknown-content.response.json", "unknown_content_reference"],
  // Audit L8-P1: own prototype-reaching keys, top-level and nested, from JSON.parse.
  ["prototype-key.response.json", "schema_violation"],
  ["nested-prototype-key.response.json", "schema_violation"],
];

for (const [fixture, failureClass] of REFUSALS) {
  test(`C11-L8-5: ${fixture} fails closed as ${failureClass}, with no compile input`, async () => {
    const { transport, requests } = replay(fixture);
    const ctx = makeCtx(transport);
    await assert.rejects(
      new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx),
      failsWith(failureClass),
    );
    assert.equal(requests.length, 1, "no repair call, no retry, no escalation");
    assert.equal(authoredPresentationOf(ctx), undefined, "no spec, so no compile request");
  });
}

test("C11-L8-6: the revision loop maps findings to a targeted spec edit", async () => {
  const first = replay("valid.response.json");
  const prior = await authorPresentationSpec(makeCtx(first.transport), qapInput());
  const findings = [
    {
      source: "axe" as const,
      route: "/how-it-works",
      finding: "first section line length exceeds the readable measure on narrow viewports",
    },
  ];
  const second = replay("revision.response.json");
  const revised = await authorPresentationSpec(
    makeCtx(second.transport),
    qapInput({
      variant: "authored-replay-r1",
      specPath:
        "semantic/sce-gdr-02/presentation/authored/quantumaipartners_com.authored-replay-r1.presentation.yaml",
      revision: { prior: prior.spec, findings },
    }),
  );
  const messages = (second.requests[0]?.messages ?? []) as Array<{ role: string; content: string }>;
  const request = JSON.parse(messages.find((m) => m.role === "user")?.content ?? "{}") as {
    revision: { prior_spec: { spec_id: string }; findings: unknown };
  };
  assert.equal(request.revision.prior_spec.spec_id, prior.specId);
  assert.deepEqual(request.revision.findings, findings);
  assert.equal(revised.inputs.revisedFrom, prior.specId);
  assert.notEqual(revised.revision, prior.revision, "a revision yields new spec bytes");
  const routes = (spec: Record<string, unknown>) =>
    spec.routes as Array<{ route: string; sections: Array<{ hierarchy: { measure?: string } }> }>;
  const howItWorks = (spec: Record<string, unknown>) =>
    routes(spec).find((r) => r.route === "/how-it-works")?.sections[0]?.hierarchy.measure;
  assert.equal(howItWorks(revised.spec), "narrow");
  assert.equal(howItWorks(prior.spec), "normal");
});

test("C11-L8-7: the contract names every failure class the stage can raise", () => {
  const contract = JSON.parse(
    readBytes("contracts/presentation_authoring_contract.json").toString("utf-8"),
  ) as {
    contract: string;
    failure: { classes: string[]; code: string };
  };
  assert.equal(contract.contract, PRESENTATION_AUTHORING_CONTRACT);
  assert.equal(contract.failure.code, "DESIGN_REASONING_FAILED");
  const raised = new Set<string>(["provider_failure", ...REFUSALS.map(([, c]) => c)]);
  assert.deepEqual(new Set(contract.failure.classes), raised);
});

// ── M1: the authored spec compiled at the pin, then W6 ─────────────────────────────────────
// The committed evidence is written by `tests/fixtures/c11-authoring/m1.ts` with the pinned
// compiler (config/semantic-compiler.json). These tests bind that evidence to the current code;
// they never turn a stored receipt into a pass (I09, E15).

const M1_DIR = "docs/campaigns/campaign-11-sce-gdr-02/authoring/m1";
const m1Receipt = () =>
  JSON.parse(readBytes(`${M1_DIR}/m1-receipt.json`).toString("utf-8")) as {
    status: string;
    authored: { spec_sha256: string; envelope_sha256: string; revision: string };
    compile_request: { sha256: string; presentation_input: { path: string; digest: string } };
    compiler: { sha: string; executable_digest: string };
    compile: { status: string; output_digest?: string };
    w6?: { status: string; gates: Record<string, string> };
  };

test("C11-L8-8: the committed M1 evidence is bound to what the stage authors now", async () => {
  const receipt = m1Receipt();
  const { transport } = replay("valid.response.json");
  const ctx = makeCtx(transport);
  await new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx);
  const authored = authoredPresentationOf(ctx);
  assert.ok(authored);
  assert.equal(receipt.authored.spec_sha256, `sha256:${sha256(authored.specBytes)}`);
  assert.equal(receipt.authored.envelope_sha256, `sha256:${sha256(authored.envelope)}`);
  // The committed envelope and request are exactly what this code produces.
  const envelopeName = `${authored.specId}.semantic-spec.yaml`;
  assert.equal(readBytes(`${M1_DIR}/${envelopeName}`).toString("utf-8"), authored.envelope);
  const request = authoredCompileRequest(
    authored,
    receipt.compile_request.presentation_input.path,
    "build/c11-m1/realized",
  );
  const committedRequest = parse(
    readBytes(`${M1_DIR}/${authored.specId}.compile-request.yaml`).toString("utf-8"),
  );
  assert.deepEqual(committedRequest, request);
  assert.equal(
    receipt.compile_request.sha256,
    `sha256:${sha256(readBytes(`${M1_DIR}/${authored.specId}.compile-request.yaml`))}`,
  );
  // Only the presentation input differs from L3's frozen request: same templates, profile, inputs.
  const l3 = parse(
    readBytes("semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml").toString(
      "utf-8",
    ),
  ) as {
    compilation_profile: unknown;
    semantic_spec: unknown;
    outputs: Array<{ template?: unknown }>;
  };
  const mine = request as typeof l3;
  assert.deepEqual(mine.compilation_profile, l3.compilation_profile);
  assert.deepEqual(mine.semantic_spec, l3.semantic_spec);
  assert.deepEqual(
    mine.outputs.map((o) => o.template),
    l3.outputs.map((o) => o.template),
  );
  // The compiler that ran is the pin, and the receipt never claims more than W6 shows.
  const pin = JSON.parse(readBytes("config/semantic-compiler.json").toString("utf-8")) as {
    sha: string;
    package_digest: string;
  };
  assert.equal(receipt.compiler.sha, pin.sha);
  assert.equal(receipt.compiler.executable_digest, pin.package_digest);
  assert.equal(receipt.compile.status, "succeeded");
  assert.equal(receipt.status, receipt.w6?.status === "PASS" ? "PASS" : "FAIL");
});

const compilerRoot = process.env.L9_SEMANTIC_COMPILER_ROOT;
test("C11-L8-9: a fresh compile of the authored spec at the pin reproduces the recorded output", {
  skip:
    compilerRoot && existsSync(compilerRoot)
      ? false
      : "NOT_RUN: set L9_SEMANTIC_COMPILER_ROOT to a compiler checkout at config/semantic-compiler.json's sha",
  timeout: 600_000,
}, async () => {
  const { realizeAuthored, authorFromRecording } = await import("../fixtures/c11-authoring/m1.js");
  const authored = await authorFromRecording("valid.response.json");
  const realization = await realizeAuthored(authored, "build/c11-m1-test", compilerRoot);
  assert.equal(realization.outcome.status, "succeeded", realization.outcome.stdout.slice(0, 800));
  if (realization.outcome.status === "succeeded")
    assert.equal(
      realization.outcome.result.provenance.output_digest,
      m1Receipt().compile.output_digest,
    );
});

test("C11-L8-10: the M1 runner writes evidence only under its declared roots", () => {
  for (const bad of [
    "../outside",
    "/tmp/m1",
    "docs/campaigns/campaign-11-sce-gdr-02/authoring/../evidence",
    "src/stages",
  ])
    assert.throws(() => confinedEvidenceDir(bad), /--evidence/, bad);
  assert.match(
    confinedEvidenceDir("docs/campaigns/campaign-11-sce-gdr-02/authoring/m1"),
    /authoring\/m1$/,
  );
  assert.match(confinedEvidenceDir("build/c11-m1/w6"), /build\/c11-m1\/w6$/);
});
