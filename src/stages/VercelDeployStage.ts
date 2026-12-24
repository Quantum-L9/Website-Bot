// L9_META: layer=stage, role=vercel_deploy, stage_index=10, status=active, version=3.0.0
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createModuleLogger } from "../core/logger.js";
import { type BuildContext, clientAssetRoot } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import type {
  DeploymentEvidence,
  DeploymentProbeSummary,
} from "../pipeline/evidence/DeploymentEvidence.js";
import { sha256Text } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { Stage, StageRunResult } from "../pipeline/PipelineRunner.js";
import {
  type DeploymentProbeReport,
  probeDeployment,
  siteServesBuild,
} from "../validation/deployment-probe.js";
import { judgeEnforcement } from "../validation/judge-enforcement.js";
import { critiquePath, readCritique } from "../validation/judge-report.js";
import { loadBudgetConfig } from "../validation/performance-budgets.js";

const logger = createModuleLogger("stage:vercel-deploy");
const VERCEL_API = "https://api.vercel.com";

/** The longest one request may take while the stage waits for production. */
const WAIT_REQUEST_MS = 5_000;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

interface VercelDeploymentResponse {
  id?: string;
  uid?: string;
  url?: string;
  readyState?: string;
  /**
   * What a READY deployment does: "STAGED" serves no production traffic, "ROLLING" part of it,
   * "PROMOTED" took it over (Vercel REST API, GET /v13/deployments).
   */
  readySubstate?: string;
  state?: string;
  alias?: string[];
  aliases?: string[];
  createdAt?: number | string;
  ready?: number | string;
  projectId?: string;
  /** "production", "staging", or null for a preview (Vercel REST API, GET /v13/deployments). */
  target?: string | null;
  meta?: Record<string, unknown>;
  gitSource?: { sha?: string; ref?: string; repoId?: string | number };
}

interface VercelDeploymentList {
  deployments?: VercelDeploymentResponse[];
}

export class VercelDeployStage implements Stage {
  name = "vercel-deploy";
  version = "4.16.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["publication" as const],
    outputs: (_ctx: BuildContext) => ["deployment" as const],
    resumable: true,
    externalMutation: true,
  };

  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep: (milliseconds: number) => Promise<void> = (milliseconds) =>
      new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
    private readonly now: () => Date = () => new Date(),
    private readonly pollIntervalMs = Number(process.env.VERCEL_POLL_INTERVAL_MS ?? 10_000),
    private readonly maxPolls = Number(process.env.VERCEL_MAX_POLLS ?? 60),
    /** Monotonic milliseconds, for the limit of the wait for production. */
    private readonly clock: () => number = () => performance.now(),
  ) {}

  async run(ctx: BuildContext): Promise<void | StageRunResult> {
    const target = ctx.deployTarget;
    if (!target)
      throw new BuildError("VERCEL_DEPLOY_FAILED", "Per-client deploy target is missing");
    if (ctx.dryRun) {
      logger.info(
        { projectId: target.vercelProjectId, branch: target.sourceBranch },
        "[dry-run] Would deploy published client commit to Vercel",
      );
      return;
    }
    const storedPublication = await ctx.evidenceStore.readPublication();
    if (!storedPublication)
      throw new BuildError(
        "RELEASE_EVIDENCE_INCOMPLETE",
        "Persisted publication evidence is required before Vercel deployment",
      );
    const publication = storedPublication.value;
    ctx.publicationEvidence = publication;
    ctx.sourceCommitSha = publication.commitSha;

    const deploymentTarget = this.resolveTarget(ctx);
    const token = process.env.VERCEL_TOKEN;
    const teamId = process.env.VERCEL_TEAM_ID;
    let triggerMode: "api" | "deploy_hook";
    let deployment: VercelDeploymentResponse;

    if (target.vercelDeployHook) {
      triggerMode = "deploy_hook";
      deployment = await this.triggerHookAndCorrelate(
        target.vercelDeployHook,
        ctx.sourceCommitSha,
        target.vercelProjectId,
        token,
        teamId,
      );
    } else {
      triggerMode = "api";
      if (!token || !target.vercelProjectId || !target.githubRepoId) {
        throw new BuildError(
          "VERCEL_DEPLOY_FAILED",
          "VERCEL_TOKEN, deploy.vercel_project_id, and deploy.github_repo_id are required for API deployment",
        );
      }
      deployment = await this.createApiDeployment(ctx, token, teamId, deploymentTarget);
    }

    const deploymentId = this.deploymentId(deployment);
    let finalState = await this.pollDeployment(deploymentId, token, teamId, target.vercelProjectId);
    const state = finalState.readyState ?? finalState.state;
    if (state !== "READY")
      throw new BuildError(
        "VERCEL_DEPLOY_FAILED",
        `Deployment ${deploymentId} did not reach READY`,
      );
    const observedCommitSha = this.extractCommitSha(finalState);
    if (!observedCommitSha) {
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel deployment did not report the deployed Git commit",
      );
    }
    if (observedCommitSha !== ctx.sourceCommitSha) {
      throw new BuildError(
        "DEPLOYMENT_COMMIT_MISMATCH",
        "Vercel deployed a different commit than Website-Bot published",
        false,
        {
          requestedCommitSha: ctx.sourceCommitSha,
          observedCommitSha,
        },
      );
    }
    if (
      finalState.projectId &&
      target.vercelProjectId &&
      finalState.projectId !== target.vercelProjectId
    ) {
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel deployment project does not match configured project",
        false,
        {
          configuredProjectId: target.vercelProjectId,
          observedProjectId: finalState.projectId,
        },
      );
    }

    let waited: string | undefined;
    if (deploymentTarget === "production")
      ({ status: finalState, waited } = await this.awaitProduction(
        ctx,
        deploymentId,
        finalState,
        token,
        teamId,
      ));
    const aliases = this.aliasesOf(finalState);
    const ownUrl = this.ownUrlOf(finalState);
    const firstUrl = aliases[0] ?? ownUrl;
    if (!firstUrl)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel deployment did not report a URL",
      );
    const projectId = target.vercelProjectId ?? finalState.projectId;
    if (!projectId)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel deployment did not report a project ID",
      );
    const deploymentSeed = `${ctx.buildId}\0${deploymentId}\0${ctx.sourceCommitSha}`;
    const evidence: DeploymentEvidence = {
      schema: "website-bot.deployment-evidence/v2",
      deploymentEvidenceId: `dpl_${sha256Text(deploymentSeed).slice(0, 32)}`,
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      publicationId: publication.publicationId,
      publicationSha256: storedPublication.record.sha256,
      provider: "vercel",
      projectId,
      deploymentId,
      requestedCommitSha: ctx.sourceCommitSha,
      observedCommitSha,
      state: "READY",
      deploymentUrl: firstUrl,
      aliases,
      sourceRepository: publication.repository,
      sourceBranch: publication.branch,
      createdAt: this.timestamp(finalState.createdAt),
      readyAt: this.timestamp(finalState.ready) ?? this.now().toISOString(),
      triggerMode,
      target: deploymentTarget,
      reportedTarget: finalState.target ?? null,
      status: "passed",
    };
    // Campaign 15 L2: the deployment's own URL must serve the qualified build, with every header
    // its vercel.json declares. An alias can redirect to another alias, so it is not probed.
    const { summary, report } = await this.probe(
      ctx,
      deploymentId,
      finalState,
      firstUrl,
      deploymentTarget,
    );
    evidence.probe = summary;
    const { url: deploymentUrl, reason } = this.releaseAddress(ctx, aliases, ownUrl, report);
    evidence.deploymentUrl = deploymentUrl;
    if (reason) {
      evidence.deploymentUrlReason = [reason, waited].filter(Boolean).join("; ");
      // A preview is normally not on the site's own address.
      logger[deploymentTarget === "production" ? "warn" : "info"](
        { deploymentId, deploymentUrl, reason: evidence.deploymentUrlReason },
        "The release is recorded under another address than the site's own",
      );
    }
    await this.persistEvidence(ctx, evidence);
    logger.info(
      {
        deploymentId,
        projectId: target.vercelProjectId,
        deploymentUrl,
        commitSha: ctx.sourceCommitSha,
        target: deploymentTarget,
      },
      "Vercel deployment READY",
    );
    return { externalId: deploymentId };
  }

  async canResume(ctx: BuildContext): Promise<boolean> {
    const stored = await ctx.evidenceStore.readDeployment();
    const token = process.env.VERCEL_TOKEN;
    if (!stored || !token) return false;
    let status: VercelDeploymentResponse;
    try {
      status = await this.requestJson<VercelDeploymentResponse>(
        `${VERCEL_API}/v13/deployments/${encodeURIComponent(stored.value.deploymentId)}${this.teamQuery(process.env.VERCEL_TEAM_ID)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        "Vercel resume verification failed",
      );
    } catch {
      return false;
    }
    if (
      (status.readyState ?? status.state) !== "READY" ||
      this.extractCommitSha(status) !== stored.value.observedCommitSha
    )
      return false;
    if (!ctx.dryRun) await this.probeAgain(ctx, stored.value, status);
    return true;
  }

  /**
   * A deployment recorded without a passing probe is probed again on resume: the bypass secret
   * may be set now, or the host may answer. The host may also have assigned a domain since, so the
   * aliases are the ones it reports now, and those are recorded. So are the address and its reason,
   * until this build's handoff is sealed. From then on they stay: the sealed handoff names that
   * address, and it is sent again unchanged. No deployment is created. A mismatch throws, as in
   * run(). A new result is a new revision of the deployment evidence, which PipelineRunner binds to
   * this stage's checkpoint so that later stages see a changed input.
   */
  private async probeAgain(
    ctx: BuildContext,
    stored: DeploymentEvidence,
    status: VercelDeploymentResponse,
  ): Promise<void> {
    if (stored.probe?.status === "PASS") return;
    const aliases = this.aliasesOf(status);
    const { summary: probe, report } = await this.probe(
      ctx,
      stored.deploymentId,
      status,
      stored.deploymentUrl,
      stored.target,
    );
    const { deploymentUrlReason: storedReason, ...kept } = stored;
    const { url: deploymentUrl, reason } = (await this.handoffSealed(ctx))
      ? { url: stored.deploymentUrl, reason: storedReason }
      : this.releaseAddress(ctx, aliases, this.ownUrlOf(status), report);
    if (
      stored.probe?.reportSha256 === probe.reportSha256 &&
      aliases.join() === stored.aliases.join() &&
      deploymentUrl === stored.deploymentUrl
    )
      return;
    await this.persistEvidence(ctx, {
      ...kept,
      deploymentUrl,
      ...(reason ? { deploymentUrlReason: reason } : {}),
      aliases,
      probe,
    });
  }

  /** Whether this build has a handoff. One that cannot be read may have been sent, so it counts. */
  private async handoffSealed(ctx: BuildContext): Promise<boolean> {
    try {
      return (await ctx.evidenceStore.readHandoff()) !== undefined;
    } catch {
      return true;
    }
  }

  /**
   * READY says the build is done, not that visitors get it: until Vercel promotes a production
   * deployment, the site's domain serves the one before it. Waits until the domain serves this
   * build and Vercel does not call the deployment STAGED, or until Vercel reports PROMOTED and has
   * had one more interval to reach its edge. A domain Vercel does not list is not waited for.
   *
   * The limit is VERCEL_MAX_POLLS x VERCEL_POLL_INTERVAL_MS, 10 minutes by default. Every request
   * and every pause ends with it, whatever a host asks for. After it the release goes on as it is,
   * and `waited` says for how long and for what.
   */
  private async awaitProduction(
    ctx: BuildContext,
    deploymentId: string,
    ready: VercelDeploymentResponse,
    token: string | undefined,
    teamId: string | undefined,
  ): Promise<{ status: VercelDeploymentResponse; waited?: string }> {
    const started = this.clock();
    const limitMs = this.maxPolls * this.pollIntervalMs;
    const left = () => Math.max(0, limitMs - (this.clock() - started));
    let status = ready;
    let promoted = false;
    for (let round = 1; round <= this.maxPolls && left() > 0; round++) {
      const siteAddresses = this.siteAddresses(ctx, this.aliasesOf(status));
      if (siteAddresses.length === 0 || promoted) return { status };
      const roundStarted = this.clock();
      const serving =
        status.readySubstate !== "STAGED" &&
        (await siteServesBuild({
          projectDir: ctx.outputDir,
          siteAddresses,
          fetchImpl: this.fetchImpl,
          timeoutMs: () => Math.min(left(), WAIT_REQUEST_MS),
        }));
      if (serving) return { status };
      promoted = status.readySubstate === "PROMOTED";
      if (round === 1)
        logger.info(
          {
            deploymentId,
            siteAddresses,
            readySubstate: status.readySubstate,
            limitMs,
          },
          "Waiting for Vercel to promote the deployment to the site's own address",
        );
      const pause = this.pollIntervalMs - (this.clock() - roundStarted);
      await this.sleep(Math.min(Math.max(0, pause), left()));
      if (left() <= 0) break;
      try {
        const latest = await this.requestJson<VercelDeploymentResponse>(
          `${VERCEL_API}/v13/deployments/${encodeURIComponent(deploymentId)}${this.teamQuery(teamId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          "Vercel promotion poll failed",
          left,
        );
        if ((latest.readyState ?? latest.state) === "READY") status = latest;
      } catch (error) {
        // The deployment exists and is READY; what is known of it stands until the next round.
        logger.warn({ deploymentId, error: String(error) }, "Vercel promotion poll failed");
      }
    }
    if (status.readySubstate === "PROMOTED") return { status };
    const seconds = Math.round((this.clock() - started) / 1_000);
    return {
      status,
      waited: `waited ${seconds} s for Vercel to promote the deployment (last reported: ${status.readySubstate ?? "no readySubstate"})`,
    };
  }

  /**
   * Probe the deployment at its own URL, or at `fallback` when the host reports none, and write the
   * full report. The bypass secret goes to the deployment's own URL only: any other address may
   * still be answered by someone else's server. A FAIL refuses the deployment. NOT_RUN is recorded in
   * the deployment evidence with its reason and is not a qualification; the release receipt's
   * vercel_deployment gate looks only at whether that evidence exists, not at the probe.
   */
  private async probe(
    ctx: BuildContext,
    deploymentId: string,
    status: VercelDeploymentResponse,
    fallback: string,
    target: "preview" | "production",
  ): Promise<{ summary: DeploymentProbeSummary; report: DeploymentProbeReport }> {
    const ownUrl = this.ownUrlOf(status);
    const probe = await probeDeployment({
      deploymentUrl: ownUrl ?? fallback,
      projectDir: ctx.outputDir,
      fetchImpl: this.fetchImpl,
      ...(ownUrl ? { bypassSecret: process.env.VERCEL_AUTOMATION_BYPASS_SECRET } : {}),
      sleep: this.sleep,
      budgetsBlock: loadBudgetConfig().enforcement === "blocking",
      target,
      siteAddresses: this.siteAddresses(ctx, this.aliasesOf(status)),
      ...(status.readySubstate ? { readySubstate: status.readySubstate } : {}),
    });
    const text = `${JSON.stringify(probe, null, 2)}\n`;
    this.writeSidecar(ctx, ".l9/deployment-probe.json", text);
    if (probe.status === "FAIL")
      throw new BuildError(
        "DEPLOYMENT_PROBE_FAILED",
        `Deployment ${deploymentId} does not serve the qualified build: ${probe.findings
          .slice(0, 5)
          .join("; ")}`,
        false,
        { findings: probe.findings.slice(0, 20) },
      );
    if (probe.compression?.plain.length)
      logger.warn(
        { deploymentId, plain: probe.compression.plain.slice(0, 5) },
        "Text files arrive uncompressed, so pages are heavier than the ones measured",
      );
    if (probe.status === "NOT_RUN")
      logger.warn({ deploymentId, reason: probe.notRunReason }, "Deployment probe NOT_RUN");
    const serving = probe.siteAddresses?.find((address) => address.servesBuild);
    const summary: DeploymentProbeSummary = {
      schema: probe.schema,
      status: probe.status,
      reportSha256: sha256Text(text),
      filesChecked: probe.files.checked,
      headersChecked: probe.headers.length,
      ...(serving ? { siteAddress: `${serving.url}: ${serving.detail}` } : {}),
      ...(probe.notRunReason ? { notRunReason: probe.notRunReason } : {}),
    };
    return { summary, report: probe };
  }

  /**
   * The address this release is recorded and registered under. SEO-Bot files the site, its rankings
   * and its proposals under this host, so it is the site's own address, but only when that address
   * was seen serving this build. Otherwise it is another address Vercel gives this deployment, and
   * `reason` says why. The site's own address is never recorded unseen.
   */
  private releaseAddress(
    ctx: BuildContext,
    aliases: readonly string[],
    ownUrl: string | undefined,
    report: DeploymentProbeReport,
  ): { url: string; reason?: string } {
    const serving = report.siteAddresses?.find((address) => address.servesBuild);
    if (serving) return { url: this.normalizeUrl(serving.url) };
    const assigned = this.siteAddresses(ctx, aliases);
    const url = aliases.find((alias) => !assigned.includes(alias)) ?? ownUrl;
    if (!url)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel reported no address for the deployment besides the site's own, which does not serve this build",
      );
    const siteUrl = ctx.domainSpec.seo_contract?.site_url?.trim();
    if (!siteUrl) return { url };
    const declared = new URL(this.normalizeUrl(siteUrl)).host;
    const reason =
      assigned.length === 0
        ? `Vercel did not assign this deployment to ${declared}`
        : (report.siteAddresses
            ?.map((address) => `${new URL(address.url).host}: ${address.detail}`)
            .join("; ") ??
          `${declared} was not checked, because the deployment probe did not run: ${report.notRunReason}`);
    return { url, reason };
  }

  /** The deployment's own address, which no other deployment ever answers. */
  private ownUrlOf(status: VercelDeploymentResponse): string | undefined {
    return status.url ? this.normalizeUrl(status.url) : undefined;
  }

  /** Every address the host reports for a deployment, once each, in its order. */
  private aliasesOf(status: VercelDeploymentResponse): string[] {
    const reported = [...(status.alias ?? []), ...(status.aliases ?? [])];
    return [...new Set(reported.map((value) => this.normalizeUrl(value)))];
  }

  /** The aliases on the site's own domain: the address it declares, then its www or bare twin. */
  private siteAddresses(ctx: BuildContext, aliases: readonly string[]): string[] {
    const siteUrl = ctx.domainSpec.seo_contract?.site_url;
    if (!siteUrl?.trim()) return [];
    const host = (value: string) => new URL(value).hostname.replace(/^www\./, "");
    const declared = this.normalizeUrl(siteUrl);
    // One of the two usually redirects to the other, whichever the operator made primary in Vercel.
    return aliases
      .filter((alias) => host(alias) === host(declared))
      .sort(
        (a, b) =>
          Number(new URL(b).hostname === new URL(declared).hostname) -
          Number(new URL(a).hostname === new URL(declared).hostname),
      );
  }

  private async persistEvidence(ctx: BuildContext, evidence: DeploymentEvidence): Promise<void> {
    const text = `${JSON.stringify(evidence, null, 2)}\n`;
    this.writeSidecar(ctx, ".l9/deployment-evidence.json", text);
    await ctx.evidenceStore.writeDeployment(evidence);
    ctx.deploymentEvidence = evidence;
    ctx.deploymentUrl = evidence.deploymentUrl;
  }

  private writeSidecar(ctx: BuildContext, relativePath: string, text: string): void {
    const path = resolve(ctx.outputDir, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, "utf-8");
  }

  private resolveTarget(ctx: BuildContext): "preview" | "production" {
    const value = process.env.VERCEL_TARGET ?? "preview";
    if (value !== "preview" && value !== "production")
      throw new BuildError(
        "VERCEL_DEPLOY_FAILED",
        `VERCEL_TARGET must be preview or production, received ${value}`,
      );
    if (value === "production" && process.env.WEBSITE_BOT_ALLOW_PRODUCTION !== "true") {
      throw new BuildError(
        "VERCEL_DEPLOY_FAILED",
        "Production deployment requires WEBSITE_BOT_ALLOW_PRODUCTION=true",
      );
    }
    if (value === "production") {
      const missing = productionJudgePreconditions(ctx, process.env);
      if (missing.length)
        throw new BuildError(
          "PRODUCTION_DEPLOY_JUDGE_UNMET",
          `Production deployment refused: ${missing.join("; ")} (ADR-0021)`,
          false,
          { missing },
        );
    }
    return value;
  }

  private async createApiDeployment(
    ctx: BuildContext,
    token: string,
    teamId: string | undefined,
    target: "preview" | "production",
  ): Promise<VercelDeploymentResponse> {
    const deployTarget = ctx.deployTarget;
    if (!deployTarget?.vercelProjectId || !deployTarget.githubRepoId || !ctx.sourceCommitSha) {
      throw new BuildError("VERCEL_DEPLOY_FAILED", "API deployment target is incomplete");
    }
    const query = this.teamQuery(teamId);
    const body: Record<string, unknown> = {
      name: deployTarget.vercelProjectId,
      project: deployTarget.vercelProjectId,
      gitSource: {
        type: "github",
        repoId: deployTarget.githubRepoId,
        ref: deployTarget.sourceBranch,
        sha: ctx.sourceCommitSha,
      },
      meta: {
        websiteBotBuildId: ctx.buildId,
        websiteBotSourceDigest: ctx.buildProof?.sourceDigest,
        githubCommitSha: ctx.sourceCommitSha,
      },
    };
    if (target === "production") body.target = "production";
    return await this.requestJson<VercelDeploymentResponse>(
      `${VERCEL_API}/v13/deployments${query}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "Vercel deployment creation failed",
    );
  }

  private async triggerHookAndCorrelate(
    hook: string,
    commitSha: string,
    projectId: string | undefined,
    token: string | undefined,
    teamId: string | undefined,
  ): Promise<VercelDeploymentResponse> {
    let parsed: URL;
    try {
      parsed = new URL(hook);
    } catch {
      throw new BuildError("VERCEL_DEPLOY_FAILED", "Vercel deploy hook is not a valid URL");
    }
    if (parsed.protocol !== "https:")
      throw new BuildError("VERCEL_DEPLOY_FAILED", "Vercel deploy hook must use HTTPS");
    // Refused before the hook is called: a deployment nobody can identify is not started.
    if (!token || !projectId)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Deploy hook acceptance is not release proof; VERCEL_TOKEN and project ID are required to correlate the resulting deployment. The hook was not called",
      );
    const response = await this.fetchImpl(parsed, { method: "POST" });
    if (!response.ok)
      throw new BuildError("VERCEL_DEPLOY_FAILED", `Vercel deploy hook failed: ${response.status}`);
    const payload = (await response.json()) as { job?: { id?: unknown; state?: unknown } };
    const jobId = typeof payload.job?.id === "string" ? payload.job.id : undefined;
    if (!jobId)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel deploy hook response did not include a job ID",
      );

    for (let attempt = 1; attempt <= this.maxPolls; attempt++) {
      const list = await this.requestJson<VercelDeploymentList>(
        `${VERCEL_API}/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=20${this.teamQuery(teamId, true)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        "Vercel deployment correlation query failed",
      );
      const match = (list.deployments ?? []).find(
        (candidate) => this.extractCommitSha(candidate) === commitSha,
      );
      if (match) return match;
      await this.sleep(this.pollIntervalMs);
    }
    throw new BuildError(
      "DEPLOYMENT_CORRELATION_FAILED",
      "Deploy hook was accepted but no deployment matching the published commit was observed. The site's vercel.json sets git.deploymentEnabled: false, under which Vercel may ignore deploy hooks; deploy through the API instead (remove the hook, set the Vercel project id and GitHub repository id)",
      false,
      { jobId, commitSha },
    );
  }

  private async pollDeployment(
    deploymentId: string,
    token: string | undefined,
    teamId: string | undefined,
    projectId: string | undefined,
  ): Promise<VercelDeploymentResponse> {
    if (!token)
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "VERCEL_TOKEN is required to observe terminal deployment state",
      );
    for (let attempt = 1; attempt <= this.maxPolls; attempt++) {
      const status = await this.requestJson<VercelDeploymentResponse>(
        `${VERCEL_API}/v13/deployments/${encodeURIComponent(deploymentId)}${this.teamQuery(teamId)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        "Vercel deployment poll failed",
      );
      const state = status.readyState ?? status.state;
      if (state === "READY") return status;
      if (state === "ERROR" || state === "CANCELED") {
        throw new BuildError(
          "VERCEL_DEPLOY_FAILED",
          `Deployment ${deploymentId} entered ${state}`,
          false,
          { projectId },
        );
      }
      await this.sleep(this.pollIntervalMs);
    }
    throw new BuildError(
      "VERCEL_POLL_TIMEOUT",
      `Deployment ${deploymentId} did not become READY after ${this.maxPolls} polls`,
    );
  }

  private extractCommitSha(value: VercelDeploymentResponse): string | undefined {
    const candidates = [
      value.gitSource?.sha,
      value.meta?.githubCommitSha,
      value.meta?.githubCommitRef,
      value.meta?.gitCommitSha,
    ];
    return candidates.find(
      (candidate) => typeof candidate === "string" && /^[0-9a-f]{40}$/i.test(candidate as string),
    ) as string | undefined;
  }

  private deploymentId(value: VercelDeploymentResponse): string {
    const id = value.id ?? value.uid;
    if (!id || typeof id !== "string")
      throw new BuildError(
        "DEPLOYMENT_CORRELATION_FAILED",
        "Vercel response did not include a deployment ID",
      );
    return id;
  }

  private normalizeUrl(value: string): string {
    const candidate =
      value.startsWith("http://") || value.startsWith("https://") ? value : `https://${value}`;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new BuildError("VERCEL_DEPLOY_FAILED", `Vercel returned a malformed deployment URL`);
    }
    if (parsed.protocol !== "https:")
      throw new BuildError("VERCEL_DEPLOY_FAILED", "Vercel deployment URL must use HTTPS");
    return parsed.toString().replace(/\/$/, "");
  }

  private timestamp(value: number | string | undefined): string | undefined {
    if (typeof value === "number") return new Date(value).toISOString();
    if (typeof value === "string" && !Number.isNaN(Date.parse(value)))
      return new Date(value).toISOString();
    return undefined;
  }

  private teamQuery(teamId: string | undefined, append = false): string {
    if (!teamId) return "";
    return `${append ? "&" : "?"}teamId=${encodeURIComponent(teamId)}`;
  }

  /** `left` is what remains of the caller's own time limit; requests and pauses end with it. */
  private async requestJson<T>(
    url: string,
    init: RequestInit,
    message: string,
    left?: () => number,
  ): Promise<T> {
    let status = 0;
    let body = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      const controller = new AbortController();
      const timeoutMs = left && Math.min(left(), WAIT_REQUEST_MS);
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(
              () => controller.abort(new Error(`${message}: no answer in time`)),
              timeoutMs,
            );
      let retryAfter: number;
      try {
        const response = await this.fetchImpl(
          url,
          left ? { ...init, signal: controller.signal } : init,
        );
        status = response.status;
        if (response.ok) return (await response.json()) as T;
        body = await response.text();
        if (!(response.status === 429 || response.status >= 500) || attempt === 3) break;
        retryAfter = Number(response.headers.get("retry-after") ?? 0);
      } finally {
        clearTimeout(timer);
      }
      const delay = retryAfter > 0 ? retryAfter * 1_000 : attempt * 500;
      await this.sleep(left ? Math.min(delay, left()) : delay);
      if (left && left() <= 0) break;
    }
    throw new BuildError("VERCEL_DEPLOY_FAILED", `${message}: ${status} ${body.slice(0, 1_000)}`);
  }
}

/**
 * What a production deployment still lacks from the LLM judges (ADR-0021):
 * blocking enforcement, a passing blind-judge verdict for this build (read
 * from the critique the judge wrote for this build ID; not_applicable for a
 * client with no existing site), and a passing
 * pre-publish visual QA verdict for this build. Empty when all hold.
 * Preview deployments do not consult this.
 */
export function productionJudgePreconditions(
  ctx: Pick<BuildContext, "clientId" | "buildId" | "domainSpec">,
  env: NodeJS.ProcessEnv,
): string[] {
  const missing: string[] = [];
  let mode: string;
  try {
    mode = judgeEnforcement(env).mode;
  } catch (error) {
    mode = `invalid (${error instanceof Error ? error.message : String(error)})`;
  }
  if (mode !== "blocking")
    missing.push(`judge enforcement must be blocking (WEBSITE_BOT_JUDGE_ENFORCEMENT), is ${mode}`);
  const judge = readCritique(critiquePath(clientAssetRoot(ctx), "blind_judge"), {
    judge: "blind_judge",
    build_id: ctx.buildId,
  });
  const judgeVerdict = "report" in judge ? judge.report.verdict.overall : undefined;
  // Q3: a client with no existing site has nothing to be judged against. The
  // shared report has no not_applicable, so that case is not_run, accepted
  // only when the spec itself names no baseline site.
  const noBaseline = !ctx.domainSpec?.assets?.sourceSite?.url?.trim();
  if (judgeVerdict !== "pass" && !(judgeVerdict === "not_run" && noBaseline))
    missing.push(
      `blind judge has no passing verdict for this build (${"problem" in judge ? judge.problem : judgeVerdict})`,
    );
  // Deployment runs before post-deploy visual QA, so a visual QA critique for
  // this build here is the pre-publish evaluation of the local build.
  const visual = readCritique(critiquePath(clientAssetRoot(ctx), "visual_qa"), {
    judge: "visual_qa",
    build_id: ctx.buildId,
  });
  const visualVerdict = "report" in visual ? visual.report.verdict.overall : undefined;
  if (visualVerdict !== "pass")
    missing.push(
      `visual QA has no passing verdict for this build (${"problem" in visual ? visual.problem : visualVerdict})`,
    );
  return missing;
}
