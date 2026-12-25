// L9_META: layer=preflight, role=website_preflight_checks, status=active, version=1.1.0
//
// Individual preflight checks. Each is a small function over injected deps so
// the whole table is unit-testable with fakes and no live network. A check
// reports facts and a remediation; it never prints a secret value.

import { dirname } from "node:path";
import { parse } from "yaml";
import { posthogConfiguration } from "../build-sandbox/shell-policy.js";
import { posthogProjectId } from "../contracts/HandoffImprovementLoop.js";
import { marketResearchRequested } from "../intelligence/first-party-authority.js";
import {
  SeoBotPreflightError,
  type SeoBotPreflightResult,
} from "../intelligence/SeoBuildIntelligencePort.js";
import type { DomainSpec } from "../pipeline/BuildContext.js";
import { parseBuildIntent } from "../pipeline/BuildIntent.js";
import { deployHookFinding } from "../pipeline/deployHook.js";
import { validateDomainSpec } from "../pipeline/validateDomainSpec.js";
import { type ProvidedCandidate, planImageAssets } from "../services/images/ImageAssetPlanner.js";
import { resolveMemoryCredentials, resolveMemoryMode } from "../services/memory-credentials.js";
import { JUDGE_ENFORCEMENT_ENV, resolveJudgeEnforcement } from "../validation/judge-enforcement.js";
import type {
  PreflightCheckResult,
  PreflightDeps,
  PreflightEnv,
  PreflightOptions,
  SpendLedgerFile,
  WebsiteMode,
} from "./types.js";

/** Placeholder values the launch-env contract treats as absent. */
const INVALID_MARKERS = new Set([
  "",
  "UNKNOWN",
  "Unknown",
  "unknown",
  "UNKNOWN_REQUIRED_BEFORE_LAUNCH",
  "UNKNOWN_REQUIRED_FOR_DEPLOY",
  "UNKNOWN_REQUIRED_FOR_FORM_DELIVERY",
  "UNKNOWN_SECRET_DO_NOT_COMMIT",
]);

export function isMissing(value: string | undefined): boolean {
  return value === undefined || INVALID_MARKERS.has(value.trim());
}

const pass = (name: string, detail: string): PreflightCheckResult => ({
  name,
  status: "PASS",
  detail,
});
const skip = (name: string, detail: string): PreflightCheckResult => ({
  name,
  status: "SKIP",
  detail,
});
const warn = (name: string, detail: string): PreflightCheckResult => ({
  name,
  status: "WARN",
  detail,
});
const fail = (name: string, detail: string, remediation: string): PreflightCheckResult => ({
  name,
  status: "FAIL",
  detail,
  remediation,
});

const SECRET_REMEDIATION = (name: string) =>
  `Add ${name} to the Infisical project Website-Bot hydrates from (INFISICAL_* bootstrap), or to .env.local for a local run; then re-run make website.`;

export function checkSecretSource(source: PreflightOptions["secretSource"]): PreflightCheckResult {
  const name = "secrets.source";
  if (!source) return skip(name, "secret hydration not reported");
  if (source.bootstrapPresent && source.sourceMode === "infisical_unavailable")
    return fail(
      name,
      "INFISICAL_* bootstrap is set but Infisical hydration failed",
      "Check INFISICAL_CLIENT_ID / INFISICAL_CLIENT_SECRET / INFISICAL_PROJECT_ID (machine identity) and network reach to Infisical.",
    );
  return pass(name, `source_mode=${source.sourceMode}`);
}

/**
 * Loads and validates the spec as run-pipeline does, plus the requirements of
 * the mode it will run in (site_url for every mode that assembles a site).
 */
export function checkSpec(
  specPath: string,
  deps: PreflightDeps,
  context: { mode?: WebsiteMode; env?: PreflightEnv } = {},
): { result: PreflightCheckResult; spec?: DomainSpec } {
  const name = "spec.load";
  if (!deps.exists(specPath))
    return {
      result: fail(
        name,
        `spec not found: ${specPath}`,
        "Pass SPEC=<path to an existing DomainSpec YAML>.",
      ),
    };
  try {
    const spec = validateDomainSpec(parse(deps.readText(specPath)), specPath, {
      mode: context.mode,
      env: context.env,
    });
    return {
      result: pass(
        name,
        `client_id=${spec.client_id} build_intent=${parseBuildIntent(spec.build_intent)}`,
      ),
      spec,
    };
  } catch (error) {
    return {
      result: fail(
        name,
        error instanceof Error ? error.message : String(error),
        "Fix the DomainSpec errors listed (npm run normalize-spec for rich source specs).",
      ),
    };
  }
}

export function checkProvidedImages(
  spec: DomainSpec | undefined,
  deps: PreflightDeps,
): PreflightCheckResult {
  const name = "spec.provided_images";
  if (!spec) return skip(name, "spec did not load");
  const images = spec.assets?.providedImages ?? [];
  if (images.length === 0) return skip(name, "spec declares no provided images");
  const missing = images.filter((image) => !deps.exists(deps.resolvePath(image.path)));
  if (missing.length > 0)
    return fail(
      name,
      `missing: ${missing.map((image) => `${image.id} -> ${image.path}`).join(", ")}`,
      "Place the files at the declared paths (relative to the repository root) or fix assets.providedImages[].path.",
    );
  return pass(name, `${images.length} provided image(s) present`);
}

export function checkDeepSeek(options: PreflightOptions): PreflightCheckResult[] {
  const { env } = options;
  const results: PreflightCheckResult[] = [];
  results.push(
    isMissing(env.DEEPSEEK_API_KEY)
      ? fail("secret.DEEPSEEK_API_KEY", "not set", SECRET_REMEDIATION("DEEPSEEK_API_KEY"))
      : pass("secret.DEEPSEEK_API_KEY", "present"),
  );
  const model = env.DEEPSEEK_MODEL?.trim() || options.defaultDeepSeekModel;
  results.push(
    options.knownDeepSeekModels.includes(model)
      ? pass("llm.deepseek_model", `model=${model}`)
      : fail(
          "llm.deepseek_model",
          `DEEPSEEK_MODEL=${model} is not a supported/priced model (retired or unknown)`,
          `Unset DEEPSEEK_MODEL or set one of: ${options.knownDeepSeekModels.join(", ")}.`,
        ),
  );
  // Calls that carry images use the vision model; the LLM adapter refuses a
  // model it cannot price, so a bad value would stop the build at its first call.
  const visionModel = env.DEEPSEEK_VISION_MODEL?.trim() || options.defaultDeepSeekVisionModel;
  results.push(
    options.visionDeepSeekModels.includes(visionModel)
      ? pass("llm.deepseek_vision_model", `model=${visionModel}`)
      : fail(
          "llm.deepseek_vision_model",
          `DEEPSEEK_VISION_MODEL=${visionModel} is not a priced model that accepts images`,
          `Unset DEEPSEEK_VISION_MODEL or set one of: ${options.visionDeepSeekModels.join(", ")}.`,
        ),
  );
  return results;
}

/**
 * GEMINI_API_KEY is needed when the image planner would generate a slot.
 * Preflight runs the planner itself (planImageAssets, as ImageAssetPlanningStage
 * does) over the spec's slots and provided images, with no source-site
 * candidates: any slot it resolves as "generated" makes ImageGenerationStage
 * require a provider, optional slots included. When source-site ingestion is
 * enabled the crawl may still supply those slots, so a missing key is
 * reported, not failed. Under REDESIGN_IMPROVE the blueprint, not the spec,
 * declares the image slots, so a missing key is reported.
 */
export async function checkGemini(
  spec: DomainSpec | undefined,
  env: PreflightEnv,
  deps: PreflightDeps,
): Promise<PreflightCheckResult> {
  const name = "secret.GEMINI_API_KEY";
  if (!spec) return skip(name, "spec did not load");
  if (spec.assets?.generation?.enabled === false)
    return skip(name, "assets.generation.enabled is false");
  const keyed = !isMissing(env.GEMINI_API_KEY) || !isMissing(env.GOOGLE_API_KEY);
  const provided: ProvidedCandidate[] = [];
  for (const image of spec.assets?.providedImages ?? []) {
    const inspected = await deps.inspectImage(deps.resolvePath(image.path));
    // A missing or unreadable provided image is reported by spec.provided_images.
    if (inspected)
      provided.push({
        id: image.id,
        intendedPlacement: image.intendedPlacement,
        altText: image.altText,
        ...inspected,
      });
  }
  const plan = planImageAssets({
    slots: spec.assets?.imageSlots ?? [],
    provided,
    sourceCandidates: [],
    generationEnabled: true,
    vertical: spec.vertical,
  });
  const generated = plan.assets
    .filter((asset) => asset.resolution.source === "generated")
    .map((asset) => asset.slotId);
  const crawl = spec.assets?.sourceSite?.enabled === true;
  if (generated.length > 0) {
    if (keyed)
      return pass(name, `present; slot(s) the planner would generate: ${generated.join(", ")}`);
    if (crawl)
      return warn(
        name,
        `not set; needed unless the source site supplies slot(s) ${generated.join(", ")}`,
      );
    return fail(
      name,
      `slot(s) ${generated.join(", ")} have no provided image and would be generated, but no key is set`,
      SECRET_REMEDIATION("GEMINI_API_KEY"),
    );
  }
  if (keyed) return pass(name, "present");
  if (parseBuildIntent(spec.build_intent) === "REDESIGN_IMPROVE")
    return warn(
      name,
      "not set; the redesign blueprint decides the image slots, and a generated slot would stop the build at image generation",
    );
  return skip(name, "no image slot would be generated");
}

/**
 * LLM judge enforcement (ADR-0021), read with the same resolver the judge
 * stages use. An invalid or contradicting setting fails here instead of at the
 * first judge; the deprecated waiver is reported. An end-to-end run that
 * targets production (VERCEL_TARGET=production) needs
 * WEBSITE_BOT_ALLOW_PRODUCTION=true and blocking enforcement, which
 * VercelDeployStage otherwise refuses only after the build; the passing
 * verdicts it also requires exist only once the judges have run.
 */
export function checkJudgeEnforcement(options: PreflightOptions): PreflightCheckResult {
  const name = "judge.enforcement";
  const { env, mode } = options;
  let enforcement: ReturnType<typeof resolveJudgeEnforcement>;
  try {
    enforcement = resolveJudgeEnforcement(env as NodeJS.ProcessEnv);
  } catch (error) {
    return fail(
      name,
      error instanceof Error ? error.message : String(error),
      `Set ${JUDGE_ENFORCEMENT_ENV} to advisory or blocking, and unset the deprecated WEBSITE_BOT_BLIND_JUDGE_WAIVER.`,
    );
  }
  const production = mode === "end-to-end" && env.VERCEL_TARGET?.trim() === "production";
  if (production) {
    const missing: string[] = [];
    if (env.WEBSITE_BOT_ALLOW_PRODUCTION?.trim() !== "true")
      missing.push("WEBSITE_BOT_ALLOW_PRODUCTION=true");
    if (enforcement.mode !== "blocking") missing.push(`${JUDGE_ENFORCEMENT_ENV}=blocking`);
    if (missing.length > 0)
      return fail(
        name,
        `VERCEL_TARGET=production needs ${missing.join(" and ")} (judge enforcement is ${enforcement.mode}, ${enforcement.source})`,
        `Set ${missing.join(" and ")} for a production deployment, or deploy a preview (VERCEL_TARGET=preview).`,
      );
    return pass(
      name,
      "blocking enforcement for production; the deployment still needs passing blind-judge and visual-QA verdicts",
    );
  }
  if (enforcement.deprecation) return warn(name, `${enforcement.mode}: ${enforcement.deprecation}`);
  return pass(name, `${enforcement.mode} (${enforcement.source})`);
}

const ANALYTICS_SETTING =
  "PUBLIC_POSTHOG_KEY (the PostHog project API key, which starts with phc_; POSTHOG_KEY is read only when it holds one)";

/**
 * Analytics (PostHogSnippetStage), read with the resolution the stage and the shell's CSP use. An
 * end-to-end run that targets production must have it, and so must a run with
 * POSTHOG_REQUIRED=true: the stage refuses both, but only after the paid content stages. Any other
 * run that publishes without it is reported, because the site then ships with no analytics.
 */
export function checkAnalytics(options: {
  mode: WebsiteMode;
  env: PreflightEnv;
}): PreflightCheckResult {
  const name = "analytics.posthog";
  const { env, mode } = options;
  const production = mode === "end-to-end" && env.VERCEL_TARGET?.trim() === "production";
  let configuration: ReturnType<typeof posthogConfiguration>;
  try {
    configuration = posthogConfiguration(env as NodeJS.ProcessEnv);
  } catch {
    return fail(
      name,
      "POSTHOG_HOST is not a valid HTTPS URL",
      "Set POSTHOG_HOST to the PostHog ingestion origin (e.g. https://us.i.posthog.com), or unset it.",
    );
  }
  let projectId: string | undefined;
  try {
    projectId = posthogProjectId(env as NodeJS.ProcessEnv);
  } catch (error) {
    return fail(
      name,
      (error as Error).message,
      "Set PUBLIC_POSTHOG_PROJECT_ID to the number shown under Project settings in PostHog, or unset it.",
    );
  }
  if (configuration && !isMissing(configuration.key)) {
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(configuration.key))
      return fail(
        name,
        "the PostHog project key has an invalid shape",
        SECRET_REMEDIATION("PUBLIC_POSTHOG_KEY"),
      );
    // The site would send its visits and nobody would read them: SEO-Bot asks PostHog by project
    // number, and learns it from the handoff or from a person who entered it there.
    if (production && !projectId)
      return warn(
        name,
        `project key present; events go to ${configuration.host}, but PUBLIC_POSTHOG_PROJECT_ID is not set: unless the client already has its project number in SEO-Bot, no visit is measured. Set it to the number shown under Project settings in PostHog`,
      );
    return pass(name, `project key present; events go to ${configuration.host}`);
  }
  const ignored = isMissing(env.POSTHOG_KEY)
    ? ""
    : "; POSTHOG_KEY is set but is not a public project key";
  if (production || env.POSTHOG_REQUIRED === "true")
    return fail(
      name,
      `missing: ${ANALYTICS_SETTING}${ignored}; ${production ? "a production deployment (VERCEL_TARGET=production)" : "POSTHOG_REQUIRED=true"} requires analytics`,
      `${SECRET_REMEDIATION("PUBLIC_POSTHOG_KEY")} For the GitHub Actions workflows it can also be a repository secret named PUBLIC_POSTHOG_KEY.`,
    );
  if (mode === "local-proof") return skip(name, "not configured; local-proof does not publish");
  return warn(
    name,
    `missing: ${ANALYTICS_SETTING}${ignored}; the site ships without analytics (a production deployment would be refused)`,
  );
}

/** Every website mode renders and validates the built site in headless Chromium. */
export async function checkBrowser(deps: PreflightDeps): Promise<PreflightCheckResult> {
  const name = "browser.chromium";
  const error = await deps.launchBrowser();
  if (error)
    return fail(
      name,
      `headless Chromium cannot launch: ${error}`,
      "Install the browser the build renders with: npx --no-install playwright install --with-deps chromium (or make setup).",
    );
  return pass(name, "headless Chromium launches");
}

/**
 * Memory is optional for a build (operator decision, campaign 8 Q2): an
 * outage is reported and does not stop a paid build. It fails preflight only
 * when the operator explicitly sets L9_MEMORY_MODE=required.
 */
export async function checkMemory(
  env: PreflightEnv,
  deps: PreflightDeps,
): Promise<PreflightCheckResult> {
  const name = "memory.reachability";
  // The runtime's own resolution, so preflight agrees with what the pipeline
  // will do when L9_MEMORY_MODE is unset (DEFAULT_L9_MEMORY_MODE).
  let mode: ReturnType<typeof resolveMemoryMode>;
  try {
    mode = resolveMemoryMode({ L9_MEMORY_MODE: env.L9_MEMORY_MODE?.trim() } as NodeJS.ProcessEnv);
  } catch (error) {
    return fail(
      name,
      error instanceof Error ? error.message : String(error),
      "Set L9_MEMORY_MODE to disabled, optional or required.",
    );
  }
  if (mode === "disabled") return skip(name, "L9_MEMORY_MODE=disabled");
  const required = mode === "required";
  const report = (detail: string, remediation: string) =>
    required
      ? fail(name, detail, remediation)
      : warn(name, `${detail}; memory is optional for a build`);
  let credentials: { baseUrl: string; bearerToken: string } | null;
  try {
    // A copy: resolving applies the GRAPHITI_* machine aliases in place.
    credentials = resolveMemoryCredentials({
      ...env,
      L9_MEMORY_MODE: required ? "required" : "optional",
    } as NodeJS.ProcessEnv);
  } catch (error) {
    credentials = null;
    if (required)
      return fail(
        name,
        error instanceof Error ? error.message : String(error),
        "Set L9_MEMORY_TOKEN (or GRAPHITI_MCP_TOKEN), or set L9_MEMORY_MODE=optional (memory is optional for a build).",
      );
  }
  if (!credentials)
    return report(
      "no memory token configured (L9_MEMORY_TOKEN / GRAPHITI_MCP_TOKEN)",
      "Set L9_MEMORY_TOKEN (or GRAPHITI_MCP_TOKEN), or set L9_MEMORY_MODE=optional (memory is optional for a build).",
    );
  const error = await deps.probeMemory(credentials);
  if (error)
    return report(
      `memory service at ${credentials.baseUrl} unreachable: ${error}`,
      `Start the memory service at ${credentials.baseUrl} (or set L9_MEMORY_URL), or set L9_MEMORY_MODE=optional (memory is optional for a build).`,
    );
  return pass(name, `memory service at ${credentials.baseUrl} reachable`);
}

/**
 * Per-build budget. The in-process LLM allowance must not exceed the build
 * cap, and when a shared spend ledger is configured it must be writable and
 * hold at least one build's worth of remaining budget.
 */
export function checkBudget(
  options: PreflightOptions,
  deps: PreflightDeps,
): PreflightCheckResult[] {
  const { env, buildCapUsd } = options;
  const results: PreflightCheckResult[] = [];
  const rawBudget = env.LLM_BUILD_BUDGET_USD?.trim();
  const llmBudget = rawBudget ? Number(rawBudget) : 10;
  if (!Number.isFinite(llmBudget) || llmBudget <= 0)
    results.push(
      fail(
        "budget.llm_build_budget",
        `LLM_BUILD_BUDGET_USD=${rawBudget} is not a positive number`,
        "Set LLM_BUILD_BUDGET_USD to a positive USD amount (default 10).",
      ),
    );
  else if (llmBudget > buildCapUsd)
    results.push(
      fail(
        "budget.llm_build_budget",
        `LLM_BUILD_BUDGET_USD=${llmBudget} exceeds the per-build cap $${buildCapUsd}`,
        `Lower LLM_BUILD_BUDGET_USD to <= ${buildCapUsd}, or raise the cap with --build-cap-usd / WEBSITE_BUILD_CAP_USD.`,
      ),
    );
  else
    results.push(
      pass("budget.llm_build_budget", `LLM allowance $${llmBudget} <= build cap $${buildCapUsd}`),
    );

  results.push(checkSpendLedger(env, buildCapUsd, deps));
  return results;
}

function checkSpendLedger(
  env: PreflightEnv,
  buildCapUsd: number,
  deps: PreflightDeps,
): PreflightCheckResult {
  const name = "budget.spend_ledger";
  const ledgerPath = env.SPEND_LEDGER_PATH?.trim();
  if (!ledgerPath)
    return skip(name, "SPEND_LEDGER_PATH unset; in-process LLM_BUILD_BUDGET_USD bounds this build");
  const ownership = `Make ${dirname(ledgerPath)} writable by this user (e.g. chown/chmod), or point SPEND_LEDGER_PATH at a writable location.`;
  const dirError = deps.writableError(dirname(ledgerPath));
  if (dirError)
    return fail(
      name,
      `ledger directory not writable (${dirError}); lock file cannot be created`,
      ownership,
    );
  let ledger: SpendLedgerFile | undefined;
  if (deps.exists(ledgerPath)) {
    const fileError = deps.writableError(ledgerPath);
    if (fileError) return fail(name, `ledger file not writable (${fileError})`, ownership);
    try {
      const parsed = JSON.parse(deps.readText(ledgerPath)) as Partial<SpendLedgerFile>;
      if (typeof parsed.cap_usd !== "number" || typeof parsed.spent_usd !== "number")
        throw new Error("expected numeric cap_usd and spent_usd");
      ledger = { cap_usd: parsed.cap_usd, spent_usd: parsed.spent_usd };
    } catch (error) {
      return fail(
        name,
        `ledger unreadable: ${error instanceof Error ? error.message : String(error)}`,
        `Repair ${ledgerPath} to {"cap_usd": <n>, "spent_usd": <n>}.`,
      );
    }
  }
  const envCap = env.SPEND_CAP_USD?.trim() ? Number(env.SPEND_CAP_USD) : undefined;
  const cap = ledger?.cap_usd ?? envCap;
  const spent = ledger?.spent_usd ?? 0;
  if (cap === undefined)
    return pass(name, "ledger writable; no spend recorded yet and no SPEND_CAP_USD set");
  if (!Number.isFinite(cap))
    return fail(name, "SPEND_CAP_USD is not a number", "Set SPEND_CAP_USD to a USD amount.");
  const remaining = cap - spent;
  if (remaining < buildCapUsd)
    return fail(
      name,
      `remaining budget $${remaining.toFixed(2)} (cap $${cap}, spent $${spent}) < per-build cap $${buildCapUsd}`,
      "Spend cap exhausted: raise cap_usd (operator decision) or wait for the next budget period before building.",
    );
  return pass(name, `remaining $${remaining.toFixed(2)} >= per-build cap $${buildCapUsd}`);
}

function seoBotRemediation(
  code: SeoBotPreflightError["code"],
  seam: PreflightOptions["seoBot"],
): string {
  switch (code) {
    case "SEO_BOT_UNREACHABLE":
      return `Start SEO-Bot (operator Mac, e.g. http://127.0.0.1:3100) and set ${seam.urlVar} to its base URL.`;
    case "SEO_BOT_AUTH_FAILED":
      return `Seam key is stale: set ${seam.keyVar} to SEO-Bot's current build-intelligence machine key (rotate both sides together).`;
    case "SEO_BOT_CAPABILITY_MISMATCH":
      return "Fix SEO-Bot's own readiness (DataForSEO credentials, LLM provider keys) — run its preflight and clear every non-PASS check — or, when the detail names bot-interop, deploy the same bot-interop version and contract on both sides.";
  }
}

/**
 * REDESIGN_IMPROVE requires SEO-Bot research before any paid stage. The seam
 * configuration is resolved by the CLI and injected (`options.seoBot`), so this
 * module holds no platform endpoint configuration of its own; the probe runs
 * through the same machine-authenticated client the pipeline uses.
 */
export async function checkSeoBot(
  spec: DomainSpec | undefined,
  options: PreflightOptions,
  deps: PreflightDeps,
): Promise<PreflightCheckResult[]> {
  // The client's preflight also refuses a bot-interop version or contract
  // digest that differs from this build's (SEO_BOT_CAPABILITY_MISMATCH), so the
  // contract check lives in one place.
  const readiness = await checkSeoBotReadiness(spec, options, deps);
  return [readiness.result];
}

async function checkSeoBotReadiness(
  spec: DomainSpec | undefined,
  options: PreflightOptions,
  deps: PreflightDeps,
): Promise<{ result: PreflightCheckResult; preflight?: SeoBotPreflightResult }> {
  const name = "seo_bot.preflight";
  const seam = options.seoBot;
  const only = (result: PreflightCheckResult) => ({ result });
  if (!spec) return only(skip(name, "spec did not load"));
  if (parseBuildIntent(spec.build_intent) !== "REDESIGN_IMPROVE")
    return only(skip(name, "build_intent is not REDESIGN_IMPROVE"));
  const url = seam.url?.trim();
  const key = seam.apiKey?.trim();
  if (isMissing(url))
    return only(
      fail(name, `${seam.urlVar} not set`, seoBotRemediation("SEO_BOT_UNREACHABLE", seam)),
    );
  if (isMissing(key))
    return only(fail(name, `${seam.keyVar} not set`, SECRET_REMEDIATION(seam.keyVar)));
  try {
    // Same readiness contract as SeoBuildIntelligencePreflightStage: market
    // research (DataForSEO, competitive landscape) is required only when the
    // spec requests it; a first-party spec is its own authority.
    const result = await deps
      .seoBotPort(url as string, key as string, options.timeoutMs)
      .preflight({ requireMarketResearch: marketResearchRequested(spec) });
    return {
      result: pass(
        name,
        `${url} status=${result.status} version=${result.version} router=${result.llm_router_version}`,
      ),
      preflight: result,
    };
  } catch (error) {
    if (error instanceof SeoBotPreflightError)
      return only(
        fail(name, `${error.code}: ${error.message}`, seoBotRemediation(error.code, seam)),
      );
    return only(
      fail(
        name,
        `unexpected: ${error instanceof Error ? error.message : String(error)}`,
        seoBotRemediation("SEO_BOT_UNREACHABLE", seam),
      ),
    );
  }
}

const ENV_REF = /^env:\/\/([A-Z][A-Z0-9_]*)$/;

/**
 * The publish target, item by item (Campaign 10 P-4): a deploy block needs
 * deploy.github_repo; a provision block needs provision.github.owner (the
 * repository and Vercel project names default from the client). A spec with
 * neither names both ways to supply one.
 */
function publishTarget(spec: DomainSpec, provisions: boolean): PreflightCheckResult {
  if (spec.deploy) {
    const repo = spec.deploy.github_repo?.trim();
    return repo
      ? pass("publish.target", `deploy.github_repo=${repo}`)
      : fail(
          "publish.target",
          "missing: deploy.github_repo (the deploy block has no repository)",
          "Set deploy.github_repo to owner/repo, or remove the deploy block and add a provision block.",
        );
  }
  if (provisions) {
    const owner = spec.provision?.github?.owner?.trim();
    const project = spec.provision?.vercel?.project;
    const named = [`provision.github.owner=${owner}`];
    if (project) named.push(`provision.vercel.project=${project}`);
    return owner
      ? pass("publish.target", `provisioning enabled: ${named.join(", ")}`)
      : fail(
          "publish.target",
          "missing: provision.github.owner (the provision block names no GitHub owner)",
          "Set provision.github.owner (and optionally provision.vercel.project for a separate preview project).",
        );
  }
  return fail(
    "publish.target",
    "missing: deploy.github_repo (no deploy block) and provision.github.owner (no enabled provision block)",
    "Add deploy.github_repo (and Vercel ids) to the spec, or a provision block with provision.github.owner, or run MODE=local-proof.",
  );
}

/** Publish/deploy credentials, resolved the way the publish stages resolve them. */
export function checkPublish(
  spec: DomainSpec | undefined,
  options: PreflightOptions,
): PreflightCheckResult[] {
  const { mode, env } = options;
  if (mode === "local-proof") return [skip("publish.target", "local-proof does not publish")];
  if (!spec) return [skip("publish.target", "spec did not load")];
  const results: PreflightCheckResult[] = [];
  const provisions =
    !spec.deploy && spec.provision !== undefined && spec.provision.enabled !== false;
  results.push(publishTarget(spec, provisions));

  const ref = spec.deploy?.publish_credential_ref ?? "env://GITHUB_SITE_TOKEN";
  const match = ENV_REF.exec(ref);
  if (!match)
    results.push(
      fail(
        "secret.github_publish_token",
        `publish_credential_ref ${ref} is not env://NAME`,
        "Set deploy.publish_credential_ref to env://NAME.",
      ),
    );
  else
    results.push(
      isMissing(env[match[1] as string])
        ? fail(
            "secret.github_publish_token",
            `${match[1]} not set`,
            SECRET_REMEDIATION(match[1] as string),
          )
        : pass("secret.github_publish_token", `${match[1]} present`),
    );

  if (mode === "end-to-end") {
    results.push(
      isMissing(env.VERCEL_TOKEN)
        ? fail(
            "secret.VERCEL_TOKEN",
            "not set (required to deploy and observe deployment state)",
            SECRET_REMEDIATION("VERCEL_TOKEN"),
          )
        : pass("secret.VERCEL_TOKEN", "present"),
    );
    const projectId =
      Boolean(spec.deploy?.vercel_project_id) ||
      !isMissing(env.CLIENT_VERCEL_PROJECT_ID) ||
      provisions;
    const hook = deployHookFinding({
      hook: Boolean(spec.deploy?.vercel_deploy_hook) || !isMissing(env.CLIENT_VERCEL_DEPLOY_HOOK),
      projectId,
    });
    if (hook?.status === "refused")
      results.push(fail("vercel.project", hook.detail, hook.remediation));
    else if (hook) results.push(warn("vercel.project", `${hook.detail}. ${hook.remediation}`));
    else
      results.push(
        projectId
          ? pass("vercel.project", "project id or provisioning available")
          : fail(
              "vercel.project",
              "missing: none of deploy.vercel_project_id, CLIENT_VERCEL_PROJECT_ID or a provision block is set",
              "Set deploy.vercel_project_id in the spec, or CLIENT_VERCEL_PROJECT_ID, or add a provision block.",
            ),
      );
  }
  return results;
}
