// L9_META: layer=service, role=content_guardrails, status=active, version=1.0.0
//
// Operator guardrails are authored as policy identifiers in DomainSpec
// (`guaranteed_roi`). The contract and SEO-Bot judge customer-facing prose, so
// the identifier is resolved to the phrase a reader would recognize
// (`guaranteed roi`) before either consumer sees it. A claim that already has
// whitespace is left verbatim.

/** Resolve operator policy identifiers to prose phrases, deduplicated and sorted. */
export function normalizedForbiddenClaims(claims: readonly string[]): string[] {
  const normalized = claims
    .map((claim) => claim.trim())
    .filter(Boolean)
    .map((claim) => (/\s/.test(claim) ? claim : claim.replaceAll("_", " ").replace(/\s+/g, " ")))
    .filter(Boolean);
  return [...new Set(normalized)].sort((a, b) => a.localeCompare(b));
}

/** The effective guardrails: operator restrictions first, then any blueprint additions. */
export function effectiveForbiddenClaims(
  operatorClaims: readonly string[],
  blueprintClaims: readonly string[],
): string[] {
  return normalizedForbiddenClaims([...operatorClaims, ...blueprintClaims]);
}
