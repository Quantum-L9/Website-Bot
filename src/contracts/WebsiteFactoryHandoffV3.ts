// L9_META: layer=contract, role=website_factory_handoff_builder, status=active, version=4.0.0

import {
  DEFAULT_MANAGED_MANIFEST_PATH,
  DEFAULT_REQUIRED_PATHS,
  type KeywordPriority,
  sealWebsiteFactoryHandoff,
  WEBSITE_FACTORY_HANDOFF_PROTOCOL,
  WEBSITE_FACTORY_HANDOFF_VERSION,
  type WebsiteFactoryHandoffPayload,
  type WebsiteFactoryHandoffV3,
} from "@quantum-l9/bot-interop";
import {
  clientGeographyFromSpec,
  reportGeographyWarnings,
} from "../intelligence/client-geography.js";
import type { DeployTarget, DomainSpec, QualityEvidence } from "../pipeline/BuildContext.js";
import type { ValidatedReleaseBundle } from "../pipeline/evidence/ValidatedReleaseBundle.js";

export {
  assertWebsiteFactoryHandoffV3,
  canonicalJson,
  digestHandoffPayload,
} from "@quantum-l9/bot-interop";
export {
  DEFAULT_MANAGED_MANIFEST_PATH,
  DEFAULT_REQUIRED_PATHS,
  type KeywordPriority,
  WEBSITE_FACTORY_HANDOFF_PROTOCOL,
  WEBSITE_FACTORY_HANDOFF_VERSION,
  type WebsiteFactoryHandoffV3,
};

export interface WebsiteFactoryHandoffBuildInput {
  domainSpec: DomainSpec;
  clientId: string;
  buildId: string;
  releaseBundle: ValidatedReleaseBundle;
  deployTarget: DeployTarget;
  qualitySummary: QualityEvidence;
  emittedAt?: string;
}

function hostnameOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
}

function keywordPriority(value: unknown): KeywordPriority {
  return value === "critical" || value === "high" || value === "low" ? value : "medium";
}

type TargetKeyword = WebsiteFactoryHandoffPayload["seo"]["target_keywords"][number];

/** The page the operator declared for a keyword (`seo_contract.route_targets`), if any. */
function declaredTargetPages(spec: DomainSpec): Map<string, string> {
  const slugs = new Set(spec.routes.map((route) => route.slug));
  const pages = new Map<string, string>();
  for (const target of spec.seo_contract?.route_targets ?? []) {
    if (!slugs.has(target.target_page)) continue;
    for (const keyword of target.keywords) {
      const key = keyword.trim().toLowerCase();
      if (!pages.has(key)) pages.set(key, target.target_page);
    }
  }
  return pages;
}

/** What the business sells, as declared: keywords of a client that declared none. */
function declaredOffers(spec: DomainSpec): string[] {
  const lines = spec.business_facts?.service_lines;
  const names = (Array.isArray(lines) ? lines : [lines]).flatMap((line) =>
    typeof line === "string" && line.trim() ? [line.trim()] : [],
  );
  return [...new Set(names)];
}

function buildTargetKeywords(spec: DomainSpec): TargetKeyword[] {
  const pages = declaredTargetPages(spec);
  return keywordsOf(spec).map((item) => {
    const page = item.target_page ?? pages.get(item.keyword.toLowerCase());
    return page === undefined ? item : { ...item, target_page: page };
  });
}

function keywordsOf(spec: DomainSpec): TargetKeyword[] {
  const raw = (spec.seo_contract as { target_keywords?: unknown } | undefined)?.target_keywords;
  if (Array.isArray(raw)) {
    const values = raw.flatMap((item): TargetKeyword[] => {
      if (typeof item === "string" && item.trim())
        return [{ keyword: item.trim(), priority: "medium" }];
      if (!item || typeof item !== "object") return [];
      const keyword = (item as { keyword?: unknown }).keyword;
      if (typeof keyword !== "string" || !keyword.trim()) return [];
      return [
        {
          keyword: keyword.trim(),
          priority: keywordPriority((item as { priority?: unknown }).priority),
        },
      ];
    });
    if (values.length > 0) return values;
  }
  // No place is added to either: the market says where a ranking is read, and a
  // state after a page title ("About TN") is not something people search for.
  const offers = declaredOffers(spec);
  if (offers.length > 0) return offers.map((keyword) => ({ keyword, priority: "medium" }));
  return spec.routes.map((route) => ({
    keyword: route.title.trim(),
    priority: "medium",
    target_page: route.slug,
  }));
}

function buildCompetitorUrls(spec: DomainSpec): string[] {
  const raw = (spec.seo_contract as { competitor_urls?: unknown } | undefined)?.competitor_urls;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value): string[] => {
    if (typeof value !== "string") return [];
    try {
      return [new URL(value).toString()];
    } catch {
      return [];
    }
  });
}

function requiredString(value: string | undefined, field: string): string {
  if (!value?.trim()) throw new Error(`${field} is required for the v3 handoff`);
  return value.trim();
}

export function buildWebsiteFactoryHandoffV3(
  input: WebsiteFactoryHandoffBuildInput,
): WebsiteFactoryHandoffV3 {
  const {
    domainSpec,
    clientId,
    buildId,
    releaseBundle,
    deployTarget,
    qualitySummary,
    emittedAt = new Date().toISOString(),
  } = input;
  const buildProof = releaseBundle.buildProof;
  const publication = releaseBundle.publicationEvidence;
  const deployment = releaseBundle.deploymentEvidence;
  const receipt = releaseBundle.releaseReceipt;

  if (!releaseBundle.validation.valid)
    throw new Error("v3 handoff requires a valid release evidence bundle");
  if (releaseBundle.index.mode !== "end-to-end")
    throw new Error("v3 handoff requires end-to-end evidence mode");
  if (!buildProof || !publication || !deployment)
    throw new Error("v3 handoff requires build, publication, and deployment evidence");
  if (receipt.status !== "succeeded" || receipt.missing_gates.length > 0)
    throw new Error("release receipt is not complete");
  if (qualitySummary.visualQa !== "passed" || receipt.qa.visual_qa !== "passed")
    throw new Error("v3 handoff requires passed visual QA");
  if (clientId !== releaseBundle.index.client_id || buildId !== releaseBundle.index.build_id)
    throw new Error("handoff identity differs from the release bundle");
  if (domainSpec.client_id !== clientId)
    throw new Error("DomainSpec client identity differs from the release bundle");

  const githubCredentialRef =
    deployTarget.seoBotGithubCredentialRef ??
    process.env.SEO_BOT_SITE_GITHUB_CREDENTIAL_REF ??
    "env://SEO_BOT_SITE_GITHUB_TOKEN";
  const deployHookRef =
    deployTarget.seoBotVercelDeployHookRef ?? process.env.SEO_BOT_SITE_VERCEL_HOOK_REF;
  const deploymentUrl = requiredString(deployment.deploymentUrl, "deployment.deploymentUrl");
  const vercelProjectId = requiredString(deployment.projectId, "deployment.projectId");
  const { geography, warnings } = clientGeographyFromSpec(domainSpec);
  reportGeographyWarnings(clientId, warnings);
  const declaredCity = (domainSpec.seo_contract as { city?: unknown } | undefined)?.city;
  const city =
    geography.primary_city?.city ?? (typeof declaredCity === "string" ? declaredCity.trim() : "");

  const payload: WebsiteFactoryHandoffPayload = {
    protocol: WEBSITE_FACTORY_HANDOFF_PROTOCOL,
    schema_version: WEBSITE_FACTORY_HANDOFF_VERSION,
    contract_id: `${clientId}:${buildId}:${publication.commitSha}`,
    emitted_at: emittedAt,
    client: {
      id: clientId,
      domain: hostnameOf(deploymentUrl),
      name: domainSpec.business_name,
      industry: domainSpec.vertical,
      ...(city ? { city } : {}),
      ...(geography.primary_state ? { state: geography.primary_state } : {}),
    },
    geography,
    seo: {
      target_keywords: buildTargetKeywords(domainSpec),
      competitor_urls: buildCompetitorUrls(domainSpec),
    },
    site: {
      repository: {
        provider: "github",
        full_name: publication.repository,
        ...(publication.repositoryId ? { repository_id: publication.repositoryId } : {}),
        branch: publication.branch,
        commit_sha: publication.commitSha,
        source_digest: publication.sourceDigest,
        managed_manifest_path: DEFAULT_MANAGED_MANIFEST_PATH,
        editable_root: "src/pages",
        page_path_strategy: "directory-index-astro",
      },
      deployment: {
        provider: "vercel",
        project_id: vercelProjectId,
        deployment_id: deployment.deploymentId,
        deployment_url: deploymentUrl,
        state: "READY",
        requested_commit_sha: deployment.requestedCommitSha,
        observed_commit_sha: deployment.observedCommitSha,
      },
      maintenance: {
        enabled: true,
        transport: "github-contents-api",
        github_credential_ref: githubCredentialRef,
        ...(deployHookRef ? { vercel_deploy_hook_ref: deployHookRef } : {}),
        required_paths: [...DEFAULT_REQUIRED_PATHS],
      },
    },
    proof: {
      receipt_id: receipt.receipt_id,
      receipt_status: "succeeded",
      source_digest: receipt.correlation.source_digest,
      dist_digest: requiredString(
        receipt.correlation.dist_digest,
        "receipt.correlation.dist_digest",
      ),
      local_build_status: "passed",
      publication_status: "passed",
      deployment_status: "passed",
    },
  };
  return sealWebsiteFactoryHandoff(payload);
}
