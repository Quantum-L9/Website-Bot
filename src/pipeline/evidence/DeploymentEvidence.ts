// L9_META: layer=pipeline, role=deployment_evidence_contract, status=active, version=2.2.0
export interface DeploymentEvidence {
  schema: "website-bot.deployment-evidence/v2";
  deploymentEvidenceId: string;
  buildId: string;
  clientId: string;
  publicationId: string;
  publicationSha256: string;
  provider: "vercel";
  projectId: string;
  deploymentId: string;
  requestedCommitSha: string;
  observedCommitSha: string;
  state: "READY";
  deploymentUrl: string;
  /** Why `deploymentUrl` is not the address the site declares; absent when it is, or declares none. */
  deploymentUrlReason?: string;
  aliases: string[];
  sourceRepository: string;
  sourceBranch: string;
  triggerMode: "api" | "deploy_hook";
  /** What Website-Bot asked for. */
  target: "preview" | "production";
  /**
   * What Vercel reported: "production", "staging", or null for a preview and for a response that
   * names no target. Only "production" is one. Absent on records written before the field.
   */
  reportedTarget?: string | null;
  createdAt?: string;
  readyAt: string;
  status: "passed";
  /**
   * Campaign 15 L2: what the deployed URL served, compared with the qualified build
   * (src/validation/deployment-probe.ts). A FAIL never reaches evidence: the stage refuses it.
   */
  probe?: DeploymentProbeSummary;
}

export interface DeploymentProbeSummary {
  schema: "website-bot.deployment-probe/v1";
  status: "PASS" | "NOT_RUN";
  /** sha256 of the full probe report written beside the evidence. */
  reportSha256: string;
  filesChecked: number;
  headersChecked: number;
  /** The site's own address that serves this release, and what was compared to say so. */
  siteAddress?: string;
  notRunReason?: string;
}

const SHA1 = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function validateDeploymentEvidence(value: unknown): asserts value is DeploymentEvidence {
  if (!value || typeof value !== "object") throw new Error("deployment evidence must be an object");
  const evidence = value as Partial<DeploymentEvidence>;
  if (
    evidence.schema !== "website-bot.deployment-evidence/v2" ||
    evidence.status !== "passed" ||
    evidence.provider !== "vercel" ||
    evidence.state !== "READY"
  ) {
    throw new Error("deployment identity or status is invalid");
  }
  if (
    !evidence.deploymentEvidenceId ||
    !evidence.buildId ||
    !evidence.clientId ||
    !evidence.publicationId ||
    !evidence.projectId ||
    !evidence.deploymentId
  ) {
    throw new Error("deployment identity is incomplete");
  }
  if (!SHA256.test(String(evidence.publicationSha256)))
    throw new Error("deployment publication digest is invalid");
  if (
    !SHA1.test(String(evidence.requestedCommitSha)) ||
    !SHA1.test(String(evidence.observedCommitSha))
  ) {
    throw new Error("deployment commit identity is invalid");
  }
  if (evidence.requestedCommitSha !== evidence.observedCommitSha)
    throw new Error("deployment commit correlation failed");
  if (!REPOSITORY.test(String(evidence.sourceRepository)) || !evidence.sourceBranch)
    throw new Error("deployment source identity is invalid");
  if (
    !["api", "deploy_hook"].includes(String(evidence.triggerMode)) ||
    !["preview", "production"].includes(String(evidence.target))
  ) {
    throw new Error("deployment trigger or target is invalid");
  }
  if (
    evidence.reportedTarget !== undefined &&
    evidence.reportedTarget !== null &&
    typeof evidence.reportedTarget !== "string"
  )
    throw new Error("deployment reportedTarget must be a string or null");
  try {
    const url = new URL(String(evidence.deploymentUrl));
    if (url.protocol !== "https:") throw new Error("deploymentUrl must use HTTPS");
  } catch {
    throw new Error("deploymentUrl must be HTTPS");
  }
  if (evidence.deploymentUrlReason !== undefined && !evidence.deploymentUrlReason)
    throw new Error("deploymentUrlReason is empty");
  if (
    !Array.isArray(evidence.aliases) ||
    evidence.aliases.some((alias) => typeof alias !== "string")
  )
    throw new Error("deployment aliases are invalid");
  if (!evidence.readyAt || Number.isNaN(Date.parse(evidence.readyAt)))
    throw new Error("deployment readyAt is invalid");
  if (evidence.probe !== undefined) {
    const probe = evidence.probe;
    if (
      probe.schema !== "website-bot.deployment-probe/v1" ||
      (probe.status !== "PASS" && probe.status !== "NOT_RUN") ||
      !SHA256.test(String(probe.reportSha256))
    )
      throw new Error("deployment probe summary is invalid");
    if (probe.status === "NOT_RUN" && !probe.notRunReason)
      throw new Error("a NOT_RUN deployment probe must state its reason");
  }
}
