// L9_META: layer=stage, role=posthog_injection, stage_index=7, status=active, version=3.3.0
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  POSTHOG_EVENTS,
  POSTHOG_LEGACY_EVENT_ALIASES,
  type PostHogEventName,
} from "@quantum-l9/bot-interop";
import { posthogConfiguration, shellPolicy } from "../build-sandbox/shell-policy.js";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { evidenceDigest } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { PostRealizationTransformation } from "../pipeline/evidence/RealizationEvidence.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { sha256Text } from "../services/hashing.js";

const logger = createModuleLogger("stage:posthog-snippet");
const MARKER = "<!-- L9:POSTHOG:INJECTED -->";

/**
 * One `posthog.capture(...)` call per name the event is published under: the
 * canonical name from the shared contract with the contract's properties, plus
 * its legacy alias with the property shape that alias always had, while the
 * dual-emit transition window in `POSTHOG_LEGACY_EVENT_ALIASES` is open. Event
 * names are never written as literals here — the shared contract is the only
 * source, so the generated site and SEO-Bot's queries cannot drift apart.
 */
function captureCalls(
  event: PostHogEventName,
  propsExpression: string,
  legacyPropsExpression: string = propsExpression,
): string {
  const calls = [`posthog.capture(${JSON.stringify(event)}, ${propsExpression});`];
  const alias = POSTHOG_LEGACY_EVENT_ALIASES[event];
  if (alias !== undefined) {
    calls.push(`posthog.capture(${JSON.stringify(alias)}, ${legacyPropsExpression});`);
  }
  return calls.join(" ");
}

/**
 * Browser-side event wiring injected after `posthog.init`. Property shapes
 * follow the contract documented in `@quantum-l9/bot-interop` posthog-events:
 * every event carries `page_path`; scroll depth is an integer percent sent once
 * per page when the document is hidden, and a page too short to scroll counts
 * as fully read rather than as 0%. Legacy aliases keep their pre-contract
 * shape (`{ label, page }` / `{ formId, page }`) so existing dashboards keep
 * working until the transition window closes.
 */
function eventWiringScript(): string {
  return [
    "  document.addEventListener('DOMContentLoaded', function() {",
    "    var pagePath = window.location.pathname;",
    '    document.querySelectorAll(\'a[href^="tel:"], a[href^="mailto:"], a[data-cta], button[data-cta]\').forEach(function(el) {',
    "      el.addEventListener('click', function() {",
    "        var props = { label: (el.textContent || '').trim(), page_path: pagePath };",
    "        var legacyProps = { label: props.label, page: pagePath };",
    `        ${captureCalls(POSTHOG_EVENTS.CTA_CLICKED, "props", "legacyProps")}`,
    "      });",
    "    });",
    "    document.querySelectorAll('form').forEach(function(form) {",
    "      form.addEventListener('submit', function() {",
    "        var props = { form_id: form.id || 'unknown', page_path: pagePath };",
    "        var legacyProps = { formId: props.form_id, page: pagePath };",
    `        ${captureCalls(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED, "props", "legacyProps")}`,
    "      });",
    "    });",
    "    var maxScroll = 0, ticking = false, scrollDepthSent = false;",
    "    window.addEventListener('scroll', function() {",
    "      if (ticking) return;",
    "      ticking = true;",
    "      window.requestAnimationFrame(function() {",
    "        var scrollable = document.documentElement.scrollHeight - window.innerHeight;",
    "        var ratio = scrollable > 0 ? window.scrollY / scrollable : 1;",
    "        if (ratio > maxScroll) maxScroll = ratio;",
    "        ticking = false;",
    "      });",
    "    }, { passive: true });",
    "    document.addEventListener('visibilitychange', function() {",
    "      if (document.visibilityState !== 'hidden' || scrollDepthSent) return;",
    "      scrollDepthSent = true;",
    "      var scrollable = document.documentElement.scrollHeight - window.innerHeight;",
    "      var depth = scrollable > 0 ? Math.min(maxScroll, 1) : 1;",
    "      var props = { scroll_depth: Math.round(depth * 100), page_path: pagePath };",
    `      ${captureCalls(POSTHOG_EVENTS.SCROLL_DEPTH, "props")}`,
    "    });",
    "  });",
  ].join("\n");
}

/** The shell-owned analytics bootstrap, served from the site's own origin. */
export const POSTHOG_BOOTSTRAP_PATH = "/l9-shell/analytics.js";

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/**
 * PostHog's published loader stub (posthog-js getting-started "HTML snippet"), with two
 * differences: `array.js` comes from `scriptHost`, resolved at build time against the CSP the
 * shell ships (posthogScriptHost), and the tag carries no `crossorigin`. `init` only queues
 * `[key, options, name]` on `window.posthog._i`; array.js reads that queue once
 * (posthog-core.ts `init_from_snippet`), so nothing may reset it. A named instance queues its
 * calls on `window.posthog[name]`, the unnamed one on `window.posthog` itself.
 */
const LOADER_STUB =
  '!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=scriptHost+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],Object.defineProperty(u,"toString",{configurable:!0,enumerable:!0,writable:!0,value:function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e}}),Object.defineProperty(u.people,"toString",{configurable:!0,enumerable:!0,writable:!0,value:function(){return u.toString(1)+".people (stub)"}}),o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagResult isFeatureEnabled reloadFeatureFlags updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures on onFeatureFlags onSessionId getSurveys getActiveMatchingSurveys renderSurvey canRenderSurvey getNextSurveyStep identify setPersonProperties group resetGroups setPersonPropertiesForFlags resetPersonPropertiesForFlags setGroupPropertiesForFlags resetGroupPropertiesForFlags reset get_distinct_id getGroups get_session_id get_session_replay_url alias set_config startSessionRecording stopSessionRecording sessionRecordingStarted captureException loadToolbar get_property getSessionProperty createPersonProfile opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing debug".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);';

/**
 * Where the loader fetches `array.js`. PostHog Cloud publishes it on the region's `-assets` host,
 * which is a different origin from the ingestion host. The shell's CSP decides: the assets host is
 * used only when that policy lets a script and its requests reach it; otherwise the declared
 * analytics origin is, so the loader never asks for an origin the shipped policy blocks. A
 * self-hosted or reverse-proxied POSTHOG_HOST serves both paths itself.
 */
export function posthogScriptHost(
  host: string,
  policy: string = shellPolicy({ analyticsOrigin: host }).header,
): string {
  const assets = host.replace(".i.posthog.com", "-assets.i.posthog.com");
  const admits = (directive: string) =>
    policy
      .split(";")
      .map((entry) => entry.trim().split(/\s+/))
      .some(([name, ...sources]) => name === directive && sources.includes(assets));
  return admits("script-src") && admits("connect-src") ? assets : host;
}

/**
 * What is collected is fixed here, not in the PostHog project settings: the automatic `$pageview`
 * and the events eventWiringScript sends. Autocapture, pageleave, session recording and surveys are
 * off. `advanced_disable_flags` skips the `/flags` and remote-config requests that could switch
 * features on from the project (remote config also lives on the `-assets` host), and
 * `disable_external_dependency_loading` stops the extension scripts such features need.
 *
 * A query string or fragment can carry personal data (an address in a link from an email, a search),
 * so it never leaves the page: `before_send` is posthog-js's last step before sending, and URL_FILTER
 * cuts both from every URL in the event, the utm parameters excepted, and drops the search keyword
 * read from the referrer. A utm value holding an address (a mail merge field) goes too, from the URL
 * and from the properties posthog-js copies it into. posthog-js also copies advertising click ids into properties of their own;
 * `mask_personal_data_properties` masks the ones it lists, and the custom list the other two it reads.
 *
 * Persistence is left at posthog-js's default, so a visitor gets first-party cookies and
 * browser-storage entries; DEPLOYMENT.md ("What analytics collects and stores") lists them and the
 * options that would change that.
 */
const INIT_OPTIONS = [
  "autocapture: false",
  "capture_pageview: true",
  "capture_pageleave: false",
  "disable_session_recording: true",
  "disable_surveys: true",
  "advanced_disable_flags: true",
  "disable_external_dependency_loading: true",
  "mask_personal_data_properties: true",
  "custom_personal_data_properties: ['gad_source', 'mc_cid']",
  "before_send: withoutQueries",
].join(", ");

// No `//` may appear in this text: post-build validation reads it as an external address.
const URL_FILTER = [
  "  var address = /@|%40/i;",
  "  function withoutQuery(url) {",
  "    var parts = url.split('#')[0].split('?');",
  "    var kept = parts.slice(1).join('?').split('&').filter(function(pair) {",
  "      return /^utm_(source|medium|campaign|term|content|id)=/.test(pair) && !address.test(pair);",
  "    });",
  "    return parts[0] + (kept.length ? '?' + kept.join('&') : '');",
  "  }",
  "  function withoutQueries(node) {",
  "    Object.keys(node).forEach(function(name) {",
  "      var value = node[name];",
  "      if (/(^|_)ph_keyword$/.test(name)) delete node[name];",
  "      else if (/(^|_)utm_[a-z]+$/.test(name) && address.test(String(value))) delete node[name];",
  "      else if (typeof value === 'string' && /^[a-z][a-z0-9+.-]*:[/]{2}/i.test(value)) node[name] = withoutQuery(value);",
  "      else if (value && typeof value === 'object') withoutQueries(value);",
  "    });",
  "    return node;",
  "  }",
].join("\n");

/**
 * The bootstrap file: PostHog's loader, initialized from the data- attributes
 * of the script tag that loaded it, then the event wiring. It is the same file
 * for every client; nothing client-specific is written into it.
 */
export function posthogBootstrapScript(): string {
  return [
    "/* L9_META: layer=generated_site, role=analytics_bootstrap, status=generated, version=2.2.0 */",
    "(function () {",
    "  var self = document.currentScript;",
    "  if (!self) return;",
    "  var posthogKey = self.getAttribute('data-posthog-key');",
    "  var posthogHost = self.getAttribute('data-posthog-host');",
    "  if (!posthogKey || !posthogHost) return;",
    "  var scriptHost = self.getAttribute('data-posthog-script-host') || posthogHost;",
    URL_FILTER,
    `  ${LOADER_STUB}`,
    `  posthog.init(posthogKey, { api_host: posthogHost, ${INIT_OPTIONS} });`,
    eventWiringScript(),
    "})();",
    "",
  ].join("\n");
}

const LAYOUT_PATH = "src/layouts/BaseLayout.astro";
/** The transformation's id in post-assembly-mutations.yaml. */
const TRANSFORMATION_ID = "M-02";
/** Exactly what this stage inserts, whatever key or host it was configured with. */
const INSERTED = new RegExp(
  `${MARKER}\\n<script src="${POSTHOG_BOOTSTRAP_PATH}" defer( data-posthog-[a-z-]+="[^"<>]*")+></script>\\n`,
);

const layoutDigest = (layout: string) => `sha256:${sha256Text(layout)}`;

/**
 * Record the layout edit in the run's realization evidence, before the layout is written: an
 * interruption between the two leaves the realized layout, which the next run edits and records
 * again to the same bytes. `realized` is the layout without this stage's own insertion; bytes the
 * compiler did not realize are refused here, never recorded as this stage's input.
 */
async function recordLayoutTransformation(
  ctx: BuildContext,
  realized: string,
  step: PostRealizationTransformation,
): Promise<void> {
  const stored = await ctx.evidenceStore.readRealization();
  if (!stored) return; // ReleaseReceiptStage refuses a compiler-realized source without the record.
  const record = stored.value;
  const output = record.output_files.find((file) => file.path === step.path);
  if (output?.digest !== layoutDigest(realized))
    throw new BuildError(
      "EVIDENCE_IDENTITY_MISMATCH",
      `${step.path} is not the layout the compiler realized (recorded ${output?.digest ?? "no such output"}, found ${layoutDigest(realized)}); analytics cannot be recorded on top of another change`,
    );
  const others = record.post_realization_transformations.filter(
    (entry) => entry.id !== step.id || entry.path !== step.path,
  );
  const updated = { ...record, post_realization_transformations: [...others, step] };
  if (evidenceDigest(updated) !== evidenceDigest(record))
    await ctx.evidenceStore.writeRealization(updated);
  ctx.realizationEvidence = updated;
}

export class PostHogSnippetStage implements Stage {
  name = "posthog-snippet";
  // Declared so resume can key checkpoint reuse on it (config/stage-version-manifest.json).
  // No evidence declaration: the stage always re-runs on resume and is idempotent, so its
  // checkpoint never names a realization revision the stage itself replaced.
  version = "3.4.0";

  async run(ctx: BuildContext): Promise<void> {
    // One resolution, shared with SiteAssemblerStage's CSP (OD-4).
    const legacyKey = process.env.POSTHOG_KEY;
    const posthogKey =
      process.env.PUBLIC_POSTHOG_KEY ?? (legacyKey?.startsWith("phc_") ? legacyKey : undefined);
    // A production deployment never ships without analytics (preflight: analytics.posthog).
    const required =
      process.env.POSTHOG_REQUIRED === "true" ||
      (ctx.mode === "end-to-end" && process.env.VERCEL_TARGET?.trim() === "production");
    if (!posthogKey) {
      if (required && !ctx.dryRun)
        throw new BuildError(
          "POSTHOG_INJECT_FAILED",
          "PostHog is required but no public project key is configured (PUBLIC_POSTHOG_KEY, or a phc_ POSTHOG_KEY)",
        );
      logger.warn("PostHog public project key not configured; the site ships without analytics");
      return;
    }
    if (!/^[A-Za-z0-9_-]{8,160}$/.test(posthogKey)) {
      throw new BuildError(
        "POSTHOG_INJECT_FAILED",
        "PostHog public project key has an invalid shape",
      );
    }
    if (ctx.dryRun) {
      logger.info("[dry-run] Would inject PostHog snippet into generated BaseLayout.astro");
      return;
    }

    const layoutPath = join(ctx.outputDir, LAYOUT_PATH);
    let current: string;
    try {
      current = readFileSync(layoutPath, "utf-8");
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      throw new BuildError("POSTHOG_INJECT_FAILED", `${layoutPath} not found`);
    }
    // A re-run starts again from the realized layout, so it converges on the same bytes.
    const realized = current.replace(INSERTED, "");
    if (!realized.includes("</head>"))
      throw new BuildError(
        "POSTHOG_INJECT_FAILED",
        "Generated layout does not contain a </head> anchor",
      );

    let configuration: ReturnType<typeof posthogConfiguration>;
    try {
      configuration = posthogConfiguration();
    } catch {
      throw new BuildError("POSTHOG_INJECT_FAILED", "POSTHOG_HOST must be a valid HTTPS URL");
    }
    if (!configuration)
      throw new BuildError("POSTHOG_INJECT_FAILED", "PostHog configuration did not resolve");

    // The static CSP allows no inline script (ADR-0023 §1, OD-4): the bootstrap
    // is a shell-owned static file, configured by data- attributes on its own
    // tag. Attribute values are escaped; the key's shape is validated above and
    // the host is an https origin.
    const { key, host } = configuration;
    const scriptHost = posthogScriptHost(host);
    const snippet = `${MARKER}\n<script src="${POSTHOG_BOOTSTRAP_PATH}" defer data-posthog-key="${escapeAttribute(key)}" data-posthog-host="${escapeAttribute(host)}" data-posthog-script-host="${escapeAttribute(scriptHost)}"></script>`;
    const layout = realized.replace("</head>", () => `${snippet}\n</head>`);
    await recordLayoutTransformation(ctx, realized, {
      id: TRANSFORMATION_ID,
      stage: this.name,
      version: this.version,
      path: LAYOUT_PATH,
      pre_digest: layoutDigest(realized),
      post_digest: layoutDigest(layout),
      config_digest: `sha256:${evidenceDigest({ key, host, scriptHost })}`,
    });

    const scriptPath = join(ctx.outputDir, "public", POSTHOG_BOOTSTRAP_PATH.replace(/^\//, ""));
    mkdirSync(dirname(scriptPath), { recursive: true });
    writeFileSync(scriptPath, posthogBootstrapScript(), "utf-8");
    if (layout === current) {
      logger.info("PostHog snippet already injected; idempotent skip");
      return;
    }
    writeFileSync(layoutPath, layout, "utf-8");
    logger.info({ layoutPath, scriptHost }, "PostHog analytics injected");
  }
}
