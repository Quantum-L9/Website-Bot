// L9_META: layer=pipeline, role=context_carrier, status=active, version=3.1.0
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import type {
  CompetitiveLandscapeArtifact,
  FirstPartyAuthorityRecord,
  PageContentContractArtifact,
  SEOContentBlueprintArtifact,
  StructuredContentPackageArtifact,
  WebsiteBuildBlueprintArtifact,
} from "@quantum-l9/bot-interop";
import type { DesignReferenceAcquisitionManifest } from "../intelligence/DesignReferenceAcquisition.js";
import type { AcceptedDonorEvidence } from "../intelligence/DonorIngestion.js";
import type {
  ClientVision,
  DesignReferenceIntelligence,
  DesignReferenceSet,
} from "../intelligence/design-authority.js";
import type { ImprovementSnapshot } from "../intelligence/improvement-snapshot.js";
import type { SeoBotPreflightResult } from "../intelligence/SeoBuildIntelligencePort.js";
import type { ProvisioningReceipt, ProvisioningSpec } from "../provisioning/types.js";
import type { WebsiteFactoryLLM } from "../services/llm.js";
import type { BuildIntent } from "./BuildIntent.js";
import type { AssemblyManifest } from "./evidence/AssemblyManifest.js";
import type { BuildProof } from "./evidence/BuildProof.js";
import type { DeploymentEvidence } from "./evidence/DeploymentEvidence.js";
import type { EvidenceIndex } from "./evidence/EvidenceIndex.js";
import type { EvidenceStore } from "./evidence/EvidenceStore.js";
import type { ImageAssetManifest, ResolvedImageAsset } from "./evidence/ImageAssetManifest.js";
import type { ImageAssetPlan } from "./evidence/ImageAssetPlan.js";
import type { PublicationEvidence } from "./evidence/PublicationEvidence.js";
import type { ReadinessObservations } from "./evidence/ReadinessLadder.js";
import type { RealizationEvidence } from "./evidence/RealizationEvidence.js";
import type { EvidenceGateStatus, ReleaseReceipt } from "./evidence/ReleaseReceipt.js";
import type { SourceSiteManifest } from "./evidence/SourceSiteManifest.js";
import type { SpendLedger } from "./SpendLedger.js";

export type ExecutionMode = "plan" | "local-proof" | "publish-proof" | "end-to-end";

export interface DeployTarget {
  githubRepo: string;
  githubRepoId?: string;
  sourceBranch: string;
  publishCredentialRef?: string;
  vercelProjectId?: string;
  vercelDeployHook?: string;
  seoBotGithubCredentialRef?: string;
  seoBotVercelDeployHookRef?: string;
}

export interface SeoRouteTarget {
  cluster_name: string;
  target_page: string;
  intent: string;
  keywords: string[];
}

/**
 * A contact form hosted by a third-party form provider and embedded on the
 * client's contact page. The provider owns submission and storage, so there is
 * no form action to test-submit; LeadEndpointVerificationStage checks the
 * embed address's shape instead (lane DES-1, operator decision D15).
 */
export interface ContactFormSpec {
  provider: "cognito_forms";
  /**
   * The form's published embed address, as it appears in the provider's
   * iframe embed code (Cognito Forms: https://www.cognitoforms.com/f/<key>/<form-number>).
   * Absent until the operator supplies it; the contact page then offers email.
   */
  embed_url?: string;
  /**
   * The client's lead form file (website-bot.lead-form/v1), a path from the repository's root. The
   * spec loader reads paths and unbound_note from it (src/realization/leadForm.ts), so neither is
   * written here as well.
   */
  lead_form?: string;
  /** With lead_form: the published address of each path's provider form, by path code. All or none. */
  embed_urls?: Record<string, string>;
  /**
   * One form for each kind of inquiry, in the order the contact page offers them, in place of
   * embed_url. `id` is the fragment a link to that form carries.
   */
  paths?: ContactFormPath[];
  /**
   * What the contact page says in place of the forms while no path has an embed_url: the paths are
   * decided, and their provider is not connected yet. Never shown beside a working form.
   */
  unbound_note?: string;
  /** True: an embedded form takes the site's colours and corners, and its frame the form's height. */
  match_site_style?: boolean;
}

export interface ContactFormPath {
  id: string;
  label: string;
  /** Every path has one, or none has. */
  embed_url?: string;
  /** Shown over the note while the path has no form. */
  heading?: string;
  intro?: string;
}

export interface SeoContract {
  site_url?: string;
  phone?: string;
  lead_form_action?: string;
  /** The client's public contact address, shown and linked as mailto on the contact route. */
  contact_email?: string;
  /** The route that carries the contact action; the primary CTA leads here. */
  contact_route?: string;
  contact_form?: ContactFormSpec;
  target_keywords?: string[];
  route_targets?: SeoRouteTarget[];
}

export type SemanticDisposition = "RUNTIME" | "GATE" | "PROVENANCE";

export interface SemanticProvenance {
  source_spec_version: string;
  compiler_version: string;
  runtime_authority_paths: string[];
  gate_paths: string[];
  provenance_paths: string[];
}

export interface ValuePropositionContract {
  status: "locked" | "draft";
  target_customer: string[];
  problem: string[];
  outcome: string[];
  mechanism: string[];
  differentiators: string[];
  reasons_to_believe: string[];
  boundaries: string[];
}

/** One heading of the footer and the routes under it. */
export interface FooterGroup {
  label: string;
  routes: string[];
}

export interface ConversionAuthority {
  primary_action: string;
  /**
   * The label of an action that serves every kind of visitor: it leads to the contact page as a whole.
   * The navigation shows it in place of the primary action.
   */
  contact_label?: string;
  secondary_actions: string[];
  cta_library: string[];
}

export interface ContentGuardrails {
  forbidden_claims: string[];
}

/** Source website to crawl for reusable assets. Off unless explicitly enabled. */
export interface SourceSiteSpec {
  url: string;
  enabled?: boolean;
  maxPages?: number;
  maxDepth?: number;
  allowSubdomains?: boolean;
  captureScreenshots?: boolean;
  downloadImages?: boolean;
}

/** An operator-supplied image, resolved before any crawl or generation. */
export interface ProvidedImageSpec {
  id: string;
  path: string;
  altText?: string;
  /** What a visitor has to be told about the picture wherever it is shown. */
  disclosure?: string;
  intendedPlacement?: string;
}

/** A file a visitor can download, published byte for byte under /downloads/. */
export interface DownloadSpec {
  id: string;
  path: string;
  /** The words of its link; they name the file type. */
  label: string;
  /** Where the link stands: a route and one content section of it. */
  route: string;
  section: string;
}

/** A desired image position on the generated site, and how to fill it. */
export interface ImageSlotSpec {
  id: string;
  placement: string;
  required: boolean;
  preferredSources?: Array<"provided" | "source-site" | "generated">;
  altText?: string;
  aspectRatio?: string;
  imageSize?: "1K" | "2K" | "4K";
  /** Drawn as wide as the screen, whatever its role: it keeps the widest rendition. */
  spansScreen?: boolean;
  /**
   * What an unplaced client picture must show to suit this slot, when the slot's brief was written
   * for a generator and so says how a picture should look, not what it is of. Empty matches nothing.
   */
  suits?: string;
  /** The picture the presentation names for this slot, by id; no other one serves it. */
  chosen?: string;
  generation?: {
    intent: string;
    subject?: string;
    composition?: string;
    style?: string;
    palette?: string;
    exclusions?: string[];
    /** The frame and the description a presentation gives the picture; the slot's own win. */
    aspectRatio?: string;
    altText?: string;
  };
}

/**
 * Asset inputs and desired image slots. Kept deliberately separate from routes
 * and SEO: source inputs (what exists) never conflate with image slots (what the
 * generated site needs). Absent for text-only builds, which must be unaffected.
 */
export interface AssetSpec {
  sourceSite?: SourceSiteSpec;
  providedImages?: ProvidedImageSpec[];
  downloads?: DownloadSpec[];
  imageSlots?: ImageSlotSpec[];
  generation?: {
    enabled: boolean;
    model?: string;
    budgetUsd?: number;
    promptCompiler?: "default" | "igor-motif";
  };
}

export interface DomainSpec {
  client_id: string;
  business_name: string;
  /** The language the site is written in, a BCP 47 tag ("en", "es-MX"). Absent: English. */
  language?: string;
  vertical: string;
  geography: {
    states: string[];
    primary_state: string;
    /** Offices the operator declared, never derived from the states or service areas. */
    physical_locations?: Array<{ city: string; state: string }>;
    /** False: where the business works is not confirmed, so the site's structured data omits it. */
    publish_service_area?: boolean;
  };
  design: {
    status: "resolved" | "pending";
    palette?: Record<string, string>;
    fonts?: Record<string, string>;
  };
  routes: Array<{
    slug: string;
    title: string;
    components: string[];
    purpose?: string;
    template?: string;
    priority?: number;
    noindex?: boolean;
  }>;
  seo_contract?: SeoContract;
  /** Operator-verified business facts (frozen case authority). Each key
   * becomes a VerifiedBusinessFact; values may be string | boolean | number
   * | string[]. Literal phrases here are what claim grounding validates
   * against (e.g. hours: "24/7", free_inspection: true). */
  business_facts?: Record<string, string | boolean | number | string[]>;
  /** First-party commercial authority compiled from the rich source. */
  value_proposition?: ValuePropositionContract;
  conversion_authority?: ConversionAuthority;
  /** The footer's routes under headings; every route the footer lists stands in exactly one. */
  footer_groups?: FooterGroup[];
  content_guardrails?: ContentGuardrails;
  semantic_provenance?: SemanticProvenance;
  wom_flags?: Array<{ key: string; value: string; severity: "error" | "warning" | "info" }>;
  deploy?: {
    github_repo: string;
    github_repo_id?: string;
    source_branch?: string;
    publish_credential_ref?: string;
    vercel_project_id?: string;
    vercel_deploy_hook?: string;
    seo_bot_github_credential_ref?: string;
    seo_bot_vercel_deploy_hook_ref?: string;
  };
  provision?: ProvisioningSpec;
  assets?: AssetSpec;
  /** Transformation intent. Legacy specs default to COPY; REDESIGN_IMPROVE must be explicit. */
  build_intent?: "COPY" | "REDESIGN_IMPROVE";
  /**
   * Opt-in SERP donor research. Only `"requested"` buys a competitive
   * landscape. Absence means the domain spec is sufficient authority.
   */
  market_research?: "requested" | "not_requested";
  /**
   * Explicit client design intent (ADR-0018, WBV2-003). Resolved into
   * `ClientVision`, which outranks any inferred source/donor/reference
   * observation. Omit the block entirely when the client stated nothing —
   * a declared but empty vision is rejected rather than silently ignored.
   */
  client_vision?: ClientVisionSpec;
  /**
   * Design references the operator accepted or rejected on the client's
   * behalf (WBV2-004). Accepted references contribute abstracted principles
   * only; raw copy, markup, CSS and imagery never transfer.
   */
  design_references?: DesignReferenceSpec[];
}

/** Raw first-party client design intent, as written in the spec. */
export interface ClientVisionSpec {
  desired_outcomes?: string[];
  brand_attributes?: string[];
  visual_preferences?: string[];
  liked_examples?: string[];
  disliked_examples?: string[];
  preserve?: string[];
  change?: string[];
  conversion_priorities?: string[];
  explicit_constraints?: string[];
  /** Explicit client color intent — the only client-side palette authority. */
  palette?: Record<string, string>;
}

/** Raw first-party design reference entry, as written in the spec. */
export interface DesignReferenceSpec {
  reference_id: string;
  url?: string;
  /** Defaults to accepted; set false with a rejection_reason to record a rejection. */
  accepted?: boolean;
  selection_reason?: string;
  rejection_reason?: string;
  evidence_refs?: string[];
  principles?: {
    layout?: string[];
    hierarchy?: string[];
    interaction?: string[];
    density?: string[];
    typography?: string[];
    imagery?: string[];
    conversion?: string[];
    positive?: string[];
    negative?: string[];
  };
}

/** A resolved image as exposed to the generated Astro site's siteConfig. */
export interface SiteImageEntry {
  src: string;
  alt: string;
  width: number;
  height: number;
  source: "provided" | "source-site" | "generated";
  /** Narrower renditions of `src` for the <img srcset>, ascending by width. */
  variants?: Array<{ src: string; width: number }>;
}

/**
 * A placement filled by a built-in static conceptual illustration (operator
 * decision D1): the template renders it as inline SVG; there is no file.
 */
export interface SiteIllustrationEntry {
  illustrationId: string;
  source: "static-illustration";
}

export interface SiteConfig {
  businessName: string;
  siteUrl: string;
  vertical: string;
  clientId: string;
  namespace: string;
  geography: { primaryState: string; states: string[] };
  nav: Array<{ href: string; label: string }>;
  schemas: { siteWide: object[]; perRoute: Record<string, object[]> };
  designTokens: Record<string, string>;
  leadFormAction?: string;
  phone?: string;
  /** Resolved images keyed by placement (e.g. "global:logo", "/:hero"). */
  images?: Record<string, SiteImageEntry>;
  /** Static conceptual illustrations keyed by placement (only "/:hero"). */
  illustrations?: Record<string, SiteIllustrationEntry>;
  /** Extra source-site photos (gallery/work) not assigned to a slot. */
  galleryImages?: SiteImageEntry[];
  /** Every published route (href + title) for footer sitemap / section grids. */
  routes: Array<{ href: string; title: string }>;
}

export interface QualityEvidence {
  seoBaseline: EvidenceGateStatus;
  visualQa: EvidenceGateStatus;
}

/**
 * Lead-capture verification evidence (LeadEndpointVerificationStage).
 * verified: the configured HTTPS action accepted a test submission;
 * not_configured: no action; failed: not HTTPS, unreachable or rejected;
 * skipped: plan/dry-run, nothing sent.
 */
export interface LeadCaptureVerification {
  schema: "website-bot.lead-capture-verification/v1";
  buildId: string;
  clientId: string;
  status: "verified" | "not_configured" | "failed" | "skipped";
  method: "test_submission" | "none";
  /** The exact action the template would render; undefined when not configured. */
  endpoint?: string;
  /** Origin of the endpoint (no path or query) for receipts. */
  endpointOrigin?: string;
  httpStatus?: number;
  reason: string;
  /** Marker carried by the test submission so the receiver can discard it. */
  testMarker: string;
  checkedAt: string;
  /** sha256 of the canonical JSON of every other field. */
  digest: string;
}

/** One contact action and the check that admitted or refused it; `reason` says what was checked. */
export interface ContactActionCheck {
  subject: "embedded_form" | "email" | "route";
  /** `skipped`: a well-formed embed address that this run did not request (plan, dry run). */
  status: "verified" | "failed" | "skipped" | "not_configured";
  reason: string;
  /** The provider's answer to the embed address, when it was requested and answered. */
  httpStatus?: number;
}

/** One of several forms on the contact page, as its provider served it to this run. */
export interface VerifiedFormPath {
  id: string;
  label: string;
  embedUrl: string;
}

/**
 * LeadEndpointVerificationStage's record of the contact action the contact
 * route may render: a provider-hosted embedded form, else a mailto address.
 * The form's address must answer with a page at its provider; the email's is
 * checked by format. Nothing is submitted or sent, so delivery is not tested.
 */
export interface ContactActionVerification {
  schema: "website-bot.contact-action-verification/v1";
  buildId: string;
  clientId: string;
  status: "verified" | "not_configured" | "failed";
  /** The action the contact route renders; "none" unless status is verified. */
  kind: "embedded_form" | "email" | "none";
  route?: string;
  provider?: ContactFormSpec["provider"];
  embedUrl?: string;
  /** The forms of a contact page that offers one for each kind of inquiry; every one answered. */
  paths?: VerifiedFormPath[];
  email?: string;
  checks: ContactActionCheck[];
  reason: string;
  checkedAt: string;
  /** sha256 of the canonical JSON of every other field. */
  digest: string;
}

export interface BuildContext {
  buildId: string;
  clientId: string;
  domainSpec: DomainSpec;
  /** The DomainSpec file this run loaded (set by DomainSpecLoaderStage). */
  domainSpecPath?: string;
  dryRun: boolean;
  mode: ExecutionMode;
  autoRegisterSeoBot: boolean;
  llm: WebsiteFactoryLLM;
  outputDir: string;
  designTokens?: Record<string, string>;
  siteConfig?: SiteConfig;
  /** In-memory evidence fields are caches only. EvidenceStore is authoritative. */
  assemblyManifest?: AssemblyManifest;
  /** Set by CompilerRealizationStage: the verified record of the compiler run (C11 L6 6c). */
  realizationEvidence?: RealizationEvidence;
  buildProof?: BuildProof;
  publicationEvidence?: PublicationEvidence;
  deploymentEvidence?: DeploymentEvidence;
  releaseReceipt?: ReleaseReceipt;
  releaseReceiptPath?: string;
  /** Set by LeadEndpointVerificationStage; absent means no verification ran. */
  leadCaptureVerification?: LeadCaptureVerification;
  /** Set by LeadEndpointVerificationStage; the contact route's verified action. */
  contactActionVerification?: ContactActionVerification;
  provisioningReceipt?: ProvisioningReceipt;
  evidenceStore: EvidenceStore;
  evidenceIndex: EvidenceIndex;
  resume: boolean;
  /**
   * Whether the operator started this run as a resume. The runner records it
   * once, before any stage runs, and never revokes it for a refused checkpoint
   * (a stage version bump, a changed dependency or assembly context): those
   * end checkpoint reuse (`resume`), not the build's right to reuse the sealed
   * intelligence it already bought. It is revoked only when a completed stage
   * is bound to a different spec. Absent for callers that drive a stage
   * directly; `resumeIntended` then falls back to `resume`.
   */
  resumeIntent?: boolean;
  /**
   * Persisted per-build spend ledger (build-economics.json). When present the
   * runner admits every paid call/stage against the build cap and enforces
   * strict resume (fail closed on missing/corrupt checkpoints). Absent for
   * plan mode and for callers that drive the runner directly.
   */
  spendLedger?: SpendLedger;
  /** The accepted SEO-Bot proposals this build answers (`--improvements`), for the handoff only. */
  improvementSnapshot?: ImprovementSnapshot;
  qualityEvidence: QualityEvidence;
  /**
   * Readiness levels this build observed (src/pipeline/evidence/ReadinessLadder.ts).
   * Stages record only what they judged; every other level is NOT_RUN in the
   * release receipt, never inferred from another level.
   */
  readiness?: ReadinessObservations;
  buildIntent: BuildIntent;
  websiteBlueprint?: WebsiteBuildBlueprintArtifact;
  /**
   * Successful machine-authenticated SEO-Bot readiness proof for this run,
   * produced by the seo-build-intelligence-preflight stage before the first
   * paid build-intelligence call. Its absence is a hard failure downstream.
   */
  seoBuildIntelligencePreflight?: SeoBotPreflightResult;
  /** Resolved explicit client design intent (WBV2-003). */
  clientVision?: ClientVision;
  /** Acquisition + analysis ledger for client-supplied design references. */
  designReferenceAcquisition?: DesignReferenceAcquisitionManifest;
  /** Resolved accepted/rejected design reference portfolio (WBV2-004). */
  designReferenceSet?: DesignReferenceSet;
  /** Abstracted design principles derived from the accepted references. */
  designReferenceIntelligence?: DesignReferenceIntelligence;
  competitiveLandscape?: CompetitiveLandscapeArtifact;
  /**
   * Present only when the spec did not request market research. Mutually
   * exclusive with {@link competitiveLandscape}.
   */
  firstPartyAuthority?: FirstPartyAuthorityRecord;
  /** Server-side ordering stamps proving preflight preceded the first SEO build-intelligence call. */
  seoBotOrdering?: {
    preflight_produced_at: string;
    landscape_produced_at: string;
  };
  acceptedDonors?: AcceptedDonorEvidence[];
  seoContentBlueprint?: SEOContentBlueprintArtifact;
  pageContentContract?: PageContentContractArtifact;
  structuredContentPackage?: StructuredContentPackageArtifact;
  redesignCounters?: {
    pageContentContractLlmCalls: number;
    legacyContentGenerationCalls: number;
    redesignSchemaLlmCalls: number;
  };
  pccDeterminism?: {
    digestRun1: string;
    digestRun2: string;
    sameSemanticInputSameDigest: boolean;
  };
  goldenRun?: {
    casePath: string;
    oraclePath: string;
    identityManifestPath: string;
    runtimeEvidenceOutputPath: string;
    seoLlmAuditPath?: string;
  };
  sourceAssetDecisions?: Array<{
    assetPath: string;
    decision: "SELECTED" | "REJECTED";
    reason: string;
    slotId?: string;
  }>;
  distDir?: string;
  deployTarget?: DeployTarget;
  deploymentUrl?: string;
  sourceCommitSha?: string;
  generatedContent: Map<string, string>;
  generatedSchemas: Map<string, object>;
  sourceSiteManifest?: SourceSiteManifest;
  imageAssetPlan?: ImageAssetPlan;
  imageAssetManifest?: ImageAssetManifest;
  resolvedImages?: Map<string, ResolvedImageAsset>;
  imageProvenanceWarnings?: string[];
  renderedSiteValidationPath?: string;
  /** Rendered-site quality report written by SiteQualityCheckStage. */
  siteQualityReportPath?: string;
  baselineRanks?: Record<string, number | null>;
  visualQaPassed: boolean;
  unresolvedErrorFlags?: string[];
  stageResults: Map<string, { ok: boolean; skipped?: boolean; error?: string }>;
  startedAt: Date;
}

/** safePathSegment's limit: build ids name on-disk directories. */
const BUILD_ID_MAX_LENGTH = 128;

// Per-process random base plus a counter: ids minted in the same millisecond
// differ within a process (the counter) and across processes (the base).
let buildIdSequence = randomBytes(4).readUInt32BE(0);

/**
 * `<clientId>-<epoch ms>-<8 hex>`. The prefix is unchanged; the suffix keeps
 * builds that start in the same millisecond (parallel tests, fan-out runs)
 * from sharing an id and so an on-disk build directory. Every character stays
 * within safePathSegment's alphabet, and the id within its 128-character limit.
 */
export function makeBuildId(clientId: string): string {
  buildIdSequence = (buildIdSequence + 1) >>> 0;
  const suffix = `-${Date.now()}-${buildIdSequence.toString(16).padStart(8, "0")}`;
  // safePathSegment admits at most 128 characters. A long client id gives up
  // its tail rather than the timestamp or the uniqueness suffix, so every id
  // the old `<clientId>-<ms>` form could hold still fits.
  return `${clientId.slice(0, Math.max(1, BUILD_ID_MAX_LENGTH - suffix.length))}${suffix}`;
}

/** Per-build on-disk root for staged images/manifests. Scoped by buildId so concurrent builds (and parallel tests) cannot clobber each other. */
export function clientAssetRoot(ctx: Pick<BuildContext, "clientId" | "buildId">): string {
  return resolve("build", "assets", ctx.clientId, ctx.buildId);
}

/** Client-scoped cache that survives new buildIds. */
export function clientPersistentAssetRoot(ctx: Pick<BuildContext, "clientId">): string {
  return resolve("build", "assets", ctx.clientId, "_cache");
}

/**
 * True when this run was started as a resume of its build, whatever became of
 * individual stage checkpoints since. Sealed-artifact reuse keys on this plus
 * the artifacts' own identity and lineage checks, never on the mutable
 * `resume` flag the runner clears at the resume frontier.
 */
export function resumeIntended(ctx: Pick<BuildContext, "resume" | "resumeIntent">): boolean {
  return ctx.resumeIntent ?? ctx.resume;
}
