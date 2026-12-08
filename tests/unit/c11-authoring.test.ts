// L9_META: layer=test, role=c11_semantic_authoring, status=active, version=1.0.0
//
// Campaign 11 (SCE-GDR-02) lane L8, milestone M1: schema-constrained semantic
// authoring through the real DesignIntelligenceStage and the real DeepSeek client
// (ADR-0020). Recorded, real-shaped provider replies are replayed through the
// client's transport seam: no network, no spend (D-03). A valid reply becomes a
// schema-valid spec whose envelope digest is pinned as a compile input; every
// invalid reply fails closed with a typed failure and yields no compile input.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { validatePresentationSpec } from "../../scripts/generate-presentation-envelope.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { createWebsiteFactoryLLM, type LlmTransport } from "../../src/services/llm.js";
import {
  type AuthoringFailureClass,
  authoredPresentationOf,
  authorPresentationSpec,
  DesignIntelligenceStage,
  PRESENTATION_AUTHORING_CONTRACT,
  type PresentationAuthoringInput,
  presentationCompileInput,
} from "../../src/stages/DesignIntelligenceStage.js";

process.env.L9_MEMORY_MODE ??= "disabled";

const ROOT = join(import.meta.dirname, "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "c11-authoring");
const SCHEMA_PATH = "schemas/presentation-spec.schema.json";
const CONTENT_PATH = "fixtures/replay-qap/seo-bot/04-structured-content.json";
const CLOSURE_PATH = "docs/campaigns/campaign-11-sce-gdr-02/closure/concept-d-closure.yaml";
const QAP_V1 = "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml";

const sha256 = (bytes: Uint8Array | string): string =>
  createHash("sha256").update(bytes).digest("hex");
const readBytes = (path: string): Buffer => readFileSync(join(ROOT, path));

/** Pinned authoring inputs for QAP, read from the committed artifacts. */
function qapInput(over: Partial<PresentationAuthoringInput> = {}): PresentationAuthoringInput {
  const content = JSON.parse(readBytes(CONTENT_PATH).toString("utf-8")) as {
    payload: {
      routes: Array<{
        route_id: string;
        sections: Array<{ section_id: string }>;
        faqs?: unknown[];
      }>;
    };
  };
  const qap = parse(readBytes(QAP_V1).toString("utf-8")) as {
    domain_spec: { ref: string; revision: string };
  };
  return {
    clientId: "quantumaipartners_com",
    variant: "authored-replay",
    domainSpec: qap.domain_spec,
    contentPackage: {
      ref: "seo-bot.structured-content-package/quantumaipartners_com",
      path: CONTENT_PATH,
      sha256: sha256(readBytes(CONTENT_PATH)),
      routes: content.payload.routes.map((route) => ({
        route: route.route_id,
        // The schema addresses a route's FAQ list as the section id `faqs`.
        section_ids: [
          ...route.sections.map((section) => section.section_id),
          ...((route.faqs?.length ?? 0) > 0 ? ["faqs"] : []),
        ],
      })),
    },
    designReferences: [
      {
        ref: "website-bot.concept-d-closure/c11-l1",
        sha256: sha256(readBytes(CLOSURE_PATH)),
        summary: [
          "dark atmospheric grounds with one luminous accent",
          "display headings carry the story; statements break the rhythm",
        ],
      },
    ],
    schemaBytes: readBytes(SCHEMA_PATH),
    specPath:
      "semantic/sce-gdr-02/presentation/authored/quantumaipartners_com.authored-replay.presentation.yaml",
    ...over,
  };
}

interface Replay {
  transport: LlmTransport;
  requests: Array<Record<string, unknown>>;
}

/** Replays recorded provider replies, in order, through the client's transport seam. */
function replay(...fixtures: string[]): Replay {
  const requests: Array<Record<string, unknown>> = [];
  const transport: LlmTransport = async (_url, init) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const fixture = fixtures[requests.length - 1];
    assert.ok(fixture, `unexpected provider call #${requests.length}`);
    return new Response(readFileSync(join(FIXTURES, fixture)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { transport, requests };
}

function makeCtx(transport: LlmTransport): BuildContext {
  return {
    buildId: "c11-l8-replay",
    clientId: "quantumaipartners_com",
    buildIntent: "COPY",
    dryRun: false,
    outputDir: mkdtempSync(join(tmpdir(), "c11-l8-")),
    domainSpec: {
      business_name: "Quantum AI Partners",
      vertical: "b2b_consulting",
      geography: { primary_state: "NY" },
      // Resolved design: the token path makes no model call, so every provider
      // call in these tests is the authoring call.
      design: {
        status: "resolved",
        palette: { primary: "#A56BFA", secondary: "#7C44D6" },
        fonts: { font_heading: "Inter", font_body: "Inter" },
      },
    },
    llm: createWebsiteFactoryLLM("quantumaipartners_com", {
      env: { DEEPSEEK_API_KEY: "replay-no-spend" } as NodeJS.ProcessEnv,
      transport,
    }),
  } as unknown as BuildContext;
}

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
