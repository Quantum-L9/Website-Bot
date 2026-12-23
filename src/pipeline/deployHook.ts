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
