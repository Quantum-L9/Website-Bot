// L9_META: layer=test, role=c11_compiler_run_inputs, status=active, version=1.0.0
//
// D-23 Q3: CompilerRealizationStage compiles a request built from the run's own evidence, so a
// fixture context must carry what a real run would: the DomainSpec file it loaded and the SEO-Bot
// structured content package it accepted. Both are the committed QAP replay inputs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";

export const QAP_SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
const CONTENT = "fixtures/replay-qap/seo-bot/04-structured-content.json";

/** The recorded package as Website-Bot holds it after acceptance: its seal fields plus payload. */
export function qapContentPackage(): NonNullable<BuildContext["structuredContentPackage"]> {
  const recorded = JSON.parse(readFileSync(join(process.cwd(), CONTENT), "utf-8")) as {
    seal: Record<string, unknown>;
    payload: unknown;
  };
  return { ...recorded.seal, payload: recorded.payload } as never;
}

/** A fixture context with the run inputs a compiler-path run has by realization time. */
export function withRunInputs(ctx: BuildContext): BuildContext {
  ctx.domainSpecPath = QAP_SPEC;
  ctx.structuredContentPackage = qapContentPackage();
  return ctx;
}
