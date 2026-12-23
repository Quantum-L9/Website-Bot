// L9_META: layer=pipeline, role=deploy_hook_readiness, status=active, version=1.0.0
//
// What a configured Vercel deploy hook means for a build, decided before anything is paid for or
// published. VercelDeployStage uses the hook whenever one is set, even beside a project id.
//
// Every compiled site ships `"git": { "deploymentEnabled": false }` (vercel.json template). Vercel
// documents that deploy hooks "will not be triggered" under the older `github.enabled: false`
// (https://vercel.com/docs/deploy-hooks#triggering-a-deploy-hook) and is silent about the setting
// that replaced it. So a hook is reported, not refused: it may work, and nobody has seen it work.
// A hook without a project id is refused: the deployment it causes can never be identified.
//
// The same setting reaches two clients this build does not deploy itself: one whose site SEO-Bot
// redeploys through a hook, and one that counted on Vercel deploying the published commit. Both are
// told, neither is refused.

import type { ExecutionMode } from "./BuildContext.js";

export interface DeployHookFinding {
  status: "refused" | "unconfirmed";
  detail: string;
  remediation: string;
}

const REMEDIATION =
  "Remove deploy.vercel_deploy_hook / CLIENT_VERCEL_DEPLOY_HOOK and deploy through the API: VERCEL_TOKEN, deploy.vercel_project_id (or CLIENT_VERCEL_PROJECT_ID) and deploy.github_repo_id (or CLIENT_GITHUB_REPO_ID).";

/** The finding for a build's deploy hook, or undefined when it deploys through the API. */
export function deployHookFinding(options: {
  hook: boolean;
  projectId: boolean;
}): DeployHookFinding | undefined {
  if (!options.hook) return undefined;
  if (!options.projectId)
    return {
      status: "refused",
      detail:
        "a deploy hook is set without a Vercel project id: the deployment it triggers cannot be found or verified, so the build would fail after publishing",
      remediation: REMEDIATION,
    };
  return {
    status: "unconfirmed",
    detail:
      "a deploy hook triggers this deployment, but the site's vercel.json turns off Git deployments (git.deploymentEnabled: false) and Vercel does not document whether hooks still deploy then; the source may be published and never deployed",
    remediation: REMEDIATION,
  };
}

/** What `git.deploymentEnabled: false` may change for a client after this build; empty when nothing. */
export function gitDeploymentWarnings(options: {
  mode: ExecutionMode;
  /** The spec's or the environment's reference to the hook SEO-Bot calls after it edits the site. */
  seoBotHookRef: boolean;
  /** Whether this run deploys through the Vercel API (VERCEL_TOKEN). */
  vercelToken: boolean;
}): string[] {
  const { mode } = options;
  if (mode !== "publish-proof" && mode !== "end-to-end") return [];
  const warnings: string[] = [];
  if (options.seoBotHookRef)
    warnings.push(
      "deploy.seo_bot_vercel_deploy_hook_ref (or SEO_BOT_SITE_VERCEL_HOOK_REF) names a deploy hook for SEO-Bot's later edits, and the site's vercel.json turns off Git deployments (git.deploymentEnabled: false). Vercel does not document whether a deploy hook still deploys then: confirm that one does before relying on it",
    );
  if (mode === "publish-proof" && !options.vercelToken)
    warnings.push(
      "VERCEL_TOKEN is not set, so this run publishes the source and deploys nothing, and the site's vercel.json turns off Git deployments (git.deploymentEnabled: false), so the published commit does not deploy by itself either. Set VERCEL_TOKEN to deploy it",
    );
  return warnings;
}
