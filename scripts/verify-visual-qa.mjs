// L9_META
// skill_schema: 1
// parent: l9-website-factory
// layer: script
// role: visual_qa_verification
// tags: [verification, vision, qa, layout, screenshots]
// owner: igor_beylin
// status: active
// version: 2.1.0
// updated: 2026-11-20
// /L9_META

/**
 * Visual QA Verification Script (deployed site).
 * Captures every requested page at every requested viewport and has the LLM
 * vision evaluator judge each screenshot. Writes one structured,
 * per-invocation report and exits 0 only when that report is PASS:
 *
 *   PASS    every page x viewport returned HTTP 2xx, was screenshotted, and
 *           received a conclusive non-critical evaluator verdict
 *   FAIL    a defect was observed (critical or major verdict, non-2xx page,
 *           an authentication wall such as Vercel login/SSO, a redirect away
 *           from the requested route, capture error)
 *   BLOCKED the run could not judge (missing input, Playwright, credentials,
 *           evaluator, unreachable target, inconclusive or failed evaluation)
 *
 * Exit codes: 0 PASS, 1 FAIL, 2 BLOCKED. A screenshot without an evaluator
 * verdict is evidence of capture, never quality approval.
 *
 * Usage:
 *   node scripts/verify-visual-qa.mjs --url <https://site> --pages /,/about
 *     [--viewports desktop_1440,iphone_14] [--report <dir>/report.json]
 *     [--run-id <id>] [--client-id <id>]
 * Pages may instead come from QA_PAGES (comma-separated) or an explicit
 * SPEC_PATH DomainSpec; there is no default spec and no homepage fallback.
 * The evaluator (src/services/llm.ts) needs its complete credential set,
 * EVALUATOR_CREDENTIALS below; a missing one blocks the run before capture.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const VISUAL_QA_REPORT_SCHEMA = "website-bot.visual-qa-report/v1";
export const EXIT_CODES = { PASS: 0, FAIL: 1, BLOCKED: 2 };

// Viewports to test (matches @quantum-l9/llm-router VIEWPORTS)
export const VIEWPORTS = [
  { name: "desktop_1920", width: 1920, height: 1080 },
  { name: "desktop_1440", width: 1440, height: 900 },
  { name: "ipad", width: 1024, height: 768 },
  { name: "iphone_14", width: 390, height: 844 },
  { name: "pixel_7", width: 412, height: 915 },
];

const NAVIGATION_TIMEOUT_MS = 45_000;
/**
 * Appended to the evaluator's page context (ADR-0021, D8): every defect is
 * asked for its location and evidence so the report can say where to look.
 * The strict verdict schema of src/services/llm.ts is unchanged; these are
 * extra fields on each defect. Bump the version when the wording changes.
 */
export const FINDINGS_PROMPT_VERSION = "visual-qa-findings/v2";
/** Defects one reply may list; with the field limits below it bounds the reply size. */
export const MAX_DEFECTS_PER_SCREENSHOT = 8;
export const MAX_PASSES_PER_SCREENSHOT = 4;
export const FINDINGS_REQUEST = [
  "For every defect also give these fields:",
  '"criterion" (layout, copy_legibility, imagery_relevance or page_itself),',
  '"section" (page section, e.g. hero, services, footer), "region" (where on the screenshot, e.g. top-left),',
  '"quoted_text" (exact visible text the defect is about, if any), "observed" (what you see),',
  '"why" (why it is a defect), "confidence" (0.0-1.0) and',
  '"direction" ("content", "template_or_styling", "spec", or "gate_rule" when the criterion itself looks wrong for this page).',
  `List at most ${MAX_DEFECTS_PER_SCREENSHOT} defects, most severe first; every defect must state "severity" as exactly "critical", "major" or "minor" (an observation that is not a defect belongs in "passes", not "defects").`,
  'Keep "description", "observed" and "why" under 25 words each and "quoted_text" under 15 words.',
  `Also list in "passes" at most ${MAX_PASSES_PER_SCREENSHOT} things you checked and found acceptable, as [{"criterion","observed"}].`,
].join(" ");
/** Every credential createWebsiteFactoryLLM requires before its first call. */
export const EVALUATOR_CREDENTIALS = ["DEEPSEEK_API_KEY"];
const LLM_ADAPTER = resolve(dirname(fileURLToPath(import.meta.url)), "../src/services/llm.ts");

export class VisualQaUsageError extends Error {}

function trimTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function toPagePath(raw) {
  const value = String(raw).trim();
  const path = value.startsWith("/") ? value : `/${value}`;
  if (
    path.includes("//") ||
    /[?#\\\s]/.test(path) ||
    path.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new VisualQaUsageError(`invalid page path ${JSON.stringify(value)}`);
  }
  return path;
}

function flag(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--"))
    throw new VisualQaUsageError(`${name} requires a value`);
  return value;
}

/** Route slugs and client id from an explicitly named DomainSpec. */
async function readSpec(specPath) {
  const { parse } = await import("yaml");
  let spec;
  try {
    spec = parse(readFileSync(specPath, "utf-8"));
  } catch (error) {
    throw new VisualQaUsageError(`SPEC_PATH ${specPath} is unreadable: ${error.message}`);
  }
  const root = spec?.domain_spec ?? spec;
  const clientId = root?.client_id ?? root?.metadata?.spec_id;
  return {
    slugs: (root?.routes ?? []).map((route) => route?.slug).filter(Boolean),
    clientId: clientId ? String(clientId) : undefined,
  };
}

/** Resolve the complete, explicit invocation. Missing required context is a usage error. */
export async function parseInvocation(argv, env) {
  const rawUrl = flag(argv, "--url") ?? env.SITE_URL;
  if (!rawUrl) throw new VisualQaUsageError("--url (or SITE_URL) is required");
  let target;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new VisualQaUsageError(`--url ${JSON.stringify(rawUrl)} is not a valid URL`);
  }
  if (!["http:", "https:"].includes(target.protocol) || target.username || target.password)
    throw new VisualQaUsageError("--url must be an http(s) URL without credentials");
  if (target.search || target.hash)
    throw new VisualQaUsageError("--url must not carry a query string or fragment");
  const url = `${target.origin}${trimTrailingSlashes(target.pathname)}`;

  const spec = env.SPEC_PATH ? await readSpec(env.SPEC_PATH) : undefined;
  const rawPages = flag(argv, "--pages")?.split(",") ?? env.QA_PAGES?.split(",") ?? spec?.slugs;
  const pages = [
    ...new Set((rawPages ?? []).filter((page) => String(page).trim()).map(toPagePath)),
  ];
  if (!pages.length)
    throw new VisualQaUsageError("no pages: pass --pages, QA_PAGES or an explicit SPEC_PATH");

  const viewportNames = flag(argv, "--viewports")
    ?.split(",")
    .map((name) => name.trim());
  const viewports = viewportNames
    ? viewportNames.map((name) => {
        const viewport = VIEWPORTS.find((candidate) => candidate.name === name);
        if (!viewport) throw new VisualQaUsageError(`unknown viewport ${JSON.stringify(name)}`);
        return viewport;
      })
    : VIEWPORTS;
  if (new Set(viewports.map((viewport) => viewport.name)).size !== viewports.length)
    throw new VisualQaUsageError("duplicate viewport");

  const runId = flag(argv, "--run-id") ?? `${Date.now()}-${randomUUID()}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(runId))
    throw new VisualQaUsageError(`--run-id ${JSON.stringify(runId)} is not a safe identifier`);
  const reportPath = resolve(
    flag(argv, "--report") ?? join("build", "visual-qa", runId, "report.json"),
  );
  // Budget and memory attribution belong to the client being verified.
  const clientId = flag(argv, "--client-id") ?? env.CLIENT_ID ?? spec?.clientId ?? "visual-qa";
  return { url, pages, viewports, runId, reportPath, clientId };
}

const DEFECT_SEVERITIES = new Set(["critical", "major", "minor"]);

/** The evaluator's answer with an optional single surrounding code fence removed. */
function unfenced(text) {
  if (!text.startsWith("```") || !text.endsWith("```") || text.length < 6) return text;
  const body = text.slice(3, -3);
  const newline = body.indexOf("\n");
  return newline === -1 ? body.trim() : body.slice(newline + 1).trim();
}

/**
 * Whether any object in valid JSON text repeats a key. JSON.parse keeps the
 * last duplicate silently, so keys are compared decoded ("verdict" is
 * "verdict"), in every object, at every depth.
 */
function hasDuplicateKeys(text) {
  const token = /"(?:[^"\\]|\\.)*"|[{}[\]]/g;
  const colon = /\s*:/y;
  const scopes = [];
  for (let match = token.exec(text); match; match = token.exec(text)) {
    const [part] = match;
    if (part === "{") scopes.push(new Set());
    else if (part === "[") scopes.push(null);
    else if (part === "}" || part === "]") scopes.pop();
    else {
      colon.lastIndex = token.lastIndex;
      const keys = scopes.at(-1);
      if (keys && colon.test(text)) {
        const key = JSON.parse(part);
        if (keys.has(key)) return true;
        keys.add(key);
      }
    }
  }
  return false;
}

const VERDICTS = new Set(["pass", "fail", "blocked"]);
const DETAIL_LIMIT = 300;

/** A per-evaluation reason: a stable code plus the exact detail. */
function because(verdict, code, detail) {
  return { verdict, reason: { code, detail: String(detail).slice(0, DETAIL_LIMIT) } };
}

/**
 * Why a defect cannot be counted, or undefined when it is well formed: its
 * severity must be one the prompt allows, and it must say what is wrong.
 * Nothing is guessed: an unstated or unrecognised severity is recorded as such.
 */
function defectProblem(defect, index) {
  if (!defect || typeof defect !== "object" || Array.isArray(defect))
    return `defects[${index}] is not an object`;
  if (defect.severity === undefined || defect.severity === null || defect.severity === "")
    return `defects[${index}] states no severity`;
  if (!DEFECT_SEVERITIES.has(defect.severity))
    return `defects[${index}] severity ${JSON.stringify(defect.severity)} is not critical, major or minor`;
  if (typeof defect.description !== "string" || !defect.description.trim())
    return `defects[${index}] has no description`;
  return undefined;
}

/** The verdict a parsed, well-shaped reply supports, with the reason when not "ok". */
function judgeDefects(verdict, defects) {
  const problems = defects.map(defectProblem).filter((problem) => problem !== undefined);
  const counted = defects.filter((defect, index) => defectProblem(defect, index) === undefined);
  const critical = counted.some((defect) => defect.severity === "critical");
  const major = counted.some((defect) => defect.severity === "major");
  // A stated critical or major defect is a defect whatever else the reply
  // gets wrong: a malformed sibling can block an approval, never erase a defect.
  if (verdict === "fail" && critical) return { verdict: "critical" };
  if (verdict === "pass" && critical)
    return because(
      "inconclusive",
      "CONTRADICTORY_VERDICT",
      'verdict "pass" names a critical defect',
    );
  if (verdict !== "blocked" && major) return { verdict: "major" };
  if (verdict === "blocked")
    return because("inconclusive", "BLOCKED", "the evaluator answered blocked");
  if (problems.length > 0) return because("inconclusive", "DEFECT_UNUSABLE", problems.join("; "));
  if (verdict === "fail")
    return because(
      "inconclusive",
      "CONTRADICTORY_VERDICT",
      'verdict "fail" names no critical or major defect',
    );
  return { verdict: "ok" };
}

/**
 * Evaluator verdict for one screenshot, with the exact reason when it is not
 * "ok", from the strict JSON result the validateLayout prompt
 * (src/services/llm.ts) requires:
 *   {"verdict":"pass"|"fail"|"blocked","defects":[{"severity","description"}],"summary"}
 *
 * Only a well-formed "pass" whose every defect is well formed and none is
 * critical or major is "ok". A "fail" naming a critical defect is "critical";
 * a "pass" or "fail" naming a major (but no critical) defect is "major" — a
 * defect, never an approval. A stated critical or major defect counts even
 * when another defect in the reply is malformed (no severity, an unknown
 * severity, no description); those block an approval, they never erase a
 * defect. Prose, refusals, "blocked", malformed, duplicated or
 * self-contradictory results (a "pass" naming a critical defect, a "fail"
 * naming no critical or major one) are "inconclusive" and can never approve
 * a screenshot. Reason codes: EMPTY_REPLY, NOT_JSON, DUPLICATE_KEYS,
 * NOT_OBJECT, NO_VERDICT, UNKNOWN_VERDICT, DEFECTS_NOT_LIST, DEFECT_UNUSABLE,
 * BLOCKED, CONTRADICTORY_VERDICT.
 */
export function assessReply(analysis) {
  if (typeof analysis !== "string" || !analysis.trim())
    return because("inconclusive", "EMPTY_REPLY", "the evaluator returned no text");
  const text = unfenced(analysis.trim());
  let result;
  try {
    result = JSON.parse(text);
  } catch (error) {
    return because(
      "inconclusive",
      "NOT_JSON",
      `reply of ${text.length} characters is not JSON: ${messageOf(error)}`,
    );
  }
  if (hasDuplicateKeys(text))
    return because("inconclusive", "DUPLICATE_KEYS", "an object in the reply repeats a key");
  if (!result || typeof result !== "object" || Array.isArray(result))
    return because("inconclusive", "NOT_OBJECT", "the reply is not a JSON object");
  const { verdict, defects } = result;
  if (verdict === undefined)
    return because("inconclusive", "NO_VERDICT", "the reply has no verdict field");
  if (!VERDICTS.has(verdict))
    return because(
      "inconclusive",
      "UNKNOWN_VERDICT",
      `verdict ${JSON.stringify(verdict)} is not pass, fail or blocked`,
    );
  if (!Array.isArray(defects))
    return because("inconclusive", "DEFECTS_NOT_LIST", "the reply has no defects list");
  return judgeDefects(verdict, defects);
}

/** The verdict alone (see assessReply for the reason). */
export function verdictFor(analysis) {
  return assessReply(analysis).verdict;
}

/**
 * Why an evaluator call produced no reply to judge. A reply the provider cut
 * off at the output cap (finish_reason=length) is inconclusive with the
 * truncation named; any other failure is an evaluation error.
 */
export function evaluatorFailure(error) {
  const context = error && typeof error === "object" ? error.context : undefined;
  const finish = context?.finish_reason ?? /finish_reason=(\w+)/.exec(messageOf(error))?.[1];
  if (finish === "length") {
    const used = context?.output_tokens;
    const cap = context?.max_tokens;
    const size =
      typeof used === "number" && typeof cap === "number"
        ? `after ${used} output tokens (cap ${cap})`
        : "at the output-token cap";
    return because(
      "inconclusive",
      "TRUNCATED",
      `the reply was cut off ${size}, finish_reason=length`,
    );
  }
  const message = messageOf(error);
  // The model answered with nothing: a reply, not a provider failure.
  if (/rejected: empty content/.test(message))
    return because("inconclusive", "EMPTY_REPLY", `the evaluator returned no text (${message})`);
  return because("error", failureCode(error, finish, message), message);
}

/**
 * The cause of an evaluator call that produced no reply, from the build
 * adapter's typed failures (src/services/llm.ts dispatch, BudgetedLLM).
 */
function failureCode(error, finish, message) {
  const code = error && typeof error === "object" ? error.code : undefined;
  if (code === "BUDGET_EXCEEDED" || /Budget exhausted/.test(message)) return "BUDGET_REFUSED";
  if (finish) return "PROVIDER_REJECTED";
  if (/DeepSeek request failed \((?:TimeoutError|AbortError)\)/.test(message))
    return "PROVIDER_TIMEOUT";
  if (/DeepSeek request failed/.test(message)) return "PROVIDER_UNREACHABLE";
  if (/DeepSeek HTTP \d{3}/.test(message)) return "PROVIDER_HTTP";
  if (/non-JSON response|carried no usage/.test(message)) return "PROVIDER_BAD_RESPONSE";
  return "EVALUATOR_ERROR";
}

/** Hosts and paths that only ever serve an authentication wall, never the site. */
/** Host (and subdomains), or host + path prefix. The site under test never lives on these. */
const AUTH_WALL_HOSTS = ["vercel.com", "accounts.google.com", "github.com/login"];
const AUTH_WALL_PATH = /^\/(?:login|signin|sign-in|sso|auth|_vercel\/sso|sso-api)(?:\/|$)/i;
const AUTH_WALL_TEXT = [
  /\blog in to vercel\b/i,
  /\bcontinue with (?:saml )?sso\b/i,
  /\bvercel authentication\b/i,
  /\bthis deployment is protected\b/i,
];

/**
 * An authentication wall instead of the site: the browser ended on a login or
 * SSO URL (Vercel deployment protection redirects to vercel.com/login or a
 * /sso path), or the page that rendered is a login screen such as "Log in to
 * Vercel". A screenshot of it is evidence of the wall, never of the site.
 */
export function isAuthWall(finalUrl, pageText) {
  if (typeof finalUrl === "string") {
    try {
      const url = new URL(finalUrl);
      const hostPath = `${url.hostname}${url.pathname}`;
      if (
        AUTH_WALL_HOSTS.some(
          (marker) =>
            url.hostname === marker ||
            url.hostname.endsWith(`.${marker}`) ||
            hostPath.startsWith(marker),
        )
      )
        return true;
      if (AUTH_WALL_PATH.test(url.pathname)) return true;
    } catch {
      // not a URL: judged by text alone
    }
  }
  return typeof pageText === "string" && AUTH_WALL_TEXT.some((pattern) => pattern.test(pageText));
}

/**
 * The browser must end on the requested route: the same URL, or the same URL
 * differing only by a trailing slash (a canonical redirect). A redirect to any
 * other page, origin or error page is not a capture of the requested route.
 */
export function landedOnRoute(requestedUrl, finalUrl) {
  if (typeof finalUrl !== "string") return false;
  const alternate = requestedUrl.endsWith("/") ? requestedUrl.slice(0, -1) : `${requestedUrl}/`;
  return finalUrl === requestedUrl || finalUrl === alternate;
}

export function defaultDeps(env = process.env) {
  return {
    env,
    fetch: globalThis.fetch,
    async launchBrowser() {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      return {
        version: browser.version(),
        async open(viewport) {
          const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
          });
          const page = await context.newPage();
          return {
            async goto(url) {
              const response = await page.goto(url, {
                waitUntil: "networkidle",
                timeout: NAVIGATION_TIMEOUT_MS,
              });
              return { status: response ? response.status() : 0, url: page.url() };
            },
            text: () => page.innerText("body").catch(() => ""),
            screenshot: (path) => page.screenshot({ path, fullPage: true }),
            close: () => context.close(),
          };
        },
        close: () => browser.close(),
      };
    },
    async loadEvaluator(clientId) {
      // The pipeline runs TypeScript through tsx; register it so the canonical
      // adapter loads under plain `node` too. There is no compiled dist/.
      const { register } = await import("tsx/esm/api");
      register();
      const { createWebsiteFactoryLLM } = await import(pathToFileURL(LLM_ADAPTER).href);
      return createWebsiteFactoryLLM(clientId);
    },
    now: () => new Date(),
  };
}

/** Visible text of an HTML body, tags dropped (a linear scan, no backtracking). */
function stripTags(html) {
  let text = "";
  let depth = 0;
  for (const char of html) {
    if (char === "<") depth = 1;
    else if (char === ">" && depth) {
      depth = 0;
      text += " ";
    } else if (!depth) text += char;
  }
  return text;
}

/** Non-shell reachability probe of the exact target. */
async function probeTarget(url, deps, state) {
  try {
    const response = await deps.fetch(`${url}/`, { redirect: "follow" });
    const body = typeof response.text === "function" ? await response.text().catch(() => "") : "";
    // Deployment protection answers 401/403 or a login page: a wall, not an outage.
    if (
      response.status === 401 ||
      response.status === 403 ||
      isAuthWall(response.url, stripTags(body))
    ) {
      state.errors.push(`target is behind an authentication wall (HTTP ${response.status})`);
      state.reasons.add("AUTH_WALL");
      return false;
    }
    if (response.ok) return true;
  } catch (error) {
    state.errors.push(`reachability: ${messageOf(error)}`);
  }
  state.reasons.add("TARGET_UNREACHABLE");
  return false;
}

async function launch(deps, state) {
  try {
    const browser = await deps.launchBrowser();
    state.browser = browser.version ?? null;
    return browser;
  } catch (error) {
    state.errors.push(`browser: ${messageOf(error)}`);
    state.reasons.add("MISSING_DEPENDENCY");
    return undefined;
  }
}

/** Capture one page at one viewport; failures are recorded, never thrown. */
async function captureOne(page, capture, file, state) {
  try {
    const navigation = await page.goto(capture.url);
    capture.http_status = navigation.status;
    capture.final_url = navigation.url ?? null;
    const text = typeof page.text === "function" ? await page.text() : "";
    if (isAuthWall(capture.final_url, text)) {
      capture.status = "auth_wall";
      state.reasons.add("AUTH_WALL");
      return;
    }
    if (!landedOnRoute(capture.url, capture.final_url)) {
      capture.status = "redirected";
      state.reasons.add("ROUTE_REDIRECTED");
      return;
    }
    if (capture.http_status < 200 || capture.http_status > 299) {
      capture.status = "http_error";
      state.reasons.add("HTTP_NOT_OK");
      return;
    }
    await page.screenshot(file);
    // Read once: the recorded size and digest describe the same bytes.
    const data = readFileSync(file);
    if (data.length === 0) {
      capture.error = "the screenshot file is empty (0 bytes)";
      state.reasons.add("CAPTURE_FAILED");
      return;
    }
    capture.screenshot = {
      path: file,
      bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
    };
    capture.status = "captured";
  } catch (error) {
    capture.error = messageOf(error);
    state.reasons.add("CAPTURE_FAILED");
  }
}

/** Sequential by design: one browser context per viewport, one page at a time. */
async function captureAll(browser, { url, pages, viewports }, screenshotsDir, state) {
  try {
    for (const viewport of viewports) {
      const page = await browser.open(viewport);
      try {
        for (const pagePath of pages) {
          const name = pagePath === "/" ? "_index" : pagePath.replaceAll("/", "_");
          const capture = {
            page: pagePath,
            viewport: viewport.name,
            url: `${url}${pagePath}`,
            http_status: 0,
            status: "error",
            screenshot: null,
          };
          state.captures.push(capture);
          await captureOne(
            page,
            capture,
            join(screenshotsDir, `${name}_${viewport.name}.png`),
            state,
          );
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}

async function loadEvaluatorFor(hasKey, clientId, deps, state) {
  if (!hasKey || !state.captures.some((capture) => capture.status === "captured")) return undefined;
  try {
    return await deps.loadEvaluator(clientId);
  } catch (error) {
    state.errors.push(`evaluator: ${messageOf(error)}`);
    state.reasons.add("EVALUATOR_UNAVAILABLE");
    return undefined;
  }
}

/** One evaluator verdict per captured screenshot; without an evaluator it stays not_run. */
async function evaluateAll(evaluator, viewports, state) {
  for (const capture of state.captures) {
    if (capture.status !== "captured") continue;
    const evaluation = { page: capture.page, viewport: capture.viewport, verdict: "not_run" };
    state.evaluations.push(evaluation);
    if (!evaluator) continue;
    const viewport = viewports.find((candidate) => candidate.name === capture.viewport);
    try {
      const analysis = await evaluator.validateLayout(
        [capture.screenshot.path],
        `Page: ${capture.page}, Viewport: ${viewport.name} (${viewport.width}x${viewport.height}). ${FINDINGS_REQUEST}`,
      );
      const assessed = assessReply(analysis);
      evaluation.verdict = assessed.verdict;
      if (assessed.reason) evaluation.reason = assessed.reason;
      evaluation.analysis = typeof analysis === "string" ? analysis : null;
      if (evaluation.verdict === "inconclusive") state.reasons.add("EVALUATION_INCONCLUSIVE");
      if (evaluation.verdict === "critical") state.reasons.add("CRITICAL_FINDING");
      if (evaluation.verdict === "major") state.reasons.add("MAJOR_FINDING");
    } catch (error) {
      // No reply to judge. A truncated reply is inconclusive (named as such),
      // any other failure an evaluation error; both keep their exact reason.
      const failure = evaluatorFailure(error);
      evaluation.verdict = failure.verdict;
      evaluation.reason = failure.reason;
      evaluation.error = messageOf(error);
      state.reasons.add(
        failure.verdict === "inconclusive" ? "EVALUATION_INCONCLUSIVE" : "EVALUATION_FAILED",
      );
    }
  }
}

const DEFECT_REASONS = [
  "AUTH_WALL",
  "CRITICAL_FINDING",
  "MAJOR_FINDING",
  "HTTP_NOT_OK",
  "ROUTE_REDIRECTED",
  "CAPTURE_FAILED",
];

function outcome(reasons) {
  if (reasons.size === 0) return "PASS";
  return DEFECT_REASONS.some((code) => reasons.has(code)) ? "FAIL" : "BLOCKED";
}

/** Count of evaluations per reason code, in code order. */
function reasonCounts(evaluations) {
  const counts = {};
  for (const evaluation of evaluations) {
    const code = evaluation.reason?.code;
    if (code) counts[code] = (counts[code] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

/** Run one visual QA invocation and write its report. A run outcome is never thrown. */
export async function runVisualQa(invocation, deps = defaultDeps()) {
  const { url, pages, viewports, runId, reportPath, clientId } = invocation;
  const runDir = dirname(reportPath);
  // Run-id scoped so a rerun replaces only its own captures, never a sibling
  // directory the caller happens to keep beside --report.
  const screenshotsDir = join(runDir, `screenshots-${runId}`);
  // Only this invocation's output may certify this invocation.
  rmSync(reportPath, { force: true });
  rmSync(screenshotsDir, { recursive: true, force: true });
  mkdirSync(screenshotsDir, { recursive: true });

  const state = { reasons: new Set(), captures: [], evaluations: [], errors: [], browser: null };
  const startedAt = deps.now().toISOString();
  try {
    const missing = EVALUATOR_CREDENTIALS.filter((name) => !deps.env[name]?.trim());
    const hasKey = missing.length === 0;
    if (!hasKey) {
      state.reasons.add("MISSING_EVALUATOR_CREDENTIALS");
      state.errors.push(`evaluator credentials missing: ${missing.join(", ")}`);
    }
    const browser = (await probeTarget(url, deps, state)) ? await launch(deps, state) : undefined;
    if (browser) await captureAll(browser, invocation, screenshotsDir, state);
    const evaluator = await loadEvaluatorFor(hasKey, clientId, deps, state);
    await evaluateAll(evaluator, viewports, state);
  } catch (error) {
    state.errors.push(`unexpected: ${messageOf(error)}`);
    state.reasons.add("UNEXPECTED_ERROR");
  }

  const required = pages.length * viewports.length;
  const captured = state.captures.filter((capture) => capture.status === "captured").length;
  const approved = state.evaluations.filter((evaluation) => evaluation.verdict === "ok").length;
  if (captured !== required || approved !== required) state.reasons.add("INCOMPLETE_COVERAGE");

  const report = {
    schema: VISUAL_QA_REPORT_SCHEMA,
    run_id: runId,
    prompt_version: FINDINGS_PROMPT_VERSION,
    status: outcome(state.reasons),
    reasons: [...state.reasons].sort((a, b) => a.localeCompare(b)),
    target_url: url,
    requested: { pages, viewports: viewports.map((viewport) => viewport.name) },
    coverage: { required, captured, approved },
    // How many evaluations ended for each exact reason (EVALUATION_* above is the aggregate).
    evaluation_reasons: reasonCounts(state.evaluations),
    browser: state.browser,
    started_at: startedAt,
    completed_at: deps.now().toISOString(),
    captures: state.captures,
    evaluations: state.evaluations,
    errors: state.errors,
  };
  mkdirSync(runDir, { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return report;
}

async function cli() {
  let invocation;
  try {
    invocation = await parseInvocation(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`visual-qa: ${error.message}`);
    console.log("STATUS: BLOCKED");
    process.exitCode = EXIT_CODES.BLOCKED;
    return;
  }
  const report = await runVisualQa(invocation);
  console.log(`visual-qa report: ${invocation.reportPath}`);
  console.log(
    `coverage: ${report.coverage.captured}/${report.coverage.required} captured, ${report.coverage.approved}/${report.coverage.required} approved`,
  );
  if (report.reasons.length) console.log(`reasons: ${report.reasons.join(", ")}`);
  console.log(`STATUS: ${report.status}`);
  process.exitCode = EXIT_CODES[report.status];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await cli().catch((error) => {
    console.error(`visual-qa: unexpected failure: ${error?.stack ?? error}`);
    console.log("STATUS: BLOCKED");
    process.exitCode = EXIT_CODES.BLOCKED;
  });
}
