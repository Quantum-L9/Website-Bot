// L9_META: layer=provisioning, role=vercel_project_provisioner, status=active, version=1.1.0

import { createModuleLogger } from "../core/logger.js";
import { isBotSecretName, presentBotSecretNames } from "../services/bot-secrets.js";
import { comparePaths } from "../services/hashing.js";
import type { FetchLike } from "./http.js";
import { ProvisioningHttpError, requestJson } from "./http.js";
import { assertEnvRef, resolveEnvRef } from "./secret-ref.js";
import type {
  GitHubProvisioningResult,
  ProvisioningRequest,
  VercelProvisioningResult,
} from "./types.js";

const API = "https://api.vercel.com";
const logger = createModuleLogger("provisioning:vercel");

/**
 * The client-site variables provisioning may set in a client's Vercel project (campaign
 * 8 RC7): the target keys the generated site reads. Operators may name more client-site
 * variables in PROVISION_CLIENT_ENV_ALLOWLIST (comma-separated). Whatever the key, the
 * source (`env://NAME`) must not be a bot secret and its value must not equal one.
 */
export const CLIENT_SITE_ENV_ALLOWLIST: ReadonlySet<string> = new Set([
  "PUBLIC_SITE_URL",
  "PUBLIC_POSTHOG_KEY",
  "PUBLIC_POSTHOG_HOST",
]);

/** A client-site environment entry the policy refuses. Names only, never values. */
export class ClientEnvironmentPolicyError extends Error {
  readonly code = "CLIENT_ENV_NOT_ALLOWED";
  constructor(message: string) {
    super(message);
    this.name = "ClientEnvironmentPolicyError";
  }
}

function operatorAllowlist(env: NodeJS.ProcessEnv): Set<string> {
  return new Set(
    (env.PROVISION_CLIENT_ENV_ALLOWLIST ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => /^[A-Z][A-Z0-9_]*$/.test(name)),
  );
}

/**
 * Refuse any client-site environment entry that would push a bot secret, or a source
 * variable not on the allow-list. Runs before any provider mutation (and in plan mode).
 */
export function assertClientSiteEnvironment(
  environment: ReadonlyArray<{ key: string; valueRef: string }>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const extra = operatorAllowlist(env);
  const refused: string[] = [];
  for (const item of environment) {
    const field = `provision.vercel.environment.${item.key}`;
    assertEnvRef(item.valueRef, `${field}.value_ref`);
    const source = item.valueRef.slice("env://".length);
    if (isBotSecretName(source)) {
      refused.push(`${item.key} <- env://${source}: a bot secret is never pushed to a client site`);
    } else if (isBotSecretName(item.key)) {
      refused.push(`${item.key}: target key names a bot credential`);
    } else if (!CLIENT_SITE_ENV_ALLOWLIST.has(item.key) && !extra.has(item.key)) {
      refused.push(
        `${item.key}: not an allow-listed client-site variable (${[...CLIENT_SITE_ENV_ALLOWLIST].join(", ")}, or PROVISION_CLIENT_ENV_ALLOWLIST)`,
      );
    }
  }
  if (refused.length > 0) {
    throw new ClientEnvironmentPolicyError(
      `Client-site environment refused: ${refused.join("; ")}`,
    );
  }
}

/** A resolved value must not equal any bot secret this process holds, whatever its name. */
function assertNotBotSecretValue(key: string, value: string, env: NodeJS.ProcessEnv): void {
  for (const name of presentBotSecretNames(env)) {
    if (env[name] === value) {
      throw new ClientEnvironmentPolicyError(
        `Client-site environment refused: ${key} resolves to the value of bot secret ${name}`,
      );
    }
  }
}

export class VercelProvisioningError extends Error {
  constructor(
    message: string,
    public readonly result?: VercelProvisioningResult,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "VercelProvisioningError";
  }
}

/**
 * Vercel's deployment sources (REST API, `deploymentPolicy.deploymentSources`): every deployment
 * classifies to exactly one. `git` is the Git provider's webhook, a push. `rest-api` is a request
 * made with a user or team token, which is how VercelDeployStage deploys, `gitSource` included;
 * `deploy-hook` is its other trigger.
 */
const DEPLOYMENT_SOURCES = ["cli", "deploy-hook", "git", "integration", "rest-api", "v0"] as const;
type DeploymentSource = (typeof DEPLOYMENT_SOURCES)[number];

interface DeploymentSourceRule {
  enabled: boolean;
  environments: Array<{ type: string; target?: string; environmentId?: string }>;
  sources: DeploymentSource[];
}

interface VercelProject {
  id: string;
  name: string;
  accountId?: string;
  deploymentPolicy?: {
    deploymentSources?: DeploymentSourceRule[] | null;
    gitSources?: unknown[] | null;
  } | null;
  link?: {
    type?: string;
    org?: string;
    repo?: string;
    repoId?: number | string;
    productionBranch?: string;
    deployHooks?: Array<{ id?: string; name?: string; ref?: string; url?: string }>;
  };
}

const isProduction = (environment: DeploymentSourceRule["environments"][number]) =>
  environment.type === "system" && environment.target === "production";

/** The project's own deployment-source rules, or none (null inherits the team's). */
const sourceRules = (project: VercelProject) => project.deploymentPolicy?.deploymentSources ?? [];

const productionRule = (project: VercelProject) =>
  sourceRules(project).find((rule) => rule.environments.some(isProduction));

/** An enforced rule for production that does not list `git` (its list is what may deploy). */
function gitBlockedInProduction(project: VercelProject): boolean {
  const rule = productionRule(project);
  return Boolean(rule?.enabled && !rule.sources.includes("git"));
}

/** Answers that mean the plan (Pro or Enterprise, beta) or the token's role (Owner) has no policy. */
const POLICY_UNAVAILABLE: ReadonlySet<number> = new Set([400, 402, 403]);

export class VercelProvisioner {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async provision(
    request: ProvisioningRequest,
    repository: GitHubProvisioningResult,
    token: string,
  ): Promise<VercelProvisioningResult> {
    const query = request.vercel.teamId
      ? `?teamId=${encodeURIComponent(request.vercel.teamId)}`
      : "";
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    let project = await this.getProject(request.vercel.project, query, headers);
    let created = false;

    if (!project) {
      if (request.planOnly) {
        return {
          provider: "vercel",
          created: false,
          projectId: "planned",
          projectName: request.vercel.project,
          ...(request.vercel.teamId ? { teamId: request.vercel.teamId } : {}),
          linkedRepository: repository.fullName,
          productionBranch: repository.sourceBranch,
          environmentKeys: request.vercel.environment.map((item) => item.key).sort(comparePaths),
          deploymentTrigger: "git-push",
        };
      }
      project = (
        await requestJson<VercelProject>(
          this.fetchImpl,
          "vercel",
          `${API}/v11/projects${query}`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              name: request.vercel.project,
              framework: "astro",
              gitRepository: { type: "github", repo: repository.fullName },
              installCommand: "npm ci",
              buildCommand: "npm run build",
              outputDirectory: "dist",
              rootDirectory: null,
              skipGitConnectDuringLink: false,
            }),
          },
          [200, 201],
        )
      ).body;
      created = true;
    }

    const result: VercelProvisioningResult = {
      provider: "vercel",
      created,
      projectId: project.id,
      projectName: project.name,
      ...(request.vercel.teamId ? { teamId: request.vercel.teamId } : {}),
      linkedRepository: repository.fullName,
      productionBranch: repository.sourceBranch,
      environmentKeys: request.vercel.environment.map((item) => item.key).sort(comparePaths),
      deploymentTrigger: "git-push",
    };
    try {
      this.assertProjectIdentity(project, request, repository);
      if (!request.planOnly) {
        Object.assign(result, await this.blockGitProductionDeployments(project, query, headers));
        await this.upsertEnvironment(project.id, request, token);
        this.assertDeployHookReference(project, request);
      }
      return result;
    } catch (error) {
      throw new VercelProvisioningError(
        error instanceof Error ? error.message : String(error),
        result,
        { cause: error },
      );
    }
  }

  async remove(result: VercelProvisioningResult, token: string): Promise<void> {
    if (!result.created) return;
    const query = result.teamId ? `?teamId=${encodeURIComponent(result.teamId)}` : "";
    const response = await this.fetchImpl(
      `${API}/v9/projects/${encodeURIComponent(result.projectId)}${query}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (response.status !== 204 && response.status !== 404) {
      throw new ProvisioningHttpError(
        "vercel",
        response.status,
        `Failed to rollback Vercel project ${result.projectId}`,
        await response.text(),
      );
    }
  }

  private async getProject(
    name: string,
    query: string,
    headers: Record<string, string>,
  ): Promise<VercelProject | undefined> {
    try {
      return (
        await requestJson<VercelProject>(
          this.fetchImpl,
          "vercel",
          `${API}/v9/projects/${encodeURIComponent(name)}${query}`,
          { headers },
          [200],
        )
      ).body;
    } catch (error) {
      if (error instanceof ProvisioningHttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  private assertProjectIdentity(
    project: VercelProject,
    request: ProvisioningRequest,
    repository: GitHubProvisioningResult,
  ): void {
    if (!project.id || !project.name)
      throw new Error("Vercel project response is missing id or name");
    if (project.name !== request.vercel.project)
      throw new Error(
        `Vercel project collision: expected ${request.vercel.project}, observed ${project.name}`,
      );
    if (project.link?.type !== "github") {
      throw new Error(`Vercel project ${project.name} is not linked to a GitHub repository`);
    }
    let observedRepo: string | undefined;
    if (project.link.repo) {
      observedRepo = project.link.repo.includes("/")
        ? project.link.repo
        : `${project.link.org ?? request.github.owner}/${project.link.repo}`;
    }
    if (!observedRepo) {
      throw new Error(`Vercel project ${project.name} did not report its linked GitHub repository`);
    }
    if (observedRepo.toLowerCase() !== repository.fullName.toLowerCase()) {
      throw new Error(
        `Vercel project ${project.name} is linked to ${observedRepo}, not ${repository.fullName}`,
      );
    }
    if (
      project.link?.repoId !== undefined &&
      String(project.link.repoId) !== repository.repositoryId
    ) {
      throw new Error(`Vercel project ${project.name} repository id mismatch`);
    }
    if (
      project.link?.productionBranch &&
      project.link.productionBranch !== repository.sourceBranch
    ) {
      throw new Error(
        `Vercel production branch is ${project.link.productionBranch}, expected ${repository.sourceBranch}`,
      );
    }
  }

  /**
   * The production branch is the publish branch, so a publish push would deploy to production
   * before the release gates have run. The deployment policy takes `git`, and nothing else, away
   * from the production environment; every other rule of the project is kept. The generated
   * vercel.json turns Git deployments off as well (`git.deploymentEnabled`), so a plan or token
   * without deployment policies is recorded and warned about, not refused.
   *
   * `gitProviderOptions.createDeployments` is not this setting: it governs GitHub's own
   * `deployment_status` events, not whether a push deploys.
   */
  private async blockGitProductionDeployments(
    project: VercelProject,
    query: string,
    headers: Record<string, string>,
  ): Promise<Pick<VercelProvisioningResult, "gitProductionDeployments" | "gitPolicyDetail">> {
    if (gitBlockedInProduction(project)) return { gitProductionDeployments: "blocked" };
    const current = productionRule(project);
    const allowed = current?.enabled ? current.sources : DEPLOYMENT_SOURCES;
    const kept = sourceRules(project)
      .map((rule) => ({
        ...rule,
        environments: rule.environments.filter((environment) => !isProduction(environment)),
      }))
      .filter((rule) => rule.environments.length > 0);
    const gitSources = project.deploymentPolicy?.gitSources;
    let detail: string;
    try {
      const updated = await requestJson<VercelProject>(
        this.fetchImpl,
        "vercel",
        `${API}/v9/projects/${encodeURIComponent(project.id)}${query}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            deploymentPolicy: {
              ...(gitSources ? { gitSources } : {}),
              deploymentSources: [
                ...kept,
                {
                  enabled: true,
                  environments: [{ type: "system", target: "production" }],
                  sources: allowed.filter((source) => source !== "git"),
                },
              ],
            },
          }),
        },
        [200],
      );
      if (gitBlockedInProduction(updated.body)) return { gitProductionDeployments: "blocked" };
      detail = "Vercel accepted the deployment policy but did not report it on the project";
    } catch (error) {
      if (!(error instanceof ProvisioningHttpError) || !POLICY_UNAVAILABLE.has(error.status))
        throw error;
      detail = error.message;
    }
    logger.warn(
      { projectId: project.id, detail },
      "Git pushes are not blocked from production by a deployment policy; only vercel.json git.deploymentEnabled stops them",
    );
    return { gitProductionDeployments: "not_blocked", gitPolicyDetail: detail };
  }

  private async upsertEnvironment(
    projectId: string,
    request: ProvisioningRequest,
    token: string,
  ): Promise<void> {
    if (request.vercel.environment.length === 0) return;
    // Defense in depth at the push point: the coordinator already ran this check.
    assertClientSiteEnvironment(request.vercel.environment);
    const query = new URLSearchParams({ upsert: "true" });
    if (request.vercel.teamId) query.set("teamId", request.vercel.teamId);
    const values = request.vercel.environment.map((item) => {
      const value = resolveEnvRef(item.valueRef, `provision.vercel.environment.${item.key}`);
      assertNotBotSecretValue(item.key, value, process.env);
      return {
        key: item.key,
        value,
        type: item.type,
        target: item.targets,
        ...(item.comment ? { comment: item.comment } : {}),
      };
    });
    const response = await requestJson<{
      failed?: Array<{ error?: { message?: string; key?: string } }>;
    }>(
      this.fetchImpl,
      "vercel",
      `${API}/v10/projects/${encodeURIComponent(projectId)}/env?${query.toString()}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(values),
      },
      [200, 201],
    );
    if ((response.body.failed ?? []).length > 0) {
      const details = response.body.failed
        ?.map((item) => `${item.error?.key ?? "UNKNOWN"}: ${item.error?.message ?? "failed"}`)
        .join("; ");
      throw new Error(`Vercel environment upsert was partial: ${details}`);
    }
  }

  private assertDeployHookReference(project: VercelProject, request: ProvisioningRequest): void {
    const ref = request.maintenance.vercelDeployHookRef;
    if (!ref) return;
    const expectedUrl = resolveEnvRef(ref, "provision.maintenance.vercel_deploy_hook_ref");
    const matching = project.link?.deployHooks?.some(
      (hook) => hook.url === expectedUrl && (!hook.ref || hook.ref === request.github.sourceBranch),
    );
    if (!matching) {
      throw new Error(
        `The Vercel deploy hook referenced by ${ref} is not registered for ${project.name}@${request.github.sourceBranch}`,
      );
    }
  }
}
