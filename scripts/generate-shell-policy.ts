// L9_META: layer=cli, role=shell_policy_input_generator, status=active, version=1.0.0
//
// Campaign 14 PR 2 (R-03): write the committed `website-bot.shell-policy/v1` input of a compile
// request from a DomainSpec envelope. A committed request is compiled with no network and no
// analytics configuration, so its policy declares only what a committed context verifies by shape.
// A run replaces this input with its own (src/realization/runCompileRequest.ts).
//
//   npx tsx scripts/generate-shell-policy.ts --spec semantic/<client>.semantic-spec.yaml \
//     --out semantic/sce-gdr-02/<client>.shell-policy.json [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  type ShellPolicyDocument,
  shellPolicyDocument,
} from "../src/realization/shellPolicyInput.js";
import { committedContext } from "./generate-lead-capture.js";

/** The committed policy of a DomainSpec envelope: no analytics, shape-verified actions only. */
export async function committedShellPolicy(
  envelopePath: string,
  verifyForm = false,
): Promise<ShellPolicyDocument> {
  return shellPolicyDocument(await committedContext(envelopePath, verifyForm), {});
}

export const shellPolicyText = (document: ShellPolicyDocument) =>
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
  const text = shellPolicyText(
    await committedShellPolicy(resolve(values.spec), values["verify-form"]),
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
