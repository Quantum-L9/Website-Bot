// L9_META: layer=script, role=live_local_proof_args, status=active, version=1.0.0
//
// Pure argument parsing and refusals for the live local-proof harness
// (scripts/acceptance/live-local-proof/run.ts). No I/O here: run.ts passes the
// argument list, the environment and the spec text, and acts on the result.

import { parse as parseYaml } from "yaml";

export const QAP_SPEC = "inputs/quantum_ai_partners/domain_spec.normalized.yaml";
/** Default cap; also LLM_BUILD_BUDGET_USD's default in src/services/llm.ts. */
export const DEFAULT_CAP_USD = 10;
export const DEFAULT_LLM_BUDGET_USD = 10;
/** Upper bound on builds per invocation (decision D9 allows at most 10 live runs). */
export const MAX_RUNS = 10;

/** The six bootstrap variables, by name only. */
export const BOOTSTRAP_VARIABLES = [
  "WEBSITE_BOT_INFISICAL_CLIENT_ID",
  "WEBSITE_BOT_INFISICAL_CLIENT_SECRET",
  "WEBSITE_BOT_INFISICAL_PROJECT_ID",
  "SEO_BOT_INFISICAL_CLIENT_ID",
  "SEO_BOT_INFISICAL_CLIENT_SECRET",
  "SEO_BOT_INFISICAL_PROJECT_ID",
] as const;

export interface HarnessArgs {
  runs: number;
  capUsd: number;
  resumeOnce: boolean;
  dryRun: boolean;
  spec: string;
  /** Required when the client has several committed compile requests (the QAP client does). */
  compileRequest?: string;
  /** Build ids are `${buildIdPrefix}-${n}`, n from firstNumber. */
  buildIdPrefix: string;
  firstNumber: number;
  /** Evidence directory template; `{n}` is replaced by the build's number. */
  evidenceDir?: string;
  seoBotCheckout?: string;
}

export class HarnessArgsError extends Error {}

function value(argv: readonly string[], name: string): string | undefined {
  const hit = argv.find((argument) => argument.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
}

const KNOWN = new Set([
  "runs",
  "cap-usd",
  "resume-once",
  "dry-run",
  "spec",
  "compile-request",
  "build-id-prefix",
  "first-number",
  "evidence-dir",
  "seo-bot-checkout",
]);

function positiveInteger(raw: string | undefined, fallback: number, label: string): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1)
    throw new HarnessArgsError(`${label} must be a positive integer`);
  return parsed;
}

function refuseUnknown(argv: readonly string[]): void {
  for (const argument of argv) {
    const flag = argument.split("=")[0];
    if (/dataforseo/i.test(argument))
      throw new HarnessArgsError(
        `refused: ${flag} would enable paid DataForSEO research; this harness never buys research`,
      );
    const name = /^--([^=]+)/.exec(argument)?.[1];
    if (!name || !KNOWN.has(name)) throw new HarnessArgsError(`unknown argument: ${flag}`);
  }
}

function parseRuns(argv: readonly string[]): number {
  const runs = positiveInteger(value(argv, "runs"), 1, "--runs");
  if (runs > MAX_RUNS)
    throw new HarnessArgsError(`--runs must be at most ${MAX_RUNS} (decision D9)`);
  return runs;
}

function parseCap(argv: readonly string[]): number {
  const capRaw = value(argv, "cap-usd");
  const capUsd = capRaw === undefined ? DEFAULT_CAP_USD : Number(capRaw);
  if (!Number.isFinite(capUsd) || capUsd <= 0)
    throw new HarnessArgsError("--cap-usd must be a positive number");
  return capUsd;
}

function parseEvidenceDir(argv: readonly string[], runs: number): string | undefined {
  const evidenceDir = value(argv, "evidence-dir");
  if (evidenceDir === undefined) return undefined;
  if (evidenceDir.trim() === "") throw new HarnessArgsError("--evidence-dir must not be empty");
  if (runs > 1 && !evidenceDir.includes("{n}"))
    throw new HarnessArgsError(
      "--evidence-dir must contain {n} when --runs > 1, so each build gets its own record",
    );
  return evidenceDir;
}

function parsePrefix(argv: readonly string[], now: Date): string {
  const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const buildIdPrefix = value(argv, "build-id-prefix") ?? `live-${stamp}`;
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(buildIdPrefix))
    throw new HarnessArgsError("--build-id-prefix must be lower-case letters, digits and dashes");
  return buildIdPrefix;
}

/**
 * Parse the harness arguments. Refuses unknown flags (so a forwarded pipeline
 * flag cannot slip through), any flag naming DataForSEO, a non-positive cap,
 * a run count above MAX_RUNS, and an evidence template that would write two
 * builds into one directory.
 */
export function parseHarnessArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
  now: Date = new Date(),
): HarnessArgs {
  refuseUnknown(argv);
  const runs = parseRuns(argv);
  const capUsd = parseCap(argv);
  const firstNumber = positiveInteger(value(argv, "first-number"), 1, "--first-number");
  const evidenceDir = parseEvidenceDir(argv, runs);
  const buildIdPrefix = parsePrefix(argv, now);
  const compileRequest = value(argv, "compile-request");
  const seoBotCheckout = value(argv, "seo-bot-checkout") ?? env.SEO_BOT_CHECKOUT;
  return {
    runs,
    capUsd,
    resumeOnce: argv.includes("--resume-once"),
    dryRun: argv.includes("--dry-run"),
    spec: value(argv, "spec") ?? QAP_SPEC,
    buildIdPrefix,
    firstNumber,
    ...(compileRequest ? { compileRequest } : {}),
    ...(evidenceDir === undefined ? {} : { evidenceDir }),
    ...(seoBotCheckout ? { seoBotCheckout } : {}),
  };
}

/** The build id and evidence directory of the k-th build (k from 0). */
export function buildSlot(
  args: HarnessArgs,
  index: number,
): { number: number; buildId: string; evidenceDir?: string } {
  const number = args.firstNumber + index;
  return {
    number,
    buildId: `${args.buildIdPrefix}-${number}`,
    ...(args.evidenceDir !== undefined
      ? { evidenceDir: args.evidenceDir.replaceAll("{n}", String(number)) }
      : {}),
  };
}

/** Names of bootstrap variables that are absent or blank (names only, never values). */
export function missingBootstrap(env: Readonly<Record<string, string | undefined>>): string[] {
  return BOOTSTRAP_VARIABLES.filter((name) => !env[name] || env[name]?.trim() === "");
}

/** Whether the spec asks the pipeline to buy market research (DataForSEO). */
export function specRequestsPaidResearch(specText: string): boolean {
  const root = parseYaml(specText) as Record<string, unknown> | null;
  return root?.market_research === "requested";
}

/**
 * The refusal when the cap is below the configured LLM budget (preflight would
 * refuse it after the stack is up), else undefined. `configured` is the value
 * of LLM_BUILD_BUDGET_USD the build will run with, or undefined for the default.
 */
export function capBelowBudget(capUsd: number, configured: string | undefined): string | undefined {
  const budget =
    configured === undefined || configured.trim() === ""
      ? DEFAULT_LLM_BUDGET_USD
      : Number(configured);
  if (!Number.isFinite(budget)) return `LLM_BUILD_BUDGET_USD is not a number`;
  return capUsd < budget
    ? `--cap-usd=${capUsd} is below LLM_BUILD_BUDGET_USD=${budget}; preflight refuses a cap below the configured budget`
    : undefined;
}
