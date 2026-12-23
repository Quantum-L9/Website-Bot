// L9_META: layer=provisioning, role=transaction_coordinator, status=active, version=1.0.0
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { canonicalJson, comparePaths, sha256Text } from "../services/hashing.js";
import { GitHubProvisioner, GitHubProvisioningError } from "./GitHubProvisioner.js";
import { ProvisioningHttpError } from "./http.js";
import { SpecDeploymentWriter, type SpecWriteResult } from "./SpecDeploymentWriter.js";
import { resolveEnvRef } from "./secret-ref.js";
import type {
  GitHubProvisioningResult,
  ProvisioningReceipt,
  ProvisioningRequest,
  VercelProvisioningResult,
} from "./types.js";
import {
  assertClientSiteEnvironment,
  VercelProvisioner,
  VercelProvisioningError,
} from "./VercelProvisioner.js";

function persistedReceipt(receipt: ProvisioningReceipt): object {
  return {
    schema: receipt.schema,
    status: receipt.status,
    client_id: receipt.clientId,
    idempotency_key: receipt.idempotencyKey,
    ...(receipt.github
      ? {
          github: {
            provider: receipt.github.provider,
            created: receipt.github.created,
            repository_id: receipt.github.repositoryId,
            full_name: receipt.github.fullName,
            source_branch: receipt.github.sourceBranch,
            html_url: receipt.github.htmlUrl,
          },
        }
      : {}),
    ...(receipt.vercel
      ? {
          vercel: {
            provider: receipt.vercel.provider,
            created: receipt.vercel.created,
            project_id: receipt.vercel.projectId,
            project_name: receipt.vercel.projectName,
            ...(receipt.vercel.teamId ? { team_id: receipt.vercel.teamId } : {}),
            linked_repository: receipt.vercel.linkedRepository,
            production_branch: receipt.vercel.productionBranch,
            environment_keys: receipt.vercel.environmentKeys,
            deployment_trigger: receipt.vercel.deploymentTrigger,
            ...(receipt.vercel.gitProductionDeployments
              ? { git_production_deployments: receipt.vercel.gitProductionDeployments }
              : {}),
            ...(receipt.vercel.gitPolicyDetail
              ? { git_policy_detail: receipt.vercel.gitPolicyDetail }
              : {}),
          },
        }
      : {}),
    spec: {
      path: receipt.spec.path,
      persisted: receipt.spec.persisted,
      ...(receipt.spec.backupPath ? { backup_path: receipt.spec.backupPath } : {}),
    },
    maintenance: {
      github_credential_ref: receipt.maintenance.githubCredentialRef,
      ...(receipt.maintenance.vercelDeployHookRef
        ? { vercel_deploy_hook_ref: receipt.maintenance.vercelDeployHookRef }
        : {}),
    },
    errors: receipt.errors,
    rollback: receipt.rollback,
    created_at: receipt.createdAt,
  };
}

function buildIdempotencyKey(request: ProvisioningRequest): string {
  return sha256Text(
    canonicalJson({
      clientId: request.clientId,
      github: request.github,
      vercel: {
        project: request.vercel.project,
        teamId: request.vercel.teamId,
        environment: request.vercel.environment.map((item) => ({
          key: item.key,
          valueRef: item.valueRef,
          type: item.type,
          targets: item.targets,
        })),
      },
      maintenance: request.maintenance,
    }),
  );
}

function buildPlannedReceipt(
  request: ProvisioningRequest,
  baseReceipt: ProvisioningReceipt,
): ProvisioningReceipt {
  const github: GitHubProvisioningResult = {
    provider: "github",
    created: false,
    repositoryId: "planned",
    fullName: `${request.github.owner}/${request.github.repository}`,
    sourceBranch: request.github.sourceBranch,
    htmlUrl: `https://github.com/${request.github.owner}/${request.github.repository}`,
  };
  const vercel: VercelProvisioningResult = {
    provider: "vercel",
    created: false,
    projectId: "planned",
    projectName: request.vercel.project,
    ...(request.vercel.teamId ? { teamId: request.vercel.teamId } : {}),
    linkedRepository: github.fullName,
    productionBranch: github.sourceBranch,
    environmentKeys: request.vercel.environment.map((item) => item.key).sort(comparePaths),
    deploymentTrigger: "git-push",
  };
  return { ...baseReceipt, github, vercel };
}

export class ProvisioningCoordinator {
  constructor(
    private readonly github = new GitHubProvisioner(),
    private readonly vercel = new VercelProvisioner(),
    private readonly specWriter = new SpecDeploymentWriter(),
    private readonly now: () => Date = () => new Date(),
    private readonly receiptRoot = "build/provisioning",
  ) {}

  async provision(request: ProvisioningRequest): Promise<ProvisioningReceipt> {
    const baseReceipt: ProvisioningReceipt = {
      schema: "website-bot.provisioning-receipt/v1",
      status: request.planOnly ? "planned" : "failed",
      clientId: request.clientId,
      idempotencyKey: buildIdempotencyKey(request),
      spec: { path: resolve(request.specPath), persisted: false },
      maintenance: request.maintenance,
      errors: [],
      rollback: { attempted: false, completed: false, actions: [], errors: [] },
      createdAt: this.now().toISOString(),
    };

    // A client-site environment that would push a bot secret, or a variable that is not
    // allow-listed, is refused before any receipt, plan or provider mutation.
    assertClientSiteEnvironment(request.vercel.environment);

    if (request.planOnly) return buildPlannedReceipt(request, baseReceipt);

    let githubProvisionToken = "";
    let vercelToken = "";
    let githubResult: GitHubProvisioningResult | undefined;
    let vercelResult: VercelProvisioningResult | undefined;
    let specResult: SpecWriteResult | undefined;

    try {
      // Resolve every credential before the first provider mutation. This keeps a
      // missing reference side-effect free while still producing a failed receipt.
      const credentials = this.resolveCredentials(request);
      githubProvisionToken = credentials.githubProvisionToken;
      vercelToken = credentials.vercelToken;

      githubResult = await this.github.provision(request, githubProvisionToken);
      await this.github.verifyAccess(
        githubResult.fullName,
        credentials.publishToken,
        request.github.publishCredentialRef,
      );
      await this.github.verifyAccess(
        githubResult.fullName,
        credentials.maintenanceToken,
        request.maintenance.githubCredentialRef,
      );
      vercelResult = await this.vercel.provision(request, githubResult, vercelToken);
      specResult = this.specWriter.write(request, githubResult, vercelResult);
      const receipt: ProvisioningReceipt = {
        ...baseReceipt,
        status: "succeeded",
        github: githubResult,
        vercel: vercelResult,
        spec: specResult,
      };
      this.writeReceipt(receipt);
      return receipt;
    } catch (error) {
      if (!githubResult && error instanceof GitHubProvisioningError) githubResult = error.result;
      if (!vercelResult && error instanceof VercelProvisioningError) vercelResult = error.result;
      const rollback = await this.rollbackCreatedResources(request, {
        specResult,
        vercelResult,
        githubResult,
        vercelToken,
        githubProvisionToken,
      });
      const receipt: ProvisioningReceipt = {
        ...baseReceipt,
        status: rollback.attempted && rollback.completed ? "rolled_back" : "failed",
        ...(githubResult ? { github: githubResult } : {}),
        ...(vercelResult ? { vercel: vercelResult } : {}),
        ...(specResult ? { spec: specResult } : {}),
        errors: [this.receiptMessage(error), ...rollback.errors],
        rollback,
      };
      this.writeReceipt(receipt);
      const suffix = rollback.errors.length
        ? ` Rollback errors: ${rollback.errors.join("; ")}`
        : "";
      throw new Error(`Client provisioning failed: ${this.message(error)}.${suffix}`);
    }
  }

  private resolveCredentials(request: ProvisioningRequest): {
    githubProvisionToken: string;
    vercelToken: string;
    publishToken: string;
    maintenanceToken: string;
  } {
    return {
      githubProvisionToken: this.requireEnv("GITHUB_PROVISION_TOKEN"),
      vercelToken: this.requireEnv("VERCEL_TOKEN"),
      publishToken: resolveEnvRef(
        request.github.publishCredentialRef,
        "provision.github.publish_credential_ref",
      ),
      maintenanceToken: resolveEnvRef(
        request.maintenance.githubCredentialRef,
        "provision.maintenance.github_credential_ref",
      ),
    };
  }

  private async rollbackCreatedResources(
    request: ProvisioningRequest,
    state: {
      specResult: SpecWriteResult | undefined;
      vercelResult: VercelProvisioningResult | undefined;
      githubResult: GitHubProvisioningResult | undefined;
      vercelToken: string;
      githubProvisionToken: string;
    },
  ): Promise<ProvisioningReceipt["rollback"]> {
    const rollback = {
      attempted: false,
      completed: false,
      actions: [] as string[],
      errors: [] as string[],
    };
    const hasCompensableState = Boolean(
      state.specResult?.persisted || state.vercelResult?.created || state.githubResult?.created,
    );
    if (!request.rollbackCreatedResources || !hasCompensableState) return rollback;
    rollback.attempted = true;
    if (state.specResult?.persisted) {
      try {
        this.specWriter.restore(state.specResult);
        rollback.actions.push("restored-domain-spec");
      } catch (rollbackError) {
        rollback.errors.push(`spec: ${this.receiptMessage(rollbackError)}`);
      }
    }
    if (state.vercelResult?.created && state.vercelToken) {
      try {
        await this.vercel.remove(state.vercelResult, state.vercelToken);
        rollback.actions.push("deleted-created-vercel-project");
      } catch (rollbackError) {
        rollback.errors.push(`vercel: ${this.receiptMessage(rollbackError)}`);
      }
    }
    if (state.githubResult?.created && state.githubProvisionToken) {
      try {
        await this.github.remove(state.githubResult, state.githubProvisionToken);
        rollback.actions.push("deleted-created-github-repository");
      } catch (rollbackError) {
        rollback.errors.push(`github: ${this.receiptMessage(rollbackError)}`);
      }
    }
    rollback.completed = rollback.errors.length === 0;
    return rollback;
  }

  private requireEnv(key: string): string {
    const value = process.env[key];
    if (!value) throw new Error(`${key} is required for automatic provisioning`);
    return value;
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private receiptMessage(error: unknown): string {
    if (error instanceof ProvisioningHttpError) {
      return `${error.provider} request failed (${error.status})`;
    }
    return this.message(error)
      .replace(/(?:ghp_|github_pat_|sk-|pplx-)[A-Za-z0-9_-]+/g, "[REDACTED]")
      .replace(
        /https:\/\/api\.vercel\.com\/v1\/integrations\/deploy\/[^\s]+/g,
        "[REDACTED_DEPLOY_HOOK]",
      );
  }

  private writeReceipt(receipt: ProvisioningReceipt): void {
    const path = resolve(this.receiptRoot, `${receipt.clientId}.provisioning-receipt.json`);
    const temporary = `${path}.${process.pid}.tmp`;
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(temporary, `${JSON.stringify(persistedReceipt(receipt), null, 2)}\n`, "utf-8");
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
