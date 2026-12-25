// L9_META: layer=service, role=image_asset_planner, status=active, version=1.0.0
//
// Deterministic slot → source resolution. Given the declared image slots, the
// provided-image inventory, and the source-site candidates, decide which source
// fills each slot. Selection is deterministic and LLM-free: candidates are
// scored on placement, aspect ratio, resolution, and alt-text signals, and the
// configured source precedence (provided → source-site → generated) breaks ties.
// The required home hero alone has one further, last-resort fill: the built-in
// static conceptual illustration (operator decision D1), used only when no
// provided or source-site image qualifies and generation cannot run for it.
// Ambiguous semantic ranking is a later, optional refinement — never basic
// filtering.

import type { ImageSlotSpec } from "../../pipeline/BuildContext.js";
import {
  HOME_HERO_ILLUSTRATION_ID,
  type ImageAssetPlan,
  type ImageAssetResolution,
  type ImageGenerationBrief,
  illustrationFitsVertical,
  type PlannedImageAsset,
  STATIC_ILLUSTRATION_PLACEMENT,
} from "../../pipeline/evidence/ImageAssetPlan.js";
import type { IngestedImage } from "../../pipeline/evidence/SourceSiteManifest.js";

export const IMAGE_ASSET_PLAN_VERSION = "1.0.0";
const DEFAULT_PRECEDENCE: Array<"provided" | "source-site" | "generated"> = [
  "provided",
  "source-site",
  "generated",
];
const MIN_ACCEPTABLE_SCORE = 1;

/**
 * Real first: at most this many generated images per page (route). Real client
 * and source-site photos are always tried first; generation fills what is left
 * up to this cap. Required slots are never dropped by the cap (they must be
 * filled or fail closed) but they do consume it, so optional slots beyond it
 * stay empty instead of filling the page with synthetic pictures.
 */
export const GENERATED_IMAGES_PER_PAGE_CAP = 2;

/** A provided image after inspection, ready to be scored against slots. */
export interface ProvidedCandidate {
  id: string;
  intendedPlacement?: string;
  altText?: string;
  width: number;
  height: number;
  mimeType?: string;
}

export function parseAspectRatio(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)$/.exec(value.trim());
  if (!match) return undefined;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!h) return undefined;
  return w / h;
}

/** True when a candidate's dimensions match the slot's target ratio (±8%). */
export function aspectMatches(slot: ImageSlotSpec, width: number, height: number): boolean {
  const target = parseAspectRatio(slot.aspectRatio ?? slot.generation?.aspectRatio);
  if (target === undefined || !width || !height) return false;
  const actual = width / height;
  return Math.abs(actual - target) / target <= 0.08;
}

function altKeywordMatch(slot: ImageSlotSpec, altText: string | undefined): boolean {
  // What the slot should show: the operator's alt, else the generation subject.
  const description = slot.altText ?? slot.suits ?? slot.generation?.subject;
  if (!altText || !description) return false;
  const wanted = description
    .toLowerCase()
    .split(/\W+/)
    .filter((word) => word.length > 3);
  if (wanted.length === 0) return false;
  // Whole words, singular or plural: "last" is not in "plastic".
  const stem = (word: string) => word.replace(/s$/, "");
  const shown = new Set(altText.toLowerCase().split(/\W+/).map(stem));
  return wanted.some((word) => shown.has(stem(word)));
}

/**
 * Separator of a section-qualified placement (WB-GLUE-01). When several visual
 * requirements on one route share a role, each keeps its own placement
 * `<route>:<role>#<section_id>` so neither overwrites the other. Route ids
 * never contain "#"; everything after the first "#" is the section id.
 */
export const SECTION_PLACEMENT_SEPARATOR = "#";

/** The unqualified placement (`/:service#overview` → `/:service`). */
export function basePlacement(placement: string): string {
  const separator = placement.indexOf(SECTION_PLACEMENT_SEPARATOR);
  return separator < 0 ? placement : placement.slice(0, separator);
}

/** The blueprint section a section-qualified placement names, if any. */
export function placementSectionId(placement: string): string | undefined {
  const separator = placement.indexOf(SECTION_PLACEMENT_SEPARATOR);
  if (separator < 0) return undefined;
  return placement.slice(separator + 1) || undefined;
}

export function sectionQualifiedPlacement(placement: string, sectionId: string): string {
  return `${basePlacement(placement)}${SECTION_PLACEMENT_SEPARATOR}${sectionId}`;
}

/** The visual role a placement serves (`/about:team#crew` → `team`). */
export function placementRole(placement: string): string {
  const base = basePlacement(placement);
  return base
    .slice(base.lastIndexOf(":") + 1)
    .trim()
    .toLowerCase();
}

/**
 * True when an explicit intended placement names this slot: exactly; by route
 * + role when the intent is unqualified; or by section when the intent is
 * section-qualified but the role occurs once on the route (unqualified slot).
 */
function intendedFor(slot: ImageSlotSpec, intendedPlacement: string): boolean {
  return (
    intendedPlacement === slot.placement ||
    (placementSectionId(intendedPlacement) === undefined &&
      intendedPlacement === basePlacement(slot.placement)) ||
    (placementSectionId(slot.placement) === undefined &&
      basePlacement(intendedPlacement) === slot.placement)
  );
}

/**
 * Semantic evidence that an unplaced provided image depicts what the slot
 * needs: its id or alt text names the slot's role, or shares a keyword with
 * the slot's alt guidance. Resolution and aspect ratio alone never qualify.
 */
function semanticallySuits(slot: ImageSlotSpec, candidate: ProvidedCandidate): boolean {
  const role = placementRole(slot.placement)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const words = ` ${`${candidate.id} ${candidate.altText ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  if (role && words.includes(` ${role} `)) return true;
  return altKeywordMatch(slot, candidate.altText);
}

/**
 * Score a provided image for a slot. An explicit intended placement or slot-id
 * assignment qualifies it; an unplaced image qualifies only with semantic
 * evidence that it depicts the slot's role. Resolution and aspect ratio rank
 * qualified candidates but never qualify one — reuse when appropriate, not
 * reuse at any cost.
 */
export function scoreProvided(slot: ImageSlotSpec, candidate: ProvidedCandidate): number {
  let score = 0;
  if (candidate.intendedPlacement && intendedFor(slot, candidate.intendedPlacement)) {
    score += candidate.intendedPlacement === slot.placement ? 60 : 50;
  } else if (candidate.intendedPlacement) return Number.NEGATIVE_INFINITY;
  else if (candidate.id === slot.id) score += 40;
  else if (semanticallySuits(slot, candidate)) score += 10;
  else return Number.NEGATIVE_INFINITY;
  if (aspectMatches(slot, candidate.width, candidate.height)) score += 20;
  if (candidate.width >= 1600) score += 10;
  else if (candidate.width >= 960) score += 5;
  if (altKeywordMatch(slot, candidate.altText)) score += 5;
  return score;
}

/** The route slug a placement targets ("/:hero" → "/", "/services:hero" →
 *  "/services"); undefined for global placements ("global:logo"). */
export function routeSlugFromPlacement(placement: string): string | undefined {
  if (placement.startsWith("global:")) return undefined;
  const base = basePlacement(placement);
  const separator = base.lastIndexOf(":");
  const route = separator > 0 ? base.slice(0, separator) : base;
  return route || "/";
}

function candidatePagePath(candidate: IngestedImage): string | undefined {
  try {
    const path = new URL(candidate.referringPageUrl).pathname.replace(/\/$/, "");
    return path || "/";
  } catch {
    return undefined;
  }
}

/** True when the candidate is a brand mark (logo, favicon, OG card) rather than a photo. */
export function isBrandMarkCandidate(
  candidate: Pick<IngestedImage, "sourceUrl" | "altText" | "surroundingText">,
): boolean {
  const hay =
    `${candidate.sourceUrl} ${candidate.altText ?? ""} ${candidate.surroundingText ?? ""}`.toLowerCase();
  return /logo|favicon|apple-touch|opengraph|\bog\.(png|jpe?g|webp|gif)|\/og[-_/]|social.?card|icon[-_/]/.test(
    hay,
  );
}

function isHeroSlot(slot: ImageSlotSpec): boolean {
  return /hero|banner|header/i.test(slot.placement) || /hero|banner|header/i.test(slot.id);
}

export function isLogoSlot(slot: Pick<ImageSlotSpec, "id" | "placement">): boolean {
  return /logo/i.test(slot.placement) || /logo/i.test(slot.id);
}

function isGalleryCandidate(candidate: IngestedImage): boolean {
  return /\/(gallery|portfolio|our-work|projects|photos)\b/i.test(
    `${candidate.sourceUrl} ${candidate.referringPageUrl}`,
  );
}

function routeScore(slot: ImageSlotSpec, candidate: IngestedImage): number {
  // Prefer a candidate discovered on the same route the slot renders on; for a
  // global placement, prefer an image found on the home page.
  const routeSlug = routeSlugFromPlacement(slot.placement);
  const pagePath = candidatePagePath(candidate);
  if (routeSlug && pagePath === routeSlug) return 20;
  if (!routeSlug && pagePath === "/") return 8;
  return 0;
}

function signalScore(
  slot: ImageSlotSpec,
  heroLike: boolean,
  logoLike: boolean,
  brandMark: boolean,
  candidate: IngestedImage,
): number {
  let score = 0;
  if (heroLike && candidate.domContext?.isAboveFold) score += 15;
  if (logoLike && /\/logo\./i.test(candidate.sourceUrl)) score += 40;
  if (logoLike && brandMark) score += 25;
  if (heroLike && brandMark) score -= 80;
  if (logoLike && !brandMark) score -= 40;
  if (heroLike && isGalleryCandidate(candidate)) score += 12;
  if (altKeywordMatch(slot, candidate.altText)) score += 5;
  return score;
}

function sizeScore(candidate: IngestedImage): number {
  if (candidate.width >= 1600) return 10;
  if (candidate.width >= 960) return 5;
  return 0;
}

function penaltyScore(logoLike: boolean, candidate: IngestedImage): number {
  let score = 0;
  if (!logoLike && candidate.byteLength < 10_000) score -= 40;
  if (!logoLike && (candidate.width < 320 || candidate.height < 180)) score -= 40;
  return score;
}

interface RoleEvidence {
  /** In the picture's own words: its alt text, title or file name. */
  readonly named: RegExp;
  /** The whole name of a page, or of the heading over the picture, that is about nothing else. */
  readonly page: RegExp;
}

const WORK: RoleEvidence = {
  named:
    /\b(projects?|portfolio|gallery|case stud(y|ies)|our work|completed|finished|before and after|installations?|remodel(ed)?)\b/i,
  page: /^(our |recent |completed )*(projects?|portfolio|gallery|work|case studies|photos|before and after)$/i,
};
const CREDENTIALS: RoleEvidence = {
  named:
    /\b(certifi(ed|cates?|cations?)|licen[cs]ed?|accredit(ed|ation)|awards?|member of|testimonials?|reviews?|ratings?|seal|badges?|iso)\b/i,
  page: /^(our )?(certifications?|licen[cs]es?|accreditations?|awards?|memberships?)$/i,
};

/**
 * What a harvested picture must show for a factual role. It may stand for the team, the work or the
 * credentials only where the source site itself presents it as such: in the picture's own words, or
 * by standing on a page or under a heading that is about nothing else. A passing word nearby ("call
 * our team today") says nothing about the picture.
 */
const FACTUAL_EVIDENCE: Readonly<Record<string, RoleEvidence>> = {
  team: {
    named:
      /\b(team|staff|crew|founders?|leadership|owner|employees?|president|ceo|our (experts?|attorneys|people))\b/i,
    page: /^((meet |our |the )*(team|staff|crew|people|leadership|founders?|attorneys|experts))$/i,
  },
  project_proof: WORK,
  gallery: WORK,
  trust: CREDENTIALS,
  badge: CREDENTIALS,
};

/** A path, file name or heading as plain words: decoded, and split at case, digits and signs. */
function asWords(text: string): string {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // Not encoded as a URL; read as written.
  }
  return decoded
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The last part of a URL's path. The host is the business's name, not a statement about a picture. */
function lastSegment(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/+$/, "").split("/").at(-1) ?? "";
  } catch {
    return "";
  }
}

/** Whether the source site presents this image as what a factual slot would claim it is. */
export function evidencesFactualRole(slot: ImageSlotSpec, candidate: IngestedImage): boolean {
  const role = placementRole(slot.placement);
  const evidence = FACTUAL_EVIDENCE[role];
  if (!evidence) return true;
  // A mark can be a credential. It is never a photograph of people or of work.
  if (evidence !== CREDENTIALS && isBrandMarkCandidate(candidate)) return false;
  const own = [candidate.altText, candidate.title, lastSegment(candidate.sourceUrl)]
    .map((text) => asWords(text ?? ""))
    .join(" ");
  return (
    evidence.named.test(own) ||
    evidence.page.test(asWords(lastSegment(candidate.referringPageUrl))) ||
    evidence.page.test(asWords(candidate.surroundingText ?? ""))
  );
}

export function scoreSourceCandidate(slot: ImageSlotSpec, candidate: IngestedImage): number {
  if (!evidencesFactualRole(slot, candidate)) return Number.NEGATIVE_INFINITY;
  const heroLike = isHeroSlot(slot);
  const logoLike = isLogoSlot(slot);
  const brandMark = isBrandMarkCandidate(candidate);
  return (
    (aspectMatches(slot, candidate.width, candidate.height) ? 20 : 0) +
    routeScore(slot, candidate) +
    signalScore(slot, heroLike, logoLike, brandMark, candidate) +
    sizeScore(candidate) +
    penaltyScore(logoLike, candidate)
  );
}

function briefFromSlot(slot: ImageSlotSpec): ImageGenerationBrief {
  return {
    slotId: slot.id,
    intent: slot.generation?.intent ?? `Image for ${slot.placement}`,
    subject: slot.generation?.subject,
    composition: slot.generation?.composition,
    style: slot.generation?.style,
    ...(slot.generation?.palette ? { palette: slot.generation.palette } : {}),
    exclusions: slot.generation?.exclusions,
    aspectRatio: slot.aspectRatio ?? slot.generation?.aspectRatio,
    imageSize: slot.imageSize,
    ...(slot.spansScreen ? { spansScreen: true } : {}),
    ...((slot.altText ?? slot.generation?.altText)
      ? { altText: slot.altText ?? slot.generation?.altText }
      : {}),
  };
}

function bestProvided(
  slot: ImageSlotSpec,
  candidates: ProvidedCandidate[],
  usedIds: Set<string>,
): { candidate: ProvidedCandidate; score: number } | undefined {
  let best: { candidate: ProvidedCandidate; score: number } | undefined;
  for (const candidate of candidates) {
    if (usedIds.has(candidate.id)) continue;
    const score = scoreProvided(slot, candidate);
    if (score >= MIN_ACCEPTABLE_SCORE && (!best || score > best.score)) best = { candidate, score };
  }
  return best;
}

function bestSource(
  slot: ImageSlotSpec,
  candidates: IngestedImage[],
  usedIds: Set<string>,
): { candidate: IngestedImage; score: number } | undefined {
  let best: { candidate: IngestedImage; score: number } | undefined;
  for (const candidate of candidates) {
    if (usedIds.has(candidate.id)) continue;
    const score = scoreSourceCandidate(slot, candidate);
    if (score >= MIN_ACCEPTABLE_SCORE && (!best || score > best.score)) best = { candidate, score };
  }
  return best;
}

function slotAssignPriority(slot: ImageSlotSpec): number {
  if (isLogoSlot(slot)) return 0;
  if (/og-image|og_image/i.test(slot.placement) || /og-image|og_image/i.test(slot.id)) return 1;
  if (isHeroSlot(slot)) return 2;
  return 3;
}

export interface PlanInputs {
  slots: ImageSlotSpec[];
  provided: ProvidedCandidate[];
  sourceCandidates: IngestedImage[];
  /** When false, "generated" is dropped from precedence for every slot. */
  generationEnabled: boolean;
  /** The client's declared vertical; gates the static conceptual illustration. */
  vertical?: string;
  /**
   * Whether the built-in static home-hero illustration may fill an unresolved slot. Default
   * true; false on the compiler-native path (D-23 Q2), where an unresolved slot stays unresolved.
   */
  staticIllustration?: boolean;
}

/**
 * Visual roles that depict real identity or fact — the company's logo, its
 * people, its actual work, its credentials. A missing one cannot be truthfully
 * invented, so these slots are never synthetic fallbacks. Illustrative roles
 * (hero, service, process, material, background, decorative) may be generated.
 */
export const FACTUAL_ROLES: ReadonlySet<string> = new Set([
  "logo",
  "team",
  "project_proof",
  "gallery",
  "badge",
  "trust",
]);

export function isFactualSlot(slot: Pick<ImageSlotSpec, "id" | "placement">): boolean {
  return isLogoSlot(slot) || FACTUAL_ROLES.has(placementRole(slot.placement));
}

/**
 * Reuse-first source order for a slot: its preferred reuse sources in their
 * order, then generation — only as the last resort, only when the slot allows
 * it, generation is enabled, and the slot is not factual. A slot that prefers
 * generation first still tries every reuse source it names before generating.
 */
export function slotSourcePrecedence(
  slot: ImageSlotSpec,
  generationEnabled: boolean,
): Array<"provided" | "source-site" | "generated"> {
  const preferred = slot.preferredSources ?? DEFAULT_PRECEDENCE;
  const reuse = preferred.filter((source) => source !== "generated");
  const synthetic = preferred.includes("generated") && generationEnabled && !isFactualSlot(slot);
  return synthetic ? [...reuse, "generated"] : reuse;
}

/** A provided image explicitly assigned to this slot (by placement or slot id). */
function explicitProvided(
  slot: ImageSlotSpec,
  candidates: ProvidedCandidate[],
  usedIds: Set<string>,
): { candidate: ProvidedCandidate; score: number } | undefined {
  // Only explicitly assigned candidates compete: a merely suitable image must
  // never outscore the asset the operator assigned to this slot.
  const explicit = candidates.filter((candidate) =>
    candidate.intendedPlacement
      ? intendedFor(slot, candidate.intendedPlacement)
      : candidate.id === slot.id,
  );
  return bestProvided(slot, explicit, usedIds);
}

/**
 * True when the slot may be filled by the built-in static conceptual
 * illustration (operator decision D1): it is the required home hero, it is not
 * factual, and it admits a synthetic visual (its preferred sources include
 * generation) that generation cannot supply here. A slot an operator
 * restricted to real assets (no "generated") keeps failing closed instead.
 * It must also fit the client: the built-in illustration depicts a CRM/data
 * business, so any other declared vertical (or none) keeps the slot
 * UNRESOLVED rather than shipping a wrong picture counted as filled.
 * Callers try it only after every reuse source and generation came up empty.
 */
export function staticIllustrationEligible(slot: ImageSlotSpec, vertical?: string): boolean {
  const preferred = slot.preferredSources ?? DEFAULT_PRECEDENCE;
  return (
    slot.required &&
    slot.placement === STATIC_ILLUSTRATION_PLACEMENT &&
    preferred.includes("generated") &&
    !isFactualSlot(slot) &&
    illustrationFitsVertical(HOME_HERO_ILLUSTRATION_ID, vertical)
  );
}

function routeKey(slot: Pick<ImageSlotSpec, "placement">): string {
  return routeSlugFromPlacement(slot.placement) ?? "global";
}

/** Generate for the slot unless its page already used the generation cap. */
function generatedOrCapped(
  slot: ImageSlotSpec,
  generatedOnRoute: Map<string, number>,
): ImageAssetResolution {
  const used = generatedOnRoute.get(routeKey(slot)) ?? 0;
  if (!slot.required && used >= GENERATED_IMAGES_PER_PAGE_CAP) {
    return {
      source: "unresolved",
      reason: `No real image for slot ${slot.id}, and its page already uses the cap of ${GENERATED_IMAGES_PER_PAGE_CAP} generated images (real first); left empty`,
    };
  }
  return { source: "generated", compiledBrief: briefFromSlot(slot) };
}

/**
 * The picture a presentation named for a slot: that one, or none. A name settles which picture suits,
 * never what it is evidence of: a factual role still needs a picture that shows it.
 */
function chosenPicture(
  slot: ImageSlotSpec,
  id: string,
  inputs: PlanInputs,
  used: ReadonlySet<string>,
): ImageAssetResolution {
  const unresolved = (reason: string): ImageAssetResolution => ({ source: "unresolved", reason });
  if (used.has(id)) return unresolved(`picture ${id} is already shown; each is shown once`);
  const provided = inputs.provided.find((candidate) => candidate.id === id);
  const harvested = inputs.sourceCandidates.find((candidate) => candidate.id === id);
  if (!provided && !harvested) return unresolved(`${id} is not the id of a supplied picture`);
  if (provided?.intendedPlacement && !intendedFor(slot, provided.intendedPlacement))
    return unresolved(`the client placed picture ${id} at ${provided.intendedPlacement}`);
  const proves = provided
    ? !isFactualSlot(slot) || semanticallySuits(slot, provided)
    : evidencesFactualRole(slot, harvested as IngestedImage);
  if (!proves)
    return unresolved(
      `picture ${id} does not show ${placementRole(slot.placement)}; use another role`,
    );
  return { source: provided ? "provided" : "source-site", candidateId: id, score: 100 };
}

function resolveSlot(
  slot: ImageSlotSpec,
  inputs: PlanInputs,
  usedProvided: Set<string>,
  usedSource: Set<string>,
  generatedOnRoute: Map<string, number>,
): ImageAssetResolution {
  if (slot.chosen)
    return chosenPicture(slot, slot.chosen, inputs, new Set([...usedProvided, ...usedSource]));
  // An explicitly assigned client asset is never excluded by a slot's
  // preferred-source order (e.g. a blueprint that prefers generation).
  const assigned = explicitProvided(slot, inputs.provided, usedProvided);
  if (assigned) {
    return { source: "provided", candidateId: assigned.candidate.id, score: assigned.score };
  }
  const precedence = slotSourcePrecedence(slot, inputs.generationEnabled);
  for (const source of precedence) {
    if (source === "provided") {
      const hit = bestProvided(slot, inputs.provided, usedProvided);
      if (hit) return { source: "provided", candidateId: hit.candidate.id, score: hit.score };
    } else if (source === "source-site") {
      const hit = bestSource(slot, inputs.sourceCandidates, usedSource);
      if (hit) return { source: "source-site", candidateId: hit.candidate.id, score: hit.score };
    } else if (source === "generated") {
      return generatedOrCapped(slot, generatedOnRoute);
    }
  }
  // Reached only when no provided/source-site image qualified and generation
  // was not available for this slot (disabled, or not in its precedence).
  if (inputs.staticIllustration !== false && staticIllustrationEligible(slot, inputs.vertical)) {
    return {
      source: "static-illustration",
      illustrationId: HOME_HERO_ILLUSTRATION_ID,
      reason: `No candidate satisfied slot ${slot.id} from sources [${precedence.join(", ")}] and generation is unavailable; filled with the built-in static conceptual illustration ${HOME_HERO_ILLUSTRATION_ID}`,
    };
  }
  return {
    source: "unresolved",
    reason: `No candidate satisfied slot ${slot.id} from sources [${precedence.join(", ")}]`,
  };
}

export function planImageAssets(inputs: PlanInputs): ImageAssetPlan {
  const usedProvided = new Set<string>();
  const usedSource = new Set<string>();
  const resolved = new Map<string, PlannedImageAsset>();
  const generatedOnRoute = new Map<string, number>();
  // Required slots claim the per-page generation cap before optional ones.
  const ordered = [...inputs.slots].sort(
    (a, b) =>
      // A picture that was named is taken before a slot that would accept any.
      Number(Boolean(b.chosen)) - Number(Boolean(a.chosen)) ||
      slotAssignPriority(a) - slotAssignPriority(b) ||
      Number(b.required) - Number(a.required),
  );
  for (const slot of ordered) {
    const resolution = resolveSlot(slot, inputs, usedProvided, usedSource, generatedOnRoute);
    if (resolution.source === "generated")
      generatedOnRoute.set(routeKey(slot), (generatedOnRoute.get(routeKey(slot)) ?? 0) + 1);
    if (resolution.source === "provided" && resolution.candidateId)
      usedProvided.add(resolution.candidateId);
    if (resolution.source === "source-site" && resolution.candidateId)
      usedSource.add(resolution.candidateId);
    resolved.set(slot.id, {
      slotId: slot.id,
      placement: slot.placement,
      required: slot.required,
      resolution,
    });
  }
  const assets: PlannedImageAsset[] = inputs.slots.map((slot) => resolved.get(slot.id)!);
  return { schema: "website-bot.image-asset-plan/v1", version: IMAGE_ASSET_PLAN_VERSION, assets };
}
