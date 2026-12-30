// L9_META: layer=cli, role=lead_capture_input_generator, status=active, version=1.0.0
//
// Campaign 11 M4 (R-02): write the committed `website-bot.lead-capture/v1` input of a compile
// request from a DomainSpec envelope. A committed request is a realization template, compiled
// with no network: the contact route and email are checked exactly as a run checks them, but no
// provider is asked for an embedded form and no test submission is made, so a committed document
// never carries a form of either kind.
// A run replaces this input with what it verified (src/realization/runCompileRequest.ts).
//
//   npx tsx scripts/generate-lead-capture.ts --spec semantic/<client>.semantic-spec.yaml \
//     --out semantic/sce-gdr-02/<client>.lead-capture.json [--check] [--verify-form]
//
// --verify-form asks the form's provider for it, as a run does (one GET, nothing submitted). It is for
// a package a person reviews, never for a request that is committed.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import type { BuildContext } from "../src/pipeline/BuildContext.js";
import { type LeadCaptureDocument, leadCaptureDocument } from "../src/realization/leadCapture.js";
import { withLeadForm } from "../src/realization/leadForm.js";
import { LeadEndpointVerificationStage } from "../src/stages/LeadEndpointVerificationStage.js";

/**
 * A run context for a committed request, from a DomainSpec envelope: the checks that need no network
 * run, and none that need it, so no form action and no embedded form is ever verified.
 */
export async function committedContext(
  envelopePath: string,
  verifyForm = false,
): Promise<BuildContext> {
  const envelope = parse(readFileSync(envelopePath, "utf-8")) as {
    body?: BuildContext["domainSpec"];
  };
  if (!envelope.body?.client_id) throw new Error(`${envelopePath}: not a DomainSpec envelope`);
  const domainSpec = withLeadForm(envelope.body);
  const offline = () => Promise.reject(new Error("committed input: no submission is made"));
  const ctx = {
    buildId: "committed",
    clientId: domainSpec.client_id,
    domainSpec,
    dryRun: !verifyForm,
    evidenceStore: { rootDir: "memory://committed" },
  } as unknown as BuildContext;
  await new LeadEndpointVerificationStage(
    verifyForm ? fetch : (offline as never),
    () => new Date(0),
  ).run(ctx);
  return ctx;
}

/** The committed document of a DomainSpec envelope: shape checks only, no submission. */
export async function committedLeadCapture(
  envelopePath: string,
  verifyForm = false,
): Promise<LeadCaptureDocument> {
  return leadCaptureDocument(await committedContext(envelopePath, verifyForm));
}

export const leadCaptureText = (document: LeadCaptureDocument) =>
  `${JSON.stringify(document, null, 2)}\n`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      spec: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean" },
      "verify-form": { type: "boolean" },
    },
  });
  if (!values.spec || !values.out)
    throw new Error("usage: --spec <envelope> --out <json> [--check]");
  const text = leadCaptureText(
    await committedLeadCapture(resolve(values.spec), values["verify-form"]),
  );
  if (values.check) {
    if (readFileSync(resolve(values.out), "utf-8") !== text)
      throw new Error(`${values.out} is stale; regenerate it`);
    console.log(`${values.out}: up to date`);
    return;
  }
  writeFileSync(resolve(values.out), text, "utf-8");
  console.log(`${values.out}: written`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
