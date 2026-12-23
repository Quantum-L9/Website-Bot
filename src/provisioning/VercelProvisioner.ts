// L9_META: layer=provisioning, role=vercel_project_provisioner, status=active, version=1.2.0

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

interface DeploymentPolicy {
  deploymentSources?: DeploymentSourceRule[] | null;
  gitSources?: unknown[] | null;
}

interface VercelTeam {
  id?: string;
  /** False on a full team record. A limited one leaves settings out, so it proves nothing. */
  limited?: boolean;
  deploymentPolicy?: DeploymentPolicy | null;
}

interface VercelProject {
  id: string;
  name: string;
  accountId?: string;
  deploymentPolicy?: DeploymentPolicy | null;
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

const sourceRules = (owner: { deploymentPolicy?: DeploymentPolicy | null }) =>
  owner.deploymentPolicy?.deploymentSources ?? [];

const productionRule = (owner: { deploymentPolicy?: DeploymentPolicy | null }) =>
  sourceRules(owner).find((rule) => rule.environments.some(isProduction));

/** An enforced rule for production that does not list `git` (its list is what may deploy). */
function gitBlockedInProduction(owner: { deploymentPolicy?: DeploymentPolicy | null }): boolean {
  const rule = productionRule(owner);
  return Boolean(rule?.enabled && !rule.sources.includes("git"));
}

const ADVISORY_ATTEMPTS = 3;
const MAX_RETRY_AFTER_SECONDS = 30;

type GitPolicyOutcome = Pick<
  VercelProvisioningResult,
  "gitProductionDeployments" | "gitPolicyDetail"
>;

export class VercelProvisioner {
  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep: (milliseconds: number) => Promise<void> = (milliseconds) =>
      new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
  ) {}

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

    let result: VercelProvisioningResult = {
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
        const policy = await this.blockGitProductionDeployments(project, request, query, headers);
        result = { ...result, ...policy };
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
   * The production branch is the publish branch, so a publish push can deploy to production before
   * the release gates have run. Where it can do so without loosening a rule, provisioning takes
   * `git`, and nothing else, away from the production environment.
   *
   * This is advisory: whatever Vercel answers to these calls, provisioning goes on and records that
   * it did not disable the Git deployments. `gitProviderOptions.createDeployments` is not this
   * setting: it governs GitHub's own `deployment_status` events, not whether a push deploys.
   */
  private async blockGitProductionDeployments(
    project: VercelProject,
    request: ProvisioningRequest,
    query: string,
    headers: Record<string, string>,
  ): Promise<GitPolicyOutcome> {
    let reason: string | undefined;
    try {
      if (gitBlockedInProduction(project)) return { gitProductionDeployments: "blocked" };
      const change = await this.gitBlockingRules(project, request, headers);
      if ("outcome" in change) return change.outcome;
      if ("reason" in change) reason = change.reason;
      else {
        const gitSources = project.deploymentPolicy?.gitSources;
        const updated = await this.advisoryRequest<VercelProject>(
          `${API}/v9/projects/${encodeURIComponent(project.id)}${query}`,
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({
              deploymentPolicy: {
                ...(gitSources ? { gitSources } : {}),
                deploymentSources: change.rules,
              },
            }),
          },
        );
        if (gitBlockedInProduction(updated)) return { gitProductionDeployments: "blocked" };
        reason = "Vercel accepted a deployment policy but does not report it on the project";
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    const branch = request.github.sourceBranch;
    const gitPolicyDetail = `Provisioning did not disable Vercel's automatic Git deployments to production: ${reason}. Unless the site's vercel.json sets git.deploymentEnabled to false (not checked here), a push to ${branch} can deploy to production before the release gates. An Owner can block it in the project's Build and Deployment settings, under Deployment Sources, by clearing Git for Production.`;
    logger.warn({ projectId: project.id }, gitPolicyDetail);
    return { gitProductionDeployments: "not_blocked", gitPolicyDetail };
  }

  /**
   * The project's deployment-source rules with Git taken out of production, or why they are not
   * written. Rules on a project replace the ones it inherits from its team, so a new rule is written
   * only when the team is read and has none. An enforced production rule of the project only loses
   * `git`; a paused one is an operator's and is left alone.
   */
  private async gitBlockingRules(
    project: VercelProject,
    request: ProvisioningRequest,
    headers: Record<string, string>,
  ): Promise<
    { rules: DeploymentSourceRule[] } | { reason: string } | { outcome: GitPolicyOutcome }
  > {
    const rules = sourceRules(project);
    const current = productionRule(project);
    if (current && !current.enabled)
      return { reason: "the project has a paused Deployment Sources rule for production" };
    if (current) {
      const environments = current.environments.filter((entry) => !isProduction(entry));
      return {
        rules: [
          ...rules.filter((rule) => rule !== current),
          ...(environments.length > 0 ? [{ ...current, environments }] : []),
          {
            ...current,
            environments: current.environments.filter(isProduction),
            sources: current.sources.filter((source) => source !== "git"),
          },
        ],
      };
    }
    const teamId =
      request.vercel.teamId ??
      (project.accountId?.startsWith("team_") ? project.accountId : undefined);
    if (!teamId) return { reason: "the team's deployment policy cannot be read without a team id" };
    const team = await this.advisoryRequest<VercelTeam>(
      `${API}/v2/teams/${encodeURIComponent(teamId)}`,
      { headers },
    );
    if (team.limited !== false)
      return { reason: "Vercel did not return the team's full settings to this token" };
    // Without rules of its own the project inherits the team's, so a team block already holds.
    if (rules.length === 0 && gitBlockedInProduction(team))
      return { outcome: { gitProductionDeployments: "blocked" } };
    if (sourceRules(team).length > 0 || (team.deploymentPolicy?.gitSources ?? []).length > 0)
      return {
        reason: "the team has Deployment Sources rules, which a rule on the project would replace",
      };
    return {
      rules: [
        ...rules,
        {
          enabled: true,
          environments: [{ type: "system", target: "production" }],
          sources: DEPLOYMENT_SOURCES.filter((source) => source !== "git"),
        },
      ],
    };
  }

  /** A call provisioning can go on without: 429, 5xx and network failures are retried, bounded. */
  private async advisoryRequest<T>(url: string, init: RequestInit): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let retryAfter = 0;
      const observed: FetchLike = async (input, options) => {
        const response = await this.fetchImpl(input, options);
        retryAfter = Number(response.headers.get("retry-after") ?? 0);
        return response;
      };
      try {
        return (await requestJson<T>(observed, "vercel", url, init, [200])).body;
      } catch (error) {
        const refused =
          error instanceof ProvisioningHttpError && error.status !== 429 && error.status < 500;
        if (refused || attempt === ADVISORY_ATTEMPTS) throw error;
        await this.sleep(
          retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_AFTER_SECONDS) * 1_000 : attempt * 500,
        );
      }
    }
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
