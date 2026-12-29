// L9_META: layer=pipeline, role=spec_validator, status=active, version=2.0.0

import { isForbiddenAddress, isForbiddenHostname } from "../ingestion/UrlPolicy.js";
import { textField } from "../lib/coerce-text.js";
import { isTopNavHref } from "../services/content/sourceCopy.js";
import {
  cognitoFormsEmbedProblem,
  contactEmailProblem,
} from "../stages/LeadEndpointVerificationStage.js";
import { wordCount } from "../validation/site-quality/checks.js";
import {
  normalizeComponentName,
  normalizeRouteSlug,
} from "../validation/validate-generated-site.js";
import type { DomainSpec, ExecutionMode } from "./BuildContext.js";
import { BuildError } from "./BuildError.js";
import { resolveSectionRenderer } from "./sectionClasses.js";

const NESTED_MARKERS = ["identity", "market", "audience", "offer", "compliance", "conversion"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new BuildError("VALIDATION_FAILED", message);
}

function validOptionalString(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && value.trim().length > 0);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonEmptyStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonEmptyString);
}

/**
 * Unresolved authoring placeholders ("{{PHONE_PLACEHOLDER}}") survive
 * normalization anywhere the compiler has no rule that strips them. They must
 * never reach a stage that treats first-party semantics as locked authority,
 * so spec load rejects them instead of publishing the literal token.
 *
 * Exported so the spec normalizer shares one definition with the gate that
 * validates its output: if the two drifted, the compiler could emit an IR its
 * own validation step then rejects.
 */
export function hasPlaceholder(value: unknown): boolean {
  return typeof value === "string" && value.includes("{{") && value.includes("}}");
}

function validOptionalEnvRef(value: unknown): boolean {
  return (
    value === undefined || (typeof value === "string" && /^env:\/\/[A-Z][A-Z0-9_]*$/.test(value))
  );
}

function validateOptionalEnvRef(
  value: unknown,
  label: string,
  check: (condition: boolean, message: string) => void,
): void {
  check(validOptionalEnvRef(value), `${label}, when present, must be env://NAME`);
}

/**
 * Accept E.164 and common human formats: +16155550100, 615-555-0100,
 * (615) 555-0100. Validates character set and digit count (7–15 digits per
 * ITU-T E.164) rather than a brittle single layout pattern, so placeholders
 * like "[phone number]" or "TBD" are rejected.
 */
function isValidPhone(value: string): boolean {
  if (!/^\+?[0-9\s().-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15;
}

/** A well-formed BCP 47 tag with a two- or three-letter primary language. */
function isLanguageTag(value: string): boolean {
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(value)) return false;
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

function isHttpsNormalizableUrl(value: string): boolean {
  const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) ? value : `https://${value}`;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function routesUseComponent(routes: unknown, componentName: string): boolean {
  if (!Array.isArray(routes)) return false;
  return routes.some(
    (route) =>
      isObject(route) &&
      Array.isArray(route.components) &&
      route.components.some((component) => {
        if (typeof component !== "string") return false;
        try {
          return normalizeComponentName(component) === componentName;
        } catch {
          return false;
        }
      }),
  );
}

/**
 * True when the spec carries an error-severity wom_flag declaring the lead
 * form endpoint unresolved. Normalized specs authored before the operator
 * fills in the real endpoint are still structurally valid — the flag hands
 * enforcement to UnknownResolverStage, which blocks the build until the
 * value is resolved. Without this, a spec could not even be normalized or
 * loaded before the endpoint exists, breaking the authoring workflow.
 */
function hasUnresolvedLeadFormFlag(root: Record<string, unknown>): boolean {
  if (!Array.isArray(root.wom_flags)) return false;
  return root.wom_flags.some(
    (flag) =>
      isObject(flag) &&
      flag.key === "conversion.lead_capture.form_action" &&
      flag.value === "unresolved" &&
      flag.severity === "error",
  );
}

function validateLeadFormAction(
  leadFormAction: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (typeof leadFormAction !== "string" || leadFormAction.trim().length === 0) {
    errors.push("seo_contract.lead_form_action, when present, must be a non-empty string");
    return;
  }
  let parsed: URL | undefined;
  try {
    parsed = new URL(leadFormAction);
  } catch {
    parsed = undefined;
  }
  check(
    parsed !== undefined && parsed.protocol === "https:",
    "seo_contract.lead_form_action must be an absolute HTTPS URL",
  );
}

/**
 * Validate the seo_contract block against everything downstream stages
 * actually consume, so contract violations surface at spec load instead of
 * mid-pipeline (SiteAssembler previously hard-threw on lead_form_action).
 */
function validateSeoContract(
  root: Record<string, unknown>,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  const contract = root.seo_contract;
  const wantsLeadForm =
    routesUseComponent(root.routes, "contact_form") && !hasUnresolvedLeadFormFlag(root);
  if (contract === undefined) {
    if (wantsLeadForm)
      errors.push(
        "seo_contract is required when any route uses the contact_form component (seo_contract.lead_form_action powers the form)",
      );
    return;
  }
  if (!isObject(contract)) {
    errors.push("seo_contract, when present, must be an object");
    return;
  }
  if (contract.site_url !== undefined) {
    check(
      typeof contract.site_url === "string" &&
        contract.site_url.trim().length > 0 &&
        isHttpsNormalizableUrl(contract.site_url.trim()),
      "seo_contract.site_url must be an HTTPS URL or bare hostname (e.g. https://example.com or example.com)",
    );
  }
  if (contract.phone !== undefined) {
    check(
      typeof contract.phone === "string" && isValidPhone(contract.phone.trim()),
      "seo_contract.phone must be a real phone number (E.164 like +16155550100 or US formats like (615) 555-0100)",
    );
  }
  if (wantsLeadForm) {
    check(
      typeof contract.lead_form_action === "string" && contract.lead_form_action.trim().length > 0,
      "seo_contract.lead_form_action is required because a route uses the contact_form component",
    );
  }
  if (contract.lead_form_action !== undefined) {
    validateLeadFormAction(contract.lead_form_action, errors, check);
  }
  if (contract.target_keywords !== undefined) {
    check(
      Array.isArray(contract.target_keywords) &&
        contract.target_keywords.length > 0 &&
        contract.target_keywords.every(
          (keyword) => typeof keyword === "string" && keyword.trim().length > 0,
        ),
      "seo_contract.target_keywords, when present, must be a non-empty array of non-empty strings",
    );
  }
  if (contract.route_targets !== undefined) {
    validateRouteTargets(contract.route_targets, root.routes, errors, check);
  }
  validateContactAction(contract, root.routes, errors, check);
}

/**
 * The contact route's action (operator decision D15): an RFC-shaped contact
 * email, a provider-hosted contact form, and the published route they render
 * on. LeadEndpointVerificationStage re-proves the same shapes per build; this
 * surfaces a malformed value at spec load.
 */
function validateContactAction(
  contract: Record<string, unknown>,
  routes: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (contract.contact_email !== undefined) {
    const problem =
      typeof contract.contact_email === "string"
        ? contactEmailProblem(contract.contact_email)
        : "it is not a string";
    check(problem === undefined, `seo_contract.contact_email is not a usable address: ${problem}`);
  }
  if (contract.contact_route !== undefined) {
    let slug: string | undefined;
    try {
      slug =
        typeof contract.contact_route === "string"
          ? normalizeRouteSlug(contract.contact_route)
          : undefined;
    } catch {
      slug = undefined;
    }
    check(
      slug !== undefined && collectRouteSlugs(routes).has(slug),
      "seo_contract.contact_route must name one of the spec's routes",
    );
  }
  const form = contract.contact_form;
  if (form === undefined) return;
  if (!isObject(form)) {
    errors.push("seo_contract.contact_form, when present, must be an object");
    return;
  }
  check(
    form.provider === "cognito_forms",
    'seo_contract.contact_form.provider must be "cognito_forms"',
  );
  if (form.embed_url !== undefined) {
    const problem =
      typeof form.embed_url === "string"
        ? cognitoFormsEmbedProblem(form.embed_url)
        : "it is not a string";
    check(
      problem === undefined,
      `seo_contract.contact_form.embed_url is not a Cognito Forms embed address: ${problem}`,
    );
  }
  if (form.lead_form !== undefined || form.embed_urls !== undefined)
    validateLeadFormReference(form, check);
  if (form.paths !== undefined) validateFormPaths(form, check);
  check(
    contract.contact_route !== undefined,
    "seo_contract.contact_route is required when seo_contract.contact_form is present",
  );
}

/** contact_form.lead_form: the file is read where the spec is loaded; here only how it is named. */
function validateLeadFormReference(
  form: Record<string, unknown>,
  check: (ok: boolean, message: string) => void,
): void {
  const where = "seo_contract.contact_form";
  check(
    typeof form.lead_form === "string" &&
      /^[\w@-][\w@./-]*\.ya?ml$/.test(form.lead_form) &&
      !form.lead_form.split("/").includes(".."),
    `${where}.lead_form must be the path of a YAML file in this repository`,
  );
  check(
    form.paths === undefined && form.embed_url === undefined,
    `${where}.lead_form gives the paths; leave paths and embed_url out`,
  );
  check(
    form.match_site_style === undefined || typeof form.match_site_style === "boolean",
    `${where}.match_site_style must be true or false`,
  );
  check(
    form.unbound_note === undefined || isNonEmptyString(form.unbound_note),
    `${where}.unbound_note must be a non-empty string`,
  );
  if (form.embed_urls === undefined) return;
  if (!isObject(form.embed_urls)) {
    check(false, `${where}.embed_urls must give each path code its address`);
    return;
  }
  for (const [code, address] of Object.entries(form.embed_urls)) {
    const problem =
      typeof address === "string" ? cognitoFormsEmbedProblem(address) : "it is not a string";
    check(
      problem === undefined,
      `${where}.embed_urls.${code} is not a Cognito Forms embed address: ${problem}`,
    );
  }
}

/** Ids the shell gives other parts of the contact page; a form path takes none of them. */
const RESERVED_FORM_PATH_IDS = new Set(["main", "quote"]);

function validateFormPaths(
  form: Record<string, unknown>,
  check: (ok: boolean, message: string) => void,
): void {
  const where = "seo_contract.contact_form.paths";
  check(form.embed_url === undefined, `${where} takes the place of embed_url; give one of them`);
  const paths = Array.isArray(form.paths) ? form.paths : [];
  check(paths.length >= 2 && paths.length <= 3, `${where} must list two or three forms`);
  check(
    form.match_site_style === undefined || typeof form.match_site_style === "boolean",
    "seo_contract.contact_form.match_site_style must be true or false",
  );
  const ids = paths.map((path) => (isObject(path) ? path.id : undefined));
  const bound = paths.filter((path) => isObject(path) && path.embed_url !== undefined).length;
  check(
    bound === 0 || bound === paths.length,
    `${where} gives an embed_url to every path or to none`,
  );
  check(
    bound > 0 || isNonEmptyString(form.unbound_note),
    "seo_contract.contact_form.unbound_note must say what a visitor can do while no path has a form",
  );
  check(new Set(ids).size === ids.length, `${where} repeats an id`);
  for (const [index, path] of paths.entries()) {
    const at = `${where}[${index}]`;
    if (!isObject(path)) {
      check(false, `${at} must be an object`);
      continue;
    }
    check(
      typeof path.id === "string" &&
        /^[a-z][a-z0-9-]{0,39}$/.test(path.id) &&
        !RESERVED_FORM_PATH_IDS.has(path.id),
      `${at}.id must be a short lower-case fragment of its own`,
    );
    check(
      typeof path.label === "string" && path.label.trim() !== "",
      `${at}.label must be a non-empty string`,
    );
    for (const key of ["heading", "intro"])
      check(
        path[key] === undefined || isNonEmptyString(path[key]),
        `${at}.${key} must be a non-empty string`,
      );
    if (path.embed_url === undefined) continue;
    const problem =
      typeof path.embed_url === "string"
        ? cognitoFormsEmbedProblem(path.embed_url)
        : "it is not a string";
    check(
      problem === undefined,
      `${at}.embed_url is not a Cognito Forms embed address: ${problem}`,
    );
  }
}

function collectRouteSlugs(routes: unknown): Set<string> {
  const slugs = new Set<string>();
  if (!Array.isArray(routes)) return slugs;
  for (const route of routes) {
    if (!isObject(route) || typeof route.slug !== "string") continue;
    try {
      slugs.add(normalizeRouteSlug(route.slug));
    } catch {
      // Slug validity is already reported by validateRoutes; do not double-report.
    }
  }
  return slugs;
}

/** Normalized route slug to the slug exactly as the spec writes it (first wins). */
function collectRawRouteSlugs(routes: unknown): Map<string, string> {
  const raw = new Map<string, string>();
  if (!Array.isArray(routes)) return raw;
  for (const route of routes) {
    if (!isObject(route) || typeof route.slug !== "string") continue;
    try {
      const normalized = normalizeRouteSlug(route.slug);
      if (!raw.has(normalized)) raw.set(normalized, route.slug);
    } catch {
      // Reported by validateRoutes.
    }
  }
  return raw;
}

/**
 * route_targets binds an SEO keyword cluster to the route that must rank for
 * it. A target naming no declared route drops that cluster's search intent at
 * the SEO boundary, so referential integrity is enforced at spec load rather
 * than discovered downstream as a page that was never built.
 */
function validateRouteTargets(
  targets: unknown,
  routes: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!Array.isArray(targets) || targets.length === 0) {
    errors.push("seo_contract.route_targets, when present, must be a non-empty array");
    return;
  }
  const slugs = collectRouteSlugs(routes);
  const rawSlugs = collectRawRouteSlugs(routes);
  const seenClusters = new Set<string>();
  targets.forEach((target, index) => {
    const label = `seo_contract.route_targets[${index}]`;
    if (!isObject(target)) {
      errors.push(`${label} must be an object`);
      return;
    }
    check(
      isNonEmptyString(target.cluster_name),
      `${label}.cluster_name must be a non-empty string`,
    );
    check(isNonEmptyString(target.intent), `${label}.intent must be a non-empty string`);
    check(
      isNonEmptyStringList(target.keywords),
      `${label}.keywords must be a non-empty array of non-empty strings`,
    );
    if (isNonEmptyString(target.cluster_name)) {
      if (seenClusters.has(target.cluster_name))
        errors.push(`${label}.cluster_name duplicates ${target.cluster_name}`);
      seenClusters.add(target.cluster_name);
    }
    if (!isNonEmptyString(target.target_page)) {
      errors.push(`${label}.target_page must be a non-empty string`);
      return;
    }
    let normalized: string;
    try {
      normalized = normalizeRouteSlug(target.target_page);
    } catch (error) {
      errors.push(`${label}.target_page is not a valid route slug: ${describeError(error)}`);
      return;
    }
    if (!slugs.has(normalized)) {
      errors.push(
        `${label}.target_page ${target.target_page} does not match any declared route slug`,
      );
      return;
    }
    // Downstream stages match target_page against the route's slug exactly as
    // written, so a target that matches only after normalization would pass
    // here and then silently drop its keywords. Require the same form on both
    // sides; what is sent is then what was validated.
    const rawSlug = rawSlugs.get(normalized);
    if (rawSlug !== undefined && rawSlug !== target.target_page) {
      errors.push(
        `route-target-slug-form: ${label}.target_page ${JSON.stringify(target.target_page)} matches route ${JSON.stringify(rawSlug)} only after normalization; write it exactly as the route slug ${JSON.stringify(rawSlug)}`,
      );
    }
  });
}

const VALUE_PROPOSITION_STATUSES = new Set(["locked", "draft"]);
const VALUE_PROPOSITION_FIELDS = [
  "target_customer",
  "problem",
  "outcome",
  "mechanism",
  "differentiators",
  "reasons_to_believe",
  "boundaries",
] as const;

/**
 * value_proposition is first-party commercial authority: the blueprint
 * compiler lets it outrank model proposals. An unknown status or placeholder
 * text must therefore fail at load — a malformed block that reached the
 * compiler would silently govern a build it cannot be trusted to govern.
 */
function validateValueProposition(
  value: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.push("value_proposition, when present, must be an object");
    return;
  }
  check(
    typeof value.status === "string" && VALUE_PROPOSITION_STATUSES.has(value.status),
    "value_proposition.status must be one of locked|draft",
  );
  for (const field of VALUE_PROPOSITION_FIELDS) {
    const entry = value[field];
    if (!isNonEmptyStringList(entry)) {
      errors.push(`value_proposition.${field} must be a non-empty array of non-empty strings`);
      continue;
    }
    check(
      !entry.some(hasPlaceholder),
      `value_proposition.${field} must not contain unresolved {{PLACEHOLDER}} text`,
    );
  }
}

/**
 * conversion_authority carries the operator's own CTA language. A placeholder
 * here would be rendered verbatim as a button label on the live site.
 */
function validateConversionAuthority(
  value: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.push("conversion_authority, when present, must be an object");
    return;
  }
  check(
    isNonEmptyString(value.primary_action),
    "conversion_authority.primary_action must be a non-empty string",
  );
  check(
    !hasPlaceholder(value.primary_action),
    "conversion_authority.primary_action must not contain unresolved {{PLACEHOLDER}} text",
  );
  if (value.contact_label !== undefined)
    check(
      isNonEmptyString(value.contact_label) && !hasPlaceholder(value.contact_label),
      "conversion_authority.contact_label must be a non-empty string without {{PLACEHOLDER}} text",
    );
  // ConversionAuthority declares all three fields; the compiler always emits
  // the lists even when empty, so a missing one means a hand-edited IR.
  for (const field of ["secondary_actions", "cta_library"] as const) {
    const entry = value[field];
    if (!isStringList(entry)) {
      errors.push(`conversion_authority.${field} must be an array of non-empty strings`);
      continue;
    }
    check(
      !entry.some(hasPlaceholder),
      `conversion_authority.${field} must not contain unresolved {{PLACEHOLDER}} text`,
    );
  }
}

/** footer_groups: headings over declared routes, no route twice. The shell checks that none is left out. */
function validateFooterGroups(
  value: unknown,
  routes: unknown,
  check: (condition: boolean, message: string) => void,
): void {
  if (value === undefined) return;
  const groups = Array.isArray(value) ? value : [];
  check(groups.length >= 2 && groups.length <= 5, "footer_groups must list two to five groups");
  const slugs = collectRouteSlugs(routes);
  const seen = new Set<string>();
  for (const [index, group] of groups.entries()) {
    const at = `footer_groups[${index}]`;
    const named = isObject(group) && isStringList(group.routes) ? group.routes : [];
    check(
      isObject(group) && isNonEmptyString(group.label) && !hasPlaceholder(group.label),
      `${at}.label must be a non-empty string without {{PLACEHOLDER}} text`,
    );
    check(named.length > 0, `${at}.routes must list routes of the spec`);
    for (const slug of named) {
      check(slugs.has(slug), `${at}.routes names ${slug}, which is not a declared route`);
      check(!seen.has(slug), `footer_groups names ${slug} twice`);
      seen.add(slug);
    }
  }
}

/**
 * content_guardrails is the compliance deny-list. An empty or malformed block
 * would read downstream as "nothing is forbidden" for a regulated vertical.
 */
function validateContentGuardrails(
  value: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.push("content_guardrails, when present, must be an object");
    return;
  }
  check(
    isNonEmptyStringList(value.forbidden_claims),
    "content_guardrails.forbidden_claims must be a non-empty array of non-empty strings",
  );
}

const PROVENANCE_PATH_FIELDS = [
  "runtime_authority_paths",
  "gate_paths",
  "provenance_paths",
] as const;

function validateSemanticProvenance(
  value: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    errors.push("semantic_provenance, when present, must be an object");
    return;
  }
  check(
    isNonEmptyString(value.source_spec_version),
    "semantic_provenance.source_spec_version must be a non-empty string",
  );
  check(
    isNonEmptyString(value.compiler_version),
    "semantic_provenance.compiler_version must be a non-empty string",
  );
  for (const field of PROVENANCE_PATH_FIELDS) {
    check(
      isStringList(value[field]),
      `semantic_provenance.${field} must be an array of non-empty strings`,
    );
  }
}

/**
 * The v1.1 semantic compiler emits first-party authority that outranks model
 * output downstream. Validate it at the same gate that already guards the
 * legacy contract, so malformed authority fails before any stage acts on it.
 */
function validateSemanticAuthority(
  root: Record<string, unknown>,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  validateValueProposition(root.value_proposition, errors, check);
  validateConversionAuthority(root.conversion_authority, errors, check);
  validateFooterGroups(root.footer_groups, root.routes, check);
  validateContentGuardrails(root.content_guardrails, errors, check);
  validateSemanticProvenance(root.semantic_provenance, errors, check);
}

const ASPECT_RATIO = /^\d+(?:\.\d+)?\s*[:x/]\s*\d+(?:\.\d+)?$/;
const IMAGE_SIZES = new Set(["1K", "2K", "4K"]);
const IMAGE_SOURCES = new Set(["provided", "source-site", "generated"]);

function validatePositiveInt(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isInteger(value) && value > 0);
}

/**
 * Validate the optional `assets` block. Absent for text-only builds. Source-site
 * URLs are checked against the SSRF policy at spec load so a build never even
 * queues a fetch to a forbidden host.
 */
function validateSourceSite(
  sourceSite: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(sourceSite)) {
    errors.push("assets.sourceSite must be an object");
    return;
  }
  if (typeof sourceSite.url !== "string" || sourceSite.url.trim().length === 0) {
    errors.push("assets.sourceSite.url must be a non-empty string");
  } else {
    let parsed: URL | undefined;
    try {
      parsed = new URL(sourceSite.url);
    } catch {
      parsed = undefined;
    }
    if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
      errors.push("assets.sourceSite.url must be an absolute http(s) URL");
    } else if (isForbiddenHostname(parsed.hostname) || isForbiddenAddress(parsed.hostname)) {
      errors.push("assets.sourceSite.url resolves to a forbidden (local/private/metadata) host");
    }
  }
  check(
    sourceSite.enabled === undefined || typeof sourceSite.enabled === "boolean",
    "assets.sourceSite.enabled must be boolean",
  );
  check(
    validatePositiveInt(sourceSite.maxPages),
    "assets.sourceSite.maxPages must be a positive integer",
  );
  check(
    validatePositiveInt(sourceSite.maxDepth),
    "assets.sourceSite.maxDepth must be a positive integer",
  );
  check(
    sourceSite.allowSubdomains === undefined || typeof sourceSite.allowSubdomains === "boolean",
    "assets.sourceSite.allowSubdomains must be boolean",
  );
  check(
    sourceSite.captureScreenshots === undefined ||
      typeof sourceSite.captureScreenshots === "boolean",
    "assets.sourceSite.captureScreenshots must be boolean",
  );
  check(
    sourceSite.downloadImages === undefined || typeof sourceSite.downloadImages === "boolean",
    "assets.sourceSite.downloadImages must be boolean",
  );
}

function validateProvidedImages(
  providedImages: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!Array.isArray(providedImages)) {
    errors.push("assets.providedImages must be an array");
    return;
  }
  const seen = new Set<string>();
  providedImages.forEach((image, index) => {
    if (!isObject(image)) {
      errors.push(`assets.providedImages[${index}] must be an object`);
      return;
    }
    check(
      typeof image.id === "string" && image.id.trim().length > 0,
      `assets.providedImages[${index}].id must be a non-empty string`,
    );
    check(
      typeof image.path === "string" && image.path.trim().length > 0,
      `assets.providedImages[${index}].path must be a non-empty string`,
    );
    check(
      image.altText === undefined ||
        (typeof image.altText === "string" && image.altText.trim().length > 0),
      `assets.providedImages[${index}].altText, when present, must be a non-empty string`,
    );
    check(
      image.disclosure === undefined ||
        (typeof image.disclosure === "string" && image.disclosure.trim().length > 0),
      `assets.providedImages[${index}].disclosure, when present, must be a non-empty string`,
    );
    check(
      image.intendedPlacement === undefined ||
        (typeof image.intendedPlacement === "string" && image.intendedPlacement.trim().length > 0),
      `assets.providedImages[${index}].intendedPlacement, when present, must be a non-empty string`,
    );
    if (typeof image.id === "string") {
      if (seen.has(image.id))
        errors.push(`assets.providedImages contains duplicate id ${image.id}`);
      seen.add(image.id);
    }
  });
}

/** assets.downloads: complete entries, one file name each, on a route the site declares. */
function validateDownloads(downloads: unknown, routes: unknown, errors: string[]): void {
  if (!Array.isArray(downloads)) {
    errors.push("assets.downloads must be an array");
    return;
  }
  const slugs = Array.isArray(routes) ? routes.map((route) => isObject(route) && route.slug) : [];
  const names = new Set<string>();
  downloads.forEach((download, index) => {
    const at = `assets.downloads[${index}]`;
    if (!isObject(download)) {
      errors.push(`${at} must be an object`);
      return;
    }
    for (const key of ["id", "path", "label", "route", "section"])
      if (typeof download[key] !== "string" || download[key].trim() === "")
        errors.push(`${at}.${key} must be a non-empty string`);
    if (typeof download.path === "string") {
      const name = download.path.split("/").at(-1) ?? "";
      if (!/^[a-z0-9]+(-[a-z0-9]+)*\.pdf$/.test(name))
        errors.push(`${at}.path must name a PDF in lower case words joined by hyphens`);
      if (names.has(name)) errors.push(`${at}.path repeats the file name ${name}`);
      names.add(name);
    }
    if (typeof download.route === "string" && !slugs.includes(download.route))
      errors.push(`${at}.route ${download.route} is not a declared route`);
  });
}

function validateImageSlot(
  slot: unknown,
  index: number,
  errors: string[],
  check: (condition: boolean, message: string) => void,
  seenIds: Set<string>,
  seenPlacements: Set<string>,
): void {
  if (!isObject(slot)) {
    errors.push(`assets.imageSlots[${index}] must be an object`);
    return;
  }
  check(
    typeof slot.id === "string" && slot.id.trim().length > 0,
    `assets.imageSlots[${index}].id must be a non-empty string`,
  );
  check(
    typeof slot.placement === "string" && slot.placement.trim().length > 0,
    `assets.imageSlots[${index}].placement must be a non-empty string`,
  );
  check(
    typeof slot.required === "boolean",
    `assets.imageSlots[${index}].required must be a boolean`,
  );
  check(
    slot.preferredSources === undefined ||
      (Array.isArray(slot.preferredSources) &&
        slot.preferredSources.length > 0 &&
        slot.preferredSources.every((source) => IMAGE_SOURCES.has(String(source)))),
    `assets.imageSlots[${index}].preferredSources must contain only provided|source-site|generated`,
  );
  check(
    slot.altText === undefined ||
      (typeof slot.altText === "string" && slot.altText.trim().length > 0),
    `assets.imageSlots[${index}].altText, when present, must be a non-empty string`,
  );
  check(
    slot.aspectRatio === undefined ||
      (typeof slot.aspectRatio === "string" && ASPECT_RATIO.test(slot.aspectRatio)),
    `assets.imageSlots[${index}].aspectRatio must look like "16:9"`,
  );
  check(
    slot.imageSize === undefined || IMAGE_SIZES.has(textField(slot.imageSize)),
    `assets.imageSlots[${index}].imageSize must be 1K|2K|4K`,
  );
  if (slot.generation !== undefined) {
    if (!isObject(slot.generation))
      errors.push(`assets.imageSlots[${index}].generation must be an object`);
    else
      check(
        typeof slot.generation.intent === "string" && slot.generation.intent.trim().length > 0,
        `assets.imageSlots[${index}].generation.intent must be a non-empty string`,
      );
  }
  if (typeof slot.id === "string") {
    if (seenIds.has(slot.id)) errors.push(`assets.imageSlots contains duplicate id ${slot.id}`);
    seenIds.add(slot.id);
  }
  if (typeof slot.placement === "string") {
    if (seenPlacements.has(slot.placement))
      errors.push(`assets.imageSlots contains duplicate placement ${slot.placement}`);
    seenPlacements.add(slot.placement);
  }
}

function validateImageSlots(
  imageSlots: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!Array.isArray(imageSlots)) {
    errors.push("assets.imageSlots must be an array");
    return;
  }
  const seenIds = new Set<string>();
  const seenPlacements = new Set<string>();
  imageSlots.forEach((slot, index) => {
    validateImageSlot(slot, index, errors, check, seenIds, seenPlacements);
  });
}

function validateGeneration(
  generation: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(generation)) {
    errors.push("assets.generation must be an object");
    return;
  }
  check(typeof generation.enabled === "boolean", "assets.generation.enabled must be a boolean");
  check(
    generation.model === undefined ||
      (typeof generation.model === "string" && generation.model.trim().length > 0),
    "assets.generation.model, when present, must be a non-empty string",
  );
  check(
    generation.budgetUsd === undefined ||
      (typeof generation.budgetUsd === "number" && generation.budgetUsd >= 0),
    "assets.generation.budgetUsd, when present, must be a non-negative number",
  );
  check(
    generation.promptCompiler === undefined ||
      generation.promptCompiler === "default" ||
      generation.promptCompiler === "igor-motif",
    "assets.generation.promptCompiler must be default|igor-motif",
  );
}

function validateAssets(
  root: Record<string, unknown>,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  const assets = root.assets;
  if (assets === undefined) return;
  if (!isObject(assets)) {
    errors.push("assets, when present, must be an object");
    return;
  }

  if (assets.sourceSite !== undefined) validateSourceSite(assets.sourceSite, errors, check);
  if (assets.downloads !== undefined) validateDownloads(assets.downloads, root.routes, errors);
  if (assets.providedImages !== undefined)
    validateProvidedImages(assets.providedImages, errors, check);
  if (assets.imageSlots !== undefined) validateImageSlots(assets.imageSlots, errors, check);
  if (assets.generation !== undefined) validateGeneration(assets.generation, errors, check);
}

function validateGeography(
  geography: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(geography)) {
    errors.push("geography must be an object { states: string[], primary_state: string }");
    return;
  }
  check(
    Array.isArray(geography.states) &&
      geography.states.length > 0 &&
      geography.states.every((state) => typeof state === "string" && state.trim().length > 0),
    "geography.states must be a non-empty array of non-empty state strings",
  );
  check(
    typeof geography.primary_state === "string" && geography.primary_state.trim().length > 0,
    "geography.primary_state must be a non-empty string",
  );
  check(
    geography.publish_service_area === undefined ||
      typeof geography.publish_service_area === "boolean",
    "geography.publish_service_area must be true or false",
  );
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error != null) return JSON.stringify(error) ?? "unstringifiable error";
  return "unknown error";
}

function checkRouteShape(
  route: Record<string, unknown>,
  index: number,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  check(
    typeof route.slug === "string" && route.slug.length > 0,
    `routes[${index}].slug must be a non-empty string`,
  );
  check(
    typeof route.title === "string" && route.title.trim().length > 0,
    `routes[${index}].title must be a non-empty string`,
  );
  check(
    Array.isArray(route.components) &&
      route.components.every(
        (component) => typeof component === "string" && component.trim().length > 0,
      ),
    `routes[${index}].components must be an array of non-empty strings`,
  );
  if (Array.isArray(route.components) && route.components.length === 0)
    errors.push(
      `empty-components: routes[${index}].components is empty; a route renders only the sections it lists, so name at least one component`,
    );
  check(
    route.noindex === undefined || typeof route.noindex === "boolean",
    `routes[${index}].noindex, when present, must be a boolean`,
  );
}

/** The rendered-site checker's limit for a primary-navigation label (nav-label-run-on). */
export const NAV_LABEL_MAX_WORDS = 5;

/**
 * SiteAssemblerStage builds the primary navigation from the titles of the
 * indexable top-level routes, and the rendered-site quality checker fails a
 * navigation label longer than NAV_LABEL_MAX_WORDS words. Counted with the
 * checker's own wordCount so the two cannot disagree.
 */
function checkNavTitleLength(
  route: Record<string, unknown>,
  index: number,
  errors: string[],
): void {
  if (route.noindex === true) return;
  if (typeof route.slug !== "string" || typeof route.title !== "string") return;
  if (!isTopNavHref(route.slug)) return;
  const count = wordCount(route.title);
  if (count > NAV_LABEL_MAX_WORDS)
    errors.push(
      `nav-title-too-long: routes[${index}].title ${JSON.stringify(route.title)} has ${count} words; it becomes a primary navigation label, which the rendered-site checker caps at ${NAV_LABEL_MAX_WORDS}`,
    );
}

function checkRouteSlugUniqueness(
  route: Record<string, unknown>,
  index: number,
  seen: Set<string>,
  errors: string[],
): void {
  if (typeof route.slug !== "string") return;
  try {
    const normalized = normalizeRouteSlug(route.slug);
    if (seen.has(normalized))
      errors.push(`routes[${index}].slug normalizes to duplicate route ${normalized}`);
    seen.add(normalized);
  } catch (error) {
    errors.push(describeError(error));
  }
}

/**
 * Resolves each component name with the component-class vocabulary
 * (src/pipeline/sectionClasses.ts). A name that resolves to a registered
 * section, a layout variant or the generic prose renderer is buildable; a name
 * requesting a composition the template has no component for, or matching more
 * than one registered section, fails assembly after the paid content calls, so
 * it is rejected here instead.
 */
function checkRouteComponentNames(
  route: Record<string, unknown>,
  index: number,
  errors: string[],
): void {
  if (!Array.isArray(route.components)) return;
  route.components.forEach((component, position) => {
    if (typeof component !== "string") return;
    let normalized: string;
    try {
      normalized = normalizeComponentName(component);
    } catch (error) {
      errors.push(describeError(error));
      return;
    }
    const label = `routes[${index}].components[${position}] ${JSON.stringify(component)}`;
    const resolution = resolveSectionRenderer(normalized);
    if (resolution.kind === "unsupported")
      errors.push(
        `unknown-component: ${label} requests a ${resolution.token} composition this template has no section for`,
      );
    else if (resolution.kind === "ambiguous")
      errors.push(
        `unknown-component: ${label} matches more than one registered section (${resolution.candidates.join(", ")}); name one of them`,
      );
  });
}

function validateRoute(
  route: unknown,
  index: number,
  seen: Set<string>,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(route)) {
    errors.push(`routes[${index}] must be an object`);
    return;
  }
  checkRouteShape(route, index, errors, check);
  checkNavTitleLength(route, index, errors);
  checkRouteSlugUniqueness(route, index, seen, errors);
  checkRouteComponentNames(route, index, errors);
}

function validateRoutes(
  routes: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!Array.isArray(routes) || routes.length === 0) {
    errors.push("routes must be a non-empty array of { slug, title, components[], noindex? }");
    return;
  }
  const seen = new Set<string>();
  routes.forEach((route, index) => {
    validateRoute(route, index, seen, errors, check);
  });
}

/**
 * Fact ids VerifiedBusinessFacts derives from first-class spec fields
 * (src/intelligence/verified-business-facts.ts). A business_facts entry becomes
 * fact `fact-<key>`; a key that lands on one of these ids would send SEO-Bot
 * two facts with one identity.
 */
export const GENERATED_FACT_IDS: readonly string[] = [
  "fact-business-name",
  "fact-vertical",
  "fact-states-served",
  "fact-primary-state",
  "fact-phone",
  "fact-contact-email",
  "fact-site-url",
];

function factIdForKey(key: string): string {
  return `fact-${key}`;
}

/** The value shapes SEO-Bot's verifiedBusinessFactSchema accepts. */
function isFactValue(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function describeFactValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array with a non-string item";
  if (typeof value === "number") return `the non-finite number ${String(value)}`;
  if (typeof value === "string") return "an empty string";
  return `a ${typeof value}`;
}

function validateBusinessFacts(facts: unknown, errors: string[]): void {
  if (facts === undefined) return;
  if (!isObject(facts)) {
    errors.push("business_facts, when present, must be a mapping of fact key to value");
    return;
  }
  const generatedIds = new Set(GENERATED_FACT_IDS);
  for (const [key, value] of Object.entries(facts)) {
    const factId = factIdForKey(key);
    if (generatedIds.has(factId))
      errors.push(
        `business-fact-id-collision: business_facts.${key} becomes fact ${factId}, which the spec already generates from a first-class field; rename the key or set the field itself`,
      );
    if (!isFactValue(value))
      errors.push(
        `business-fact-value-invalid: business_facts.${key} is ${describeFactValue(value)}; SEO-Bot accepts only a non-empty string, a finite number, a boolean or a list of strings`,
      );
  }
}

/**
 * Every mode except plan assembles the site, and SiteAssemblerStage renders
 * canonical URLs from seo_contract.site_url (or SITE_URL). Without it the run
 * fails only after the paid content calls.
 */
function validateSiteUrlForMode(
  root: Record<string, unknown>,
  options: DomainSpecValidationOptions,
  errors: string[],
): void {
  if (options.mode === undefined || options.mode === "plan") return;
  const contract = isObject(root.seo_contract) ? root.seo_contract : {};
  if (isNonEmptyString(contract.site_url)) return;
  const env = options.env ?? process.env;
  if (isNonEmptyString(env.SITE_URL)) return;
  errors.push(
    `missing-site-url: ${options.mode} mode assembles the site and needs seo_contract.site_url (or SITE_URL); set the client's canonical HTTPS URL`,
  );
}

function validateDesign(
  design: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(design)) {
    errors.push("design must be an object { status: 'resolved' | 'pending', palette?, fonts? }");
    return;
  }
  check(
    design.status === "resolved" || design.status === "pending",
    "design.status must be 'resolved' or 'pending'",
  );
  check(
    design.palette === undefined || isObject(design.palette),
    "design.palette, when present, must be an object",
  );
  check(
    design.fonts === undefined || isObject(design.fonts),
    "design.fonts, when present, must be an object",
  );
}

function validateVercelDeployHook(deployHook: unknown, errors: string[]): void {
  if (typeof deployHook !== "string") {
    errors.push("deploy.vercel_deploy_hook, when present, must be a string");
    return;
  }
  try {
    const hook = new URL(deployHook);
    if (hook.protocol !== "https:") errors.push("deploy.vercel_deploy_hook must use HTTPS");
  } catch {
    errors.push("deploy.vercel_deploy_hook must be a valid URL");
  }
}

function validateDeploy(
  deploy: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (deploy === undefined) return;
  if (!isObject(deploy)) {
    errors.push("deploy, when present, must be an object");
    return;
  }
  check(
    typeof deploy.github_repo === "string" &&
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(deploy.github_repo),
    "deploy.github_repo must be owner/repository",
  );
  check(
    validOptionalString(deploy.github_repo_id),
    "deploy.github_repo_id, when present, must be a non-empty string",
  );
  check(
    validOptionalString(deploy.source_branch),
    "deploy.source_branch, when present, must be a non-empty string",
  );
  validateOptionalEnvRef(deploy.publish_credential_ref, "deploy.publish_credential_ref", check);
  check(
    validOptionalString(deploy.vercel_project_id),
    "deploy.vercel_project_id, when present, must be a non-empty string",
  );
  validateOptionalEnvRef(
    deploy.seo_bot_github_credential_ref,
    "deploy.seo_bot_github_credential_ref",
    check,
  );
  validateOptionalEnvRef(
    deploy.seo_bot_vercel_deploy_hook_ref,
    "deploy.seo_bot_vercel_deploy_hook_ref",
    check,
  );
  if (deploy.vercel_deploy_hook !== undefined) {
    validateVercelDeployHook(deploy.vercel_deploy_hook, errors);
  }
}

function validateProvisionGithub(
  github: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(github)) {
    errors.push("provision.github must be an object");
    return;
  }
  check(
    typeof github.owner === "string" && /^[A-Za-z0-9-]{1,39}$/.test(github.owner),
    "provision.github.owner is invalid",
  );
  check(
    github.repository === undefined ||
      (typeof github.repository === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(github.repository)),
    "provision.github.repository is invalid",
  );
  check(
    github.visibility === undefined ||
      github.visibility === "private" ||
      github.visibility === "public",
    "provision.github.visibility must be private|public",
  );
  check(
    validOptionalString(github.description),
    "provision.github.description, when present, must be a non-empty string",
  );
  check(
    validOptionalString(github.source_branch),
    "provision.github.source_branch, when present, must be a non-empty string",
  );
  validateOptionalEnvRef(
    github.publish_credential_ref,
    "provision.github.publish_credential_ref",
    check,
  );
}

function validateVercelEnvironment(
  environment: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!Array.isArray(environment)) {
    errors.push("provision.vercel.environment must be an array");
    return;
  }
  const seenKeys = new Set<string>();
  environment.forEach((entry, index) => {
    if (!isObject(entry)) {
      errors.push(`provision.vercel.environment[${index}] must be an object`);
      return;
    }
    check(
      typeof entry.key === "string" && /^[A-Z][A-Z0-9_]*$/.test(entry.key),
      `provision.vercel.environment[${index}].key is invalid`,
    );
    if (typeof entry.key === "string") {
      if (seenKeys.has(entry.key))
        errors.push(`provision.vercel.environment contains duplicate key ${entry.key}`);
      seenKeys.add(entry.key);
    }
    check(
      typeof entry.value_ref === "string" && /^env:\/\/[A-Z][A-Z0-9_]*$/.test(entry.value_ref),
      `provision.vercel.environment[${index}].value_ref must be env://NAME`,
    );
    check(
      entry.type === undefined ||
        (typeof entry.type === "string" &&
          ["plain", "encrypted", "sensitive"].includes(entry.type)),
      `provision.vercel.environment[${index}].type is invalid`,
    );
    check(
      entry.targets === undefined ||
        (Array.isArray(entry.targets) &&
          entry.targets.length > 0 &&
          entry.targets.every((target) =>
            ["production", "preview", "development"].includes(String(target)),
          )),
      `provision.vercel.environment[${index}].targets is invalid`,
    );
  });
}

function validateProvisionVercel(
  vercel: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(vercel)) {
    errors.push("provision.vercel must be an object");
    return;
  }
  check(
    vercel.project === undefined ||
      (typeof vercel.project === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(vercel.project)),
    "provision.vercel.project is invalid",
  );
  check(
    validOptionalString(vercel.team_id),
    "provision.vercel.team_id, when present, must be a non-empty string",
  );
  if (vercel.environment !== undefined) {
    validateVercelEnvironment(vercel.environment, errors, check);
  }
}

function validateProvisionMaintenance(
  maintenance: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (!isObject(maintenance)) {
    errors.push("provision.maintenance must be an object");
    return;
  }
  validateOptionalEnvRef(
    maintenance.github_credential_ref,
    "provision.maintenance.github_credential_ref",
    check,
  );
  validateOptionalEnvRef(
    maintenance.vercel_deploy_hook_ref,
    "provision.maintenance.vercel_deploy_hook_ref",
    check,
  );
}

function validateProvision(
  provision: unknown,
  errors: string[],
  check: (condition: boolean, message: string) => void,
): void {
  if (provision === undefined) return;
  if (!isObject(provision)) {
    errors.push("provision, when present, must be an object");
    return;
  }
  check(
    provision.enabled === undefined || typeof provision.enabled === "boolean",
    "provision.enabled, when present, must be boolean",
  );
  validateProvisionGithub(provision.github, errors, check);
  validateProvisionVercel(provision.vercel, errors, check);
  if (provision.maintenance !== undefined) {
    validateProvisionMaintenance(provision.maintenance, errors, check);
  }
  check(
    provision.persist_deploy_block === undefined ||
      typeof provision.persist_deploy_block === "boolean",
    "provision.persist_deploy_block must be boolean",
  );
  check(
    provision.rollback_created_resources === undefined ||
      typeof provision.rollback_created_resources === "boolean",
    "provision.rollback_created_resources must be boolean",
  );
}

export interface DomainSpecValidationOptions {
  /**
   * The execution mode the spec will run in. Mode-dependent requirements
   * (site_url for every mode that assembles a site) are checked only when the
   * caller names the mode.
   */
  readonly mode?: ExecutionMode;
  /** Environment consulted for SITE_URL; defaults to process.env. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export function validateDomainSpec(
  parsed: unknown,
  specPath: string,
  options: DomainSpecValidationOptions = {},
): DomainSpec {
  const root = isObject(parsed) && "domain_spec" in parsed ? parsed.domain_spec : parsed;
  if (!isObject(root))
    fail(
      `Spec at ${specPath} is not a YAML mapping. Expected the flat DomainSpec (see fixtures/ci-test-spec.yaml).`,
    );

  const nestedHits = NESTED_MARKERS.filter((key) => key in root);
  if (nestedHits.length >= 2 && !("business_name" in root)) {
    fail(
      `Spec at ${specPath} looks like the rich NESTED authoring format (has ${nestedHits.join("/")}), ` +
        "but the pipeline needs the FLAT normalized DomainSpec. Provide a flat spec or run the spec normalizer first.",
    );
  }

  const errors: string[] = [];
  const check = (condition: boolean, message: string) => {
    if (!condition) errors.push(message);
  };
  check(
    typeof root.client_id === "string" && root.client_id.trim().length > 0,
    "client_id must be a non-empty string",
  );
  check(
    typeof root.business_name === "string" && root.business_name.trim().length > 0,
    "business_name must be a non-empty string",
  );
  check(
    typeof root.vertical === "string" && root.vertical.trim().length > 0,
    "vertical must be a non-empty string",
  );
  // Written into <html lang>, so it must be a tag a browser and a screen reader can resolve.
  check(
    root.language === undefined ||
      (typeof root.language === "string" && isLanguageTag(root.language)),
    'language, when present, must be a BCP 47 tag such as "en" or "es-MX"',
  );
  if (root.market_research !== undefined) {
    check(
      root.market_research === "requested" || root.market_research === "not_requested",
      "market_research must be requested or not_requested",
    );
  }

  validateGeography(root.geography, errors, check);
  validateRoutes(root.routes, errors, check);
  validateDesign(root.design, errors, check);
  validateSeoContract(root, errors, check);
  validateSiteUrlForMode(root, options, errors);
  validateBusinessFacts(root.business_facts, errors);
  validateSemanticAuthority(root, errors, check);
  validateAssets(root, errors, check);
  validateDeploy(root.deploy, errors, check);
  validateProvision(root.provision, errors, check);

  if (errors.length > 0)
    fail(`Spec at ${specPath} failed flat DomainSpec validation:\n  - ${errors.join("\n  - ")}`);
  return root as unknown as DomainSpec;
}
