// L9_META: layer=validation, role=site_link_check, status=active, version=1.0.0
//
// How the built pages of one site link to each other, judged once for the whole site. The per-route
// checks (rendered-site.ts) already prove that every link leads to a built page and that the links the
// content package asks for are shown. What no single page can show is here: a page nothing links to, a
// page that links to itself or twice to the same place, and a link that arrives only through a redirect.
//
// The graph and its words (orphan, self link, duplicate, content depth) are bot-interop's, the same
// functions SEO-Bot plans the site with and reads the live site with.
import {
  analyzeLinkGraph,
  type LinkGraphEdge,
  type LinkGraphReport,
  type LinkRegion,
} from "@quantum-l9/bot-interop";

/** A same-site link inside <main>, as the browser found it. */
export interface MainLink {
  href: string;
  text: string;
  /** The content section it stands in; null outside every section. Absent on facts that predate it. */
  section_id?: string | null;
  /** `contextual`: inside a sentence. `related`: in a list of pages, a card or a button. */
  region?: LinkRegion;
  /** Its words are body copy (a paragraph, step or bullet), also when the link is all of it. */
  in_copy?: boolean;
  /** A call to action, which a page may repeat. */
  action?: boolean;
}

export interface SiteLinkPage {
  /** The route's normalized slug. */
  route: string;
  indexable: boolean;
  /** Every same-site link of the page, header and footer included. */
  internal_links: readonly string[];
  main_links: readonly MainLink[];
}

export interface SiteLinkExpectation {
  /**
   * Pages the content contract planned a link to (bot-interop 1.12.0). One that only the menu leads to
   * is a fault. For any other page that is said in the detail: SEO-Bot found no page to link it from, or
   * never planned this site, and refusing a paid build would not add the link.
   */
  planned: ReadonlySet<string>;
  /** Paths the site's own redirect map answers, as vercel.json writes them. */
  redirects: readonly string[];
}

export interface SiteLinkReport {
  graph: LinkGraphReport;
  faults: string[];
  /** What a reader should know that is not a fault. */
  notes: string[];
}

const pathOf = (href: string): string => href.split(/[?#]/)[0] ?? "";
const routeOf = (href: string): string => {
  const path = pathOf(href);
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
};

/** Judge the links of a whole site. Pure: the same pages give the same report. */
export function siteLinkReport(
  pages: readonly SiteLinkPage[],
  expected: SiteLinkExpectation,
): SiteLinkReport {
  const known = new Set(pages.map((page) => page.route));
  const redirected = new Set(expected.redirects);
  const faults: string[] = [];
  const edges: LinkGraphEdge[] = [];
  for (const page of pages) {
    const inContent = new Set<string>();
    // Left out: an anchor within the page, which leads nowhere else, and a breadcrumb, which is
    // navigation and is read with it below. A link to a section of another page leads to that page.
    const links = page.main_links.filter(
      (link) =>
        link.region !== "navigation" &&
        !(link.href.includes("#") && routeOf(link.href) === page.route),
    );
    // A page may ask for the same action in several places; that is one link between two pages.
    for (const link of [...links].sort(
      (a, b) => Number(a.action === true) - Number(b.action === true),
    )) {
      const to = routeOf(link.href);
      if (!known.has(to) || (link.action === true && (inContent.has(to) || to === page.route)))
        continue;
      inContent.add(to);
      edges.push({ from: page.route, to, region: link.region ?? "related" });
    }
    for (const href of new Set(page.internal_links)) {
      const to = routeOf(href);
      if (redirected.has(pathOf(href)))
        faults.push(`${page.route} links to ${href}, which only redirects`);
      if (known.has(to) && !inContent.has(to))
        edges.push({ from: page.route, to, region: "navigation" });
    }
  }
  const graph = analyzeLinkGraph(
    pages.map(({ route, indexable }) => ({ route_id: route, path: route, indexable })),
    edges,
  );
  for (const { route_id } of graph.self_links) faults.push(`${route_id} links to itself`);
  for (const { from, to, count } of graph.duplicate_links)
    faults.push(`${from} links to ${to} ${count} times`);
  const notes: string[] = [];
  const inbound = new Map(graph.pages.map((page) => [page.route_id, page.inbound]));
  for (const route of graph.orphans) {
    if ((inbound.get(route)?.navigation ?? 0) === 0) faults.push(`no page links to ${route}`);
    else
      (expected.planned.has(route) ? faults : notes).push(
        `only the header or footer links to ${route}; no page's content does`,
      );
  }
  return { graph, faults, notes };
}
