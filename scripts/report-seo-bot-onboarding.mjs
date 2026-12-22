// L9_META: layer=script, role=report_seo_bot_onboarding, status=active, version=1.0.0
//
// CI only: a build whose site was released while SEO-Bot registration did not
// complete exits 0 and leaves seo-bot-registration-state.json beside its
// evidence. This turns every such record under the evidence root into a
// workflow warning and a job-summary line, so a green job still shows it.
//
//   node scripts/report-seo-bot-onboarding.mjs [evidence-root]

import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const STATE_FILE = "seo-bot-registration-state.json";

/** One line per record; an unreadable record is reported, never skipped. */
export function onboardingReports(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true })
    .map(String)
    .filter((path) => path.split(/[\\/]/).at(-1) === STATE_FILE)
    .sort()
    .map((path) => {
      const build = dirname(path);
      try {
        const { registration, reason } = JSON.parse(readFileSync(join(root, path), "utf-8"));
        const status = reason.http_status ? `, HTTP ${Number(reason.http_status)}` : "";
        return `${build}: registration ${registration} (${reason.class}${status}); resume the build to retry`;
      } catch {
        return `${build}: the registration record is unreadable; resume the build to register again`;
      }
    });
}

/** Workflow-command data: a newline or % would end or alter the annotation. */
const escaped = (text) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

if (import.meta.main) {
  for (const report of onboardingReports(process.argv[2] ?? "build/evidence")) {
    console.log(`::warning title=SEO-Bot onboarding incomplete::${escaped(report)}`);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `- SEO-Bot onboarding incomplete: ${report.replaceAll("\n", " ")}\n`,
      );
  }
}
