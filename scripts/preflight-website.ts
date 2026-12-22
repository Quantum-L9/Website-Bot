// L9_META: layer=cli, role=website_front_door, status=active, version=1.0.0
//
// `make website SPEC=<path> [MODE=local-proof|publish-proof|end-to-end]`
//
// Front door for a real build. Checks, in seconds and before any spend, every
// environmental precondition that past runs only discovered 5–40 minutes in
// (stale SEO-Bot seam key, missing provider keys, unwritable spend ledger,
// exhausted budget, retired model, no browser, unreachable memory, a spec the
// mode cannot build). Prints a PASS/FAIL table with a named fix
// per FAIL. Any FAIL exits non-zero and the pipeline is NOT started. All PASS
// execs scripts/run-pipeline.ts with the same spec and mode, unless
// --preflight-only is given.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { GraphitiMemoryClient } from "@quantum-l9/graphiti-memory-client";
import { chromium } from "playwright";
import { parse } from "yaml";
import { SeoBuildIntelligenceHttpClient } from "../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import type { DomainSpec } from "../src/pipeline/BuildContext.js";
import {
  formatPreflightTable,
  parseWebsiteArgs,
  runWebsitePreflight,
} from "../src/preflight/run.js";
import type { PreflightDeps } from "../src/preflight/types.js";
import {
  readCompileRequest,
  selectCompileRequest,
  unrealizableIntent,
} from "../src/realization/compileRequestSelection.js";
import {
  COMPILER_ROOT_ENV,
  ExecFileProcessRunner,
  readCompilerPin,
  verifyCompilerInstallation,
} from "../src/realization/semanticCompiler.js";
import { inspectImage } from "../src/services/images/ImageInspector.js";
import {
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_DEFAULT_VISION_MODEL,
  DEEPSEEK_PEAK_PRICING,
} from "../src/services/llm.js";
import { hydrateSecretsIfConfigured } from "./lib/hydrate-secrets.mjs";

let args: ReturnType<typeof parseWebsiteArgs>;
try {
  args = parseWebsiteArgs(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`website: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

// Same secret resolution as run-pipeline: .env.local, then Infisical (fail-soft;
// caller env wins). Only provenance metadata is returned, never values.
const hydrated = await hydrateSecretsIfConfigured();

const deps: PreflightDeps = {
  readText: (path) => readFileSync(path, "utf8"),
  exists: (path) => existsSync(path),
  writableError: (path) => {
    try {
      accessSync(path, constants.W_OK);
      return undefined;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code ?? String(error);
    }
  },
  resolvePath: (path) => (isAbsolute(path) ? path : resolve(process.cwd(), path)),
  seoBotPort: (baseUrl, apiKey, timeoutMs) =>
    new SeoBuildIntelligenceHttpClient(baseUrl, apiKey, (input, init) =>
      fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
    ),
  launchBrowser: async () => {
    try {
      const browser = await chromium.launch({ headless: true });
      await browser.close();
      return undefined;
    } catch (error) {
      return (error instanceof Error ? error.message : String(error)).split("\n")[0];
    }
  },
  probeMemory: async (credentials) => {
    try {
      // The client accepts an integer timeout between 100 ms and 120 s.
      const timeoutMs = Math.min(120_000, Math.max(100, Math.round(args.timeoutMs)));
      await new GraphitiMemoryClient({ ...credentials, timeoutMs }).health();
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },
  // The same inspector ImageAssetPlanningStage reads provided images with.
  inspectImage: async (path) => {
    try {
      const { width, height, mimeType } = inspectImage(readFileSync(path));
      return { width, height, mimeType };
    } catch {
      return undefined;
    }
  },
};

const report = await runWebsitePreflight(
  {
    mode: args.mode,
    specPath: args.specPath,
    env: process.env,
    buildCapUsd: args.buildCapUsd,
    timeoutMs: args.timeoutMs,
    knownDeepSeekModels: Object.keys(DEEPSEEK_PEAK_PRICING),
    defaultDeepSeekModel: DEEPSEEK_DEFAULT_MODEL,
    visionDeepSeekModels: Object.entries(DEEPSEEK_PEAK_PRICING)
      .filter(([, pricing]) => pricing.vision)
      .map(([model]) => model),
    defaultDeepSeekVisionModel: DEEPSEEK_DEFAULT_VISION_MODEL,
    // Same settings SeoBuildIntelligencePreflightStage reads at run time.
    seoBot: {
      url: process.env.SEO_BOT_URL,
      apiKey: process.env.SEO_BOT_API_KEY,
      urlVar: "SEO_BOT_URL",
      keyVar: "SEO_BOT_API_KEY",
    },
    secretSource: {
      bootstrapPresent: hydrated.bootstrap_present,
      sourceMode: hydrated.source_mode,
    },
  },
  deps,
);
console.log(formatPreflightTable(report));
if (!report.ok) process.exit(1);

// Realization has two more preconditions the pipeline would otherwise meet only after the paid
// content stages: a compile request this client's build can realize, and the pinned compiler.
const REQUEST_FLAG = "--compile-request=";
let compileRequest: string;
try {
  const spec = parse(readFileSync(args.specPath, "utf8")) as DomainSpec;
  compileRequest = selectCompileRequest({
    clientId: spec.client_id,
    requested: args.passthrough
      .find((argument) => argument.startsWith(REQUEST_FLAG))
      ?.slice(REQUEST_FLAG.length),
  });
  const reason = unrealizableIntent(spec.build_intent, readCompileRequest(compileRequest));
  if (reason) throw new Error(reason);
  await verifyCompilerInstallation(
    readCompilerPin(process.cwd()),
    process.env[COMPILER_ROOT_ENV],
    new ExecFileProcessRunner(),
  );
} catch (error) {
  console.error(
    `PREFLIGHT FAIL realization: ${error instanceof Error ? error.message : String(error)}; pipeline NOT started, nothing spent.`,
  );
  process.exit(1);
}
console.log(`Compile request: ${compileRequest}`);
if (args.preflightOnly) process.exit(0);

console.log(`Starting pipeline: mode=${args.mode} spec=${args.specPath}`);
const child = spawnSync(
  process.execPath,
  [
    "--import",
    "tsx",
    "scripts/run-pipeline.ts",
    `--mode=${args.mode}`,
    `--spec=${args.specPath}`,
    `${REQUEST_FLAG}${compileRequest}`,
    ...args.passthrough.filter((argument) => !argument.startsWith(REQUEST_FLAG)),
  ],
  { stdio: "inherit", env: process.env },
);
process.exit(child.status ?? 1);
