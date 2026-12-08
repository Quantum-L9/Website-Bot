// L9_META: layer=test_fixture, role=c11_m1_replay_realization, status=active, version=1.0.0
//
// Campaign 11 lane L8, milestone M1: replay-qualified semantic authoring, end to end.
//
//   recorded provider reply (no spend, D-03)
//     -> DesignIntelligenceStage authoring (real stage, real DeepSeek client, transport replayed)
//     -> admitted presentation spec + l9.semantic-spec/v1 envelope
//     -> compile request: L3's QAP request with the presentation input re-pinned to the authored envelope
//     -> the pinned semantic compiler (config/semantic-compiler.json, verified by L6's
//        verifyCompilerInstallation) under the frozen templates/sce-gdr-02 and compilation profile
//     -> realized tree verified against the compiler's own observations (I03)
//     -> W6 fundamentals: L5's evidence harness (discoverability, rendered site, axe)
//
// Library for tests/unit/c11-authoring.test.ts, and a CLI that writes the committed M1 evidence:
//
//   L9_SEMANTIC_COMPILER_ROOT=<checkout at the pin> \
//     npx tsx tests/fixtures/c11-authoring/m1.ts --evidence docs/campaigns/campaign-11-sce-gdr-02/authoring/m1
//
// Scratch (spec, envelope, request, realized tree) goes under build/c11-m1/ (gitignored); only the
// evidence directory is committed. A compiler refusal is reported as the compiler's typed failure,
// never worked around (D-05, D-18).

import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parse, stringify } from "yaml";
import { type EvidenceSummary, runEvidence, withinRoot } from "../../../scripts/c11/evidence.js";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import {
  COMPILER_ROOT_ENV,
  type CompileOutcome,
  type CompilerInstallation,
  ExecFileProcessRunner,
  readCompilerPin,
  runCompile,
  verifyCompilerInstallation,
  verifyRealizedTree,
} from "../../../src/realization/semanticCompiler.js";
import { createWebsiteFactoryLLM, type LlmTransport } from "../../../src/services/llm.js";
import {
  type AuthoredPresentation,
  authoredPresentationOf,
  DesignIntelligenceStage,
  type PresentationAuthoringInput,
  presentationCompileInput,
} from "../../../src/stages/DesignIntelligenceStage.js";

process.env.L9_MEMORY_MODE ??= "disabled";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const FIXTURES = join(ROOT, "tests", "fixtures", "c11-authoring");
export const SCHEMA_PATH = "schemas/presentation-spec.schema.json";
export const CONTENT_PATH = "fixtures/replay-qap/seo-bot/04-structured-content.json";
export const CLOSURE_PATH = "docs/campaigns/campaign-11-sce-gdr-02/closure/concept-d-closure.yaml";
export const QAP_V1 = "semantic/sce-gdr-02/presentation/quantumaipartners_com.v1.presentation.yaml";
/** L3's frozen QAP compile request: templates, profile, DomainSpec and content pins. */
export const L3_REQUEST = "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml";
export const DOMAIN_SPEC = "semantic/quantumaipartners_com.semantic-spec.yaml";
export const M1_SCRATCH = "build/c11-m1";

export const sha256 = (bytes: Uint8Array | string): string =>
  createHash("sha256").update(bytes).digest("hex");
export const readBytes = (path: string): Buffer => readFileSync(join(ROOT, path));

/** Pinned authoring inputs for QAP, read from the committed artifacts. */
export function qapInput(
  over: Partial<PresentationAuthoringInput> = {},
): PresentationAuthoringInput {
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
    specPath: `${M1_SCRATCH}/quantumaipartners_com.authored-replay.presentation.yaml`,
    ...over,
  };
}

export interface Replay {
  transport: LlmTransport;
  requests: Array<Record<string, unknown>>;
}

/** Replays recorded provider replies, in order, through the client's transport seam. */
export function replay(...fixtures: string[]): Replay {
  const requests: Array<Record<string, unknown>> = [];
  const transport: LlmTransport = async (_url, init) => {
    requests.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const fixture = fixtures[requests.length - 1];
    if (!fixture) throw new Error(`unexpected provider call #${requests.length}`);
    return new Response(readFileSync(join(FIXTURES, fixture)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { transport, requests };
}

export function makeCtx(transport: LlmTransport): BuildContext {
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
      // call is the authoring call.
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

/** Authors through the real stage from one recorded reply; throws the stage's typed failure. */
export async function authorFromRecording(fixture: string): Promise<AuthoredPresentation> {
  const ctx = makeCtx(replay(fixture).transport);
  await new DesignIntelligenceStage({ presentationAuthoring: qapInput() }).run(ctx);
  const authored = authoredPresentationOf(ctx);
  if (!authored) throw new Error("the stage recorded no authored presentation");
  return authored;
}

/** Every string equal to `from`, anywhere in `value`, replaced by `to`. */
function replaceRef(value: unknown, from: string, to: string): unknown {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map((item) => replaceRef(item, from, to));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceRef(item, from, to)]),
    );
  return value;
}

/**
 * L3's frozen QAP request with exactly one change: the presentation input is the authored
 * envelope (ref, path, revision, digest), and every $select that named the old presentation
 * ref names the authored one. Templates, profile, DomainSpec and content pins are unchanged.
 */
export function authoredCompileRequest(
  authored: AuthoredPresentation,
  envelopePath: string,
  outputRoot: string,
): Record<string, unknown> {
  const base = parse(readBytes(L3_REQUEST).toString("utf-8")) as {
    semantic_inputs: Array<{ ref: string }>;
  } & Record<string, unknown>;
  const previous = base.semantic_inputs.filter((input) =>
    input.ref.startsWith("website-bot.presentation-spec/"),
  );
  if (previous.length !== 1)
    throw new Error(`${L3_REQUEST} must pin exactly one presentation input`);
  const input = presentationCompileInput(authored, envelopePath);
  const swapped = replaceRef(base, previous[0]?.ref ?? "", input.ref) as typeof base;
  return {
    ...swapped,
    semantic_inputs: swapped.semantic_inputs.map((entry) =>
      entry.ref === input.ref ? input : entry,
    ),
    output_root: outputRoot,
  };
}

export interface M1Realization {
  authored: AuthoredPresentation;
  envelopePath: string;
  requestPath: string;
  outputRoot: string;
  resultPath: string;
  installation: CompilerInstallation;
  outcome: CompileOutcome;
}

/** Writes the authored artifacts under `scratch`, then compiles them with the pinned compiler. */
export async function realizeAuthored(
  authored: AuthoredPresentation,
  scratch: string,
  compilerRoot: string | undefined,
): Promise<M1Realization> {
  const dir = join(ROOT, scratch);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const specPath = `${scratch}/${authored.specId}.presentation.yaml`;
  const envelopePath = `${scratch}/${authored.specId}.semantic-spec.yaml`;
  writeFileSync(join(ROOT, specPath), authored.specBytes);
  writeFileSync(join(ROOT, envelopePath), authored.envelope);
  const outputRoot = `${scratch}/realized`;
  const requestPath = `${scratch}/${authored.specId}.compile-request.yaml`;
  writeFileSync(
    join(ROOT, requestPath),
    stringify(authoredCompileRequest(authored, envelopePath, outputRoot), { lineWidth: 0 }),
  );
  const pin = readCompilerPin(ROOT);
  const runner = new ExecFileProcessRunner();
  const installation = await verifyCompilerInstallation(pin, compilerRoot, runner);
  const outcome = await runCompile(installation, pin, requestPath, ROOT, runner);
  const resultPath = `${outputRoot}.compile-result.yaml`;
  // The compiler prints one trailing blank line; strip it as L6's qualify-compiler.sh does
  // (sed '${/^$/d}'), so the recorded result is the document and nothing else.
  writeFileSync(join(ROOT, resultPath), outcome.stdout.replace(/\n\n$/, "\n"));
  if (outcome.status === "succeeded") verifyRealizedTree(join(ROOT, outputRoot), outcome.result);
  return { authored, envelopePath, requestPath, outputRoot, resultPath, installation, outcome };
}

/** Where M1 evidence may be written: the lane's authoring evidence, or the gitignored scratch. */
const EVIDENCE_ROOTS = ["docs/campaigns/campaign-11-sce-gdr-02/authoring", M1_SCRATCH] as const;

/**
 * The absolute evidence directory for a requested path, confined to the repository (L5's
 * withinRoot) and to EVIDENCE_ROOTS. Anything else, including a traversal, is refused.
 */
export function confinedEvidenceDir(requested: string): string {
  const absolute = withinRoot(ROOT, requested, "--evidence");
  const rel = relative(ROOT, absolute).replaceAll("\\", "/");
  if (!EVIDENCE_ROOTS.some((root) => rel === root || rel.startsWith(`${root}/`)))
    throw new Error(`--evidence must be under ${EVIDENCE_ROOTS.join(" or ")}; got ${requested}`);
  return absolute;
}

export interface M1Receipt {
  schema: "website-bot.c11-m1-receipt/v1";
  status: "PASS" | "FAIL";
  recorded_reply: { path: string; sha256: string; provenance: "constructed" };
  authored: { spec_id: string; spec_sha256: string; envelope_sha256: string; revision: string };
  compile_request: { sha256: string; presentation_input: Record<string, unknown> };
  compiler: { repository: string; sha: string; version: string; executable_digest: string };
  compile:
    | { status: "succeeded"; output_digest: string; receipt_digest: string; files: number }
    | { status: "refused"; typed_failure: string; failing_pass_ref?: string };
  w6?: { status: EvidenceSummary["status"]; gates: EvidenceSummary["gates"]; lab_vitals: string };
}

/** M1 end to end: author from the recording, compile at the pin, then W6 when it compiled. */
export async function runM1(options: {
  compilerRoot: string | undefined;
  evidenceDir?: string;
  fixture?: string;
}): Promise<M1Receipt> {
  const fixture = options.fixture ?? "valid.response.json";
  const evidenceDir = confinedEvidenceDir(options.evidenceDir ?? `${M1_SCRATCH}/w6`);
  const authored = await authorFromRecording(fixture);
  const realization = await realizeAuthored(authored, M1_SCRATCH, options.compilerRoot);
  const { outcome, installation } = realization;
  const requestBytes = readBytes(realization.requestPath);
  const receipt: M1Receipt = {
    schema: "website-bot.c11-m1-receipt/v1",
    status: "FAIL",
    recorded_reply: {
      path: relative(ROOT, join(FIXTURES, fixture)),
      sha256: `sha256:${sha256(readFileSync(join(FIXTURES, fixture)))}`,
      provenance: "constructed",
    },
    authored: {
      spec_id: authored.specId,
      spec_sha256: `sha256:${authored.specSha256}`,
      envelope_sha256: `sha256:${authored.envelopeSha256}`,
      revision: authored.revision,
    },
    compile_request: {
      sha256: `sha256:${sha256(requestBytes)}`,
      presentation_input: presentationCompileInput(authored, realization.envelopePath),
    },
    compiler: {
      repository: installation.repository,
      sha: installation.sha,
      version: installation.version,
      executable_digest: installation.executableDigest,
    },
    compile:
      outcome.status === "succeeded"
        ? {
            status: "succeeded",
            output_digest: outcome.result.provenance.output_digest,
            receipt_digest: outcome.result.receipt.receipt_digest,
            files: outcome.result.provenance.target_observation.observations.length,
          }
        : {
            status: "refused",
            typed_failure: outcome.failure.typed_failure,
            failing_pass_ref: outcome.failure.failing_pass_ref,
          },
  };
  if (outcome.status === "succeeded") {
    const summary = await runEvidence({
      site: "c11-m1-quantumaipartners_com-authored-replay",
      outDir: evidenceDir,
      realized: join(ROOT, realization.outputRoot),
      semanticSpec: join(ROOT, DOMAIN_SPEC),
      label: "M1: compiled from a replayed authored presentation spec (lab evidence)",
    });
    receipt.w6 = { status: summary.status, gates: summary.gates, lab_vitals: summary.lab_vitals };
    receipt.status = summary.status === "PASS" ? "PASS" : "FAIL";
  }
  mkdirSync(evidenceDir, { recursive: true });
  for (const path of [realization.requestPath, realization.envelopePath, realization.resultPath])
    cpSync(join(ROOT, path), join(evidenceDir, path.split("/").pop() ?? path));
  writeFileSync(join(evidenceDir, "m1-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  const { values } = parseArgs({ options: { evidence: { type: "string" } } });
  const receipt = await runM1({
    compilerRoot: process.env[COMPILER_ROOT_ENV],
    evidenceDir: values.evidence,
  });
  console.log(JSON.stringify(receipt, null, 2));
  process.exitCode = receipt.status === "PASS" ? 0 : 1;
}
