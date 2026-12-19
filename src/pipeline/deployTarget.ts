// L9_META: layer=pipeline, role=deploy_target, status=active, version=1.0.0
//
// The client deploy target and the HTTPS rule for configured endpoints, shared by every
// realization path (SiteAssemblerStage and CompilerRealizationStage set the same
// ctx.deployTarget; seam-design.md section 2.1).
import type { BuildContext, DeployTarget } from "./BuildContext.js";
import { BuildError } from "./BuildError.js";

export function normalizeHttpsUrl(value: unknown, field: string): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BuildError("VALIDATION_FAILED", `${field} must be a valid URL`);
  }
  if (parsed.protocol !== "https:")
    throw new BuildError("VALIDATION_FAILED", `${field} must use HTTPS`);
  return parsed.toString();
}

/** The deploy target the spec (or the operator's environment) declares; none without a repository. */
export function resolveDeployTarget(ctx: BuildContext): DeployTarget | undefined {
  const deploy = ctx.domainSpec.deploy;
  const githubRepo = deploy?.github_repo ?? process.env.CLIENT_GITHUB_REPO;
  if (!githubRepo) return undefined;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(githubRepo)) {
    throw new BuildError("VALIDATION_FAILED", `Invalid GitHub repository name: ${githubRepo}`);
  }
  const sourceBranch = deploy?.source_branch ?? process.env.CLIENT_SOURCE_BRANCH ?? "main";
  if (!/^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]{1,255}$/.test(sourceBranch)) {
    throw new BuildError("VALIDATION_FAILED", `Invalid source branch: ${sourceBranch}`);
  }
  return {
    githubRepo,
    githubRepoId: deploy?.github_repo_id ?? process.env.CLIENT_GITHUB_REPO_ID,
    sourceBranch,
    publishCredentialRef:
      deploy?.publish_credential_ref ??
      process.env.CLIENT_GITHUB_PUBLISH_CREDENTIAL_REF ??
      "env://GITHUB_SITE_TOKEN",
    vercelProjectId: deploy?.vercel_project_id ?? process.env.CLIENT_VERCEL_PROJECT_ID,
    vercelDeployHook: normalizeHttpsUrl(
      deploy?.vercel_deploy_hook ?? process.env.CLIENT_VERCEL_DEPLOY_HOOK,
      "deploy.vercel_deploy_hook",
    ),
    seoBotGithubCredentialRef:
      deploy?.seo_bot_github_credential_ref ??
      process.env.SEO_BOT_SITE_GITHUB_CREDENTIAL_REF ??
      "env://SEO_BOT_SITE_GITHUB_TOKEN",
    seoBotVercelDeployHookRef:
      deploy?.seo_bot_vercel_deploy_hook_ref ?? process.env.SEO_BOT_SITE_VERCEL_HOOK_REF,
  };
}
