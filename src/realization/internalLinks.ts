// L9_META: layer=realization, role=internal_link_expectations, status=active, version=1.0.0
//
// What the accepted content package's internal_links require of the built pages. The shell renders
// them (templates/sce-gdr-02 relatedLinks) and silently leaves out what it cannot link; this reads the
// same accepted package, never the rendered output, so rendered-site validation can prove that every
// linkable one is there and fail the build for one that names no page of this site.
import type { BuildContext } from "../pipeline/BuildContext.js";
import { normalizeRouteSlug } from "../validation/validate-generated-site.js";

export interface RouteLinkExpectation {
  /** Links the page must show in its main content, by the target's path and the anchor text. */
  links: Array<{ href: string; text: string }>;
  /** Links the package asks for that no page of this site can satisfy. */
  problems: string[];
}

const slugOf = (value: string): string | undefined => {
  try {
    return normalizeRouteSlug(value.length > 1 ? value.replace(/\/$/, "") : value);
  } catch {
    return undefined;
  }
};

/** Per normalized route slug. A route whose package entry carries no internal link is absent. */
export function internalLinkExpectations(
  ctx: Pick<BuildContext, "domainSpec" | "structuredContentPackage">,
): Map<string, RouteLinkExpectation> {
  const expectations = new Map<string, RouteLinkExpectation>();
  const routes = ctx.structuredContentPackage?.payload?.routes ?? [];
  const pathById = new Map(routes.map((route) => [route.route_id, route.path]));
  const published = new Map(
    ctx.domainSpec.routes.map((route) => [normalizeRouteSlug(route.slug), route]),
  );
  for (const route of routes) {
    const from = slugOf(route.path);
    if (!from || !published.has(from) || !route.internal_links?.length) continue;
    const expectation: RouteLinkExpectation = { links: [], problems: [] };
    const seen = new Set([from]);
    for (const link of route.internal_links) {
      const target = slugOf(pathById.get(link.target_route_id) ?? link.target_route_id);
      const page = target ? published.get(target) : undefined;
      const text = link.anchor_text?.trim() ?? "";
      if (!target || !page) {
        expectation.problems.push(
          `internal link "${text}" targets ${link.target_route_id}, which is not a page of this site`,
        );
        continue;
      }
      if (!text) {
        expectation.problems.push(`internal link to ${target} has no anchor text`);
        continue;
      }
      // A page never links itself, a noindex page is not promoted, and one link per target is enough.
      if (page.noindex === true || seen.has(target)) continue;
      seen.add(target);
      expectation.links.push({ href: target, text });
    }
    expectations.set(from, expectation);
  }
  return expectations;
}
