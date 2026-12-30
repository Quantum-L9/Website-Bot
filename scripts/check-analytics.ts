// L9_META: layer=script, role=analytics_preflight_cli, status=active, version=1.0.0
//
// The `analytics.posthog` preflight check (src/preflight/checks.ts) for the workflows that run the
// end-to-end pipeline, as a step of its own before anything is paid for:
//
//   tsx scripts/check-analytics.ts
//
// It resolves settings as run-pipeline does (environment, then Infisical), because VERCEL_TARGET and
// the PostHog key may come from either. A production target without the key exits 1 and names the
// setting; any other target gets a workflow warning and exits 0, and so does a production target
// whose PostHog project number is not set. No value is printed.
import { checkAnalytics } from "../src/preflight/checks.js";
import { hydrateSecretsIfConfigured } from "./lib/hydrate-secrets.mjs";

/** Workflow-command data: a newline or % would end or alter the annotation. */
const escaped = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

await hydrateSecretsIfConfigured();
const { status, detail, remediation } = checkAnalytics({ mode: "end-to-end", env: process.env });
const target = process.env.VERCEL_TARGET?.trim() || "preview";
console.log(`analytics.posthog ${status} (target ${target}): ${detail}`);
if (status === "WARN") console.log(`::warning title=Analytics incomplete::${escaped(detail)}`);
if (status === "FAIL") {
  console.log(`::error title=Analytics not configured::${escaped(`${detail}. ${remediation}`)}`);
  process.exitCode = 1;
}
