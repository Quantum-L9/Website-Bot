// L9_META: layer=pipeline, role=deploy_target_resolution, status=active, version=1.0.0
//
// Campaign 11 M5-RET-ASM (integration/legacy-responsibilities.yaml R-06, retain): deploy target
// resolution moved unchanged out of the retired SiteAssemblerStage so the compiler-path
// realization stage resolves ctx.deployTarget exactly as the assembler did. Deploy machinery is
// not a realization concern (D-04); this module realizes nothing.

import type { BuildContext, DeployTarget } from "./BuildContext.js";
import { BuildError } from "./BuildError.js";

/** An https URL, normalized, or undefined when absent; anything else is a typed failure. */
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

/**
 * The client's deploy target from the DomainSpec deploy block, then the CLIENT_* environment,
 * or undefined when no GitHub repository is named. An invalid repository, branch or hook URL
 * is a typed VALIDATION_FAILED.
 */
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
