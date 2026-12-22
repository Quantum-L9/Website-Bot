// L9_META: layer=script, role=compile_request_selection_cli, status=active, version=1.0.0
//
// Prints the compile request a client's build uses (src/realization/compileRequestSelection.ts),
// for the workflows and shell scripts that start one:
//
//   tsx scripts/select-compile-request.ts --spec=<domain-spec> [--compile-request=<path>]
//
// A client without a compile request, a request for another client, or an intent the request
// cannot realize exits 1 with the reason on stderr, before anything is provisioned or paid for.
// With GITHUB_ENV set it also exports COMPILE_REQUEST and SPEC_CLIENT_ID to the later steps.
import { appendFileSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { parseBuildIntent } from "../src/pipeline/BuildIntent.js";
import { validateDomainSpec } from "../src/pipeline/validateDomainSpec.js";
import {
  readCompileRequest,
  selectCompileRequest,
  unrealizableIntent,
} from "../src/realization/compileRequestSelection.js";

const argValue = (name: string): string | undefined =>
  process.argv
    .slice(2)
    .find((argument) => argument.startsWith(`--${name}=`))
    ?.slice(name.length + 3);

try {
  const specPath = argValue("spec");
  if (!specPath) throw new Error("--spec=<domain-spec> is required");
  const spec = validateDomainSpec(parse(readFileSync(specPath, "utf-8")), specPath);
  const path = selectCompileRequest({
    clientId: spec.client_id,
    requested: argValue("compile-request"),
  });
  const reason = unrealizableIntent(parseBuildIntent(spec.build_intent), readCompileRequest(path));
  if (reason) throw new Error(reason);
  if (/[\r\n]/.test(path)) throw new Error("compile request path holds a line break");
  if (process.env.GITHUB_ENV)
    appendFileSync(
      process.env.GITHUB_ENV,
      `COMPILE_REQUEST=${path}\nSPEC_CLIENT_ID=${spec.client_id}\n`,
    );
  console.log(path);
} catch (error) {
  console.error(
    `compile request refused: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
