import type {
  CompetitiveLandscapeArtifact,
  FirstPartyAuthorityRecord,
  PageContentContractArtifact,
  SEOContentBlueprintArtifact,
  SEOContentBlueprintRequestRoute,
  StructuredContentPackageArtifact,
  VerifiedBusinessFact,
  WebsiteBuildBlueprintArtifact,
} from "@quantum-l9/bot-interop";
import type { ResearchContext } from "./research-context.js";

export interface CompetitiveLandscapeRequest {
  client_id: string;
  build_id: string;
  /**
   * Website-Bot's id for this run, echoed by SEO-Bot as the audit's run_id so
   * both bots' evidence correlate. Stable for the whole build (all legs and
   * resumes); the HTTP client sends the build id when it is omitted.
   */
  run_ref?: string;
  market: {
    niche: string;
    country: string;
    language: string;
    device: "desktop" | "mobile";
    location_name?: string;
  };
  /**
   * Legacy path only: operator-declared `seo_contract.target_keywords`, sent
   * when no `research_context` can be built. Absent whenever
   * `research_context` is present: SEO-Bot then derives the seeds and their
   * intent (F-003). Never a route title or navigation label.
   */
  seed_queries?: string[];
  /**
   * Client authority SEO-Bot derives research queries from (F-003),
   * `l9.research-context/v1`. Absent when the spec declares no offer.
   */
  research_context?: ResearchContext;
  /**
   * The client's own domains from verified spec identity, which must never
   * become competitive donors (F-006).
   */
  operator_exclusions: string[];
  desired_donor_count: number;
}

export interface SEOContentBlueprintRequest {
  client_id: string;
  build_id: string;
  /**
   * Website-Bot's id for this run, echoed by SEO-Bot as the audit's run_id so
   * both bots' evidence correlate. Stable for the whole build (all legs and
   * resumes); the HTTP client sends the build id when it is omitted.
   */
  run_ref?: string;
  /** Exclusive with first_party_authority. Present only when research was requested. */
  competitive_landscape?: CompetitiveLandscapeArtifact;
  /** Exclusive with competitive_landscape. Present only when research was not requested. */
  first_party_authority?: FirstPartyAuthorityRecord;
  /**
   * SEO-Bot does not consume WebsiteBuildBlueprint.
   * It receives route identity (with the slots each route can present)
   * and verified business truth, preserving independent authority.
   */
  routes: SEOContentBlueprintRequestRoute[];
  business_facts: VerifiedBusinessFact[];
  /**
   * The operator's copy guardrails, resolved to prose phrases. SEO-Bot checks
   * blueprint requirements against the same restrictions the contract compiler
   * later adds, so a blueprint cannot pass upstream and become unsatisfiable.
   */
  seo_config?: {
    brand_voice?: string;
    forbidden_claims?: string[];
    aeo_geo_enabled?: boolean;
    notes?: string;
  };
}

export interface StructuredContentRequest {
  client_id: string;
  build_id: string;
  /**
   * Website-Bot's id for this run, echoed by SEO-Bot as the audit's run_id so
   * both bots' evidence correlate. Stable for the whole build (all legs and
   * resumes); the HTTP client sends the build id when it is omitted.
   */
  run_ref?: string;
  page_content_contract: PageContentContractArtifact;
}

/** Machine-authenticated readiness snapshot returned by the SEO-Bot preflight. */
export interface SeoBotPreflightResult {
  status: string;
  service: string;
  version: string;
  bot_interop_version: string;
  /** Informational during the DeepSeek cutover. Not a readiness or compatibility veto. */
  llm_router_version?: string;
  /** Server-side stamps and oracle checks carried by the producer's report. */
  produced_at?: string;
  preflight_id?: string;
  checks?: Array<{ name: string; status: string; detail: string }>;
  capabilities: {
    competitive_landscape: boolean;
    seo_content_blueprint: boolean;
    structured_content: boolean;
  };
  configuration: {
    dataforseo_configured: boolean;
    llm_provider_configured: boolean;
  };
}

/** Typed preflight failure carrying the mapped SEO_BOT_* failure code. */
export class SeoBotPreflightError extends Error {
  readonly code: "SEO_BOT_UNREACHABLE" | "SEO_BOT_AUTH_FAILED" | "SEO_BOT_CAPABILITY_MISMATCH";
  constructor(code: SeoBotPreflightError["code"], message: string) {
    super(message);
    this.name = "SeoBotPreflightError";
    this.code = code;
  }
}

/**
 * One provider attempt as SEO-Bot publishes it in
 * `l9.seo-bot-provider-attempts/v1` (SEO-Bot src/build-intelligence/
 * provider-attempts.ts). `cost_usd` is null when SEO-Bot could not price it.
 */
export interface SeoBotProviderAttemptReceipt {
  attempt_id: string;
  operation: string;
  purpose: string;
  batch: string | null;
  attempt: "initial" | "repair";
  transport_retry: number;
  provider: string;
  model: string;
  policy: string;
  temperature: number | null;
  max_tokens: number;
  dispatched: boolean;
  duration_ms: number | null;
  finish_reason: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  reasoning_tokens: number | null;
  cost_usd: number | null;
  pricing_basis: string;
  outcome: string;
}

/** SEO-Bot's per-run provider attempts, failed legs included. */
export interface SeoBotProviderAttemptsDocument {
  schema: "l9.seo-bot-provider-attempts/v1";
  run_id: string;
  client_id: string;
  build_id: string;
  produced_at: string;
  attempt_count: number;
  attempts: SeoBotProviderAttemptReceipt[];
  spend_usd: number;
  unpriced_attempt_count: number;
  leg_failures: Array<{
    leg: "competitive_landscape" | "seo_content_blueprint" | "structured_content";
    code: string;
    operation: string | null;
    batch: string | null;
  }>;
}

/**
 * The outcome of reading a run's provider attempts. A read that fails is a
 * typed "unavailable" with its reason; it is never an empty document.
 */
export type SeoBotProviderAttemptsRead =
  | { status: "ok"; document: SeoBotProviderAttemptsDocument }
  | { status: "unavailable"; reason: string; http_status?: number };

export interface SeoBuildIntelligencePort {
  createCompetitiveLandscape(
    request: CompetitiveLandscapeRequest,
  ): Promise<CompetitiveLandscapeArtifact>;

  createSEOContentBlueprint(
    request: SEOContentBlueprintRequest,
  ): Promise<SEOContentBlueprintArtifact>;

  createStructuredContent(
    request: StructuredContentRequest,
  ): Promise<StructuredContentPackageArtifact>;

  /**
   * Machine-authenticated REDESIGN preflight: health reachability plus the
   * build-intelligence readiness snapshot. Throws {@link SeoBotPreflightError}
   * with one of the four SEO_BOT_* failure codes on any failure.
   */
  preflight(options?: { requireMarketResearch?: boolean }): Promise<SeoBotPreflightResult>;

  /**
   * Read the run's provider attempts (SEO-Bot's existing run-evidence route,
   * addressed by the build's own client and build id). Makes no LLM and no
   * paid provider call. Never throws; failure is a typed "unavailable".
   */
  readProviderAttempts?(clientId: string, buildId: string): Promise<SeoBotProviderAttemptsRead>;
}

/**
 * Boundary helper for callers that want to explicitly prove a
 * WebsiteBuildBlueprint belongs to the same CompetitiveLandscape before
 * compiling content.
 */
export function assertWebsiteBlueprintLandscape(
  websiteBlueprint: WebsiteBuildBlueprintArtifact,
  competitiveLandscape: CompetitiveLandscapeArtifact,
): void {
  const expected = competitiveLandscape.artifact_id;
  const actual = websiteBlueprint.payload.provenance.competitive_landscape_ref?.artifact_id;
  if (actual !== expected) {
    throw new Error(
      "INTEL_INPUT_HASH_MISMATCH: WebsiteBuildBlueprint references a different CompetitiveLandscape.",
    );
  }
}
