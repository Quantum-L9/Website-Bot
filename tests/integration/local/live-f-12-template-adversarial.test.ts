// L9_META: layer=test, role=template_adversarial_rendered, status=active, version=1.0.0
//
// LIVE-F-12: anticipate the template's rendered-site failures instead of
// waiting for live runs to find them one at a time (live runs 8 and c9-live-8
// failed site-quality-check on a CTA band that wrapped its heading and button
// in one link). This builds one REDESIGN_IMPROVE site whose five routes are
// the Quantum AI Partners page layouts (slugs, titles and layout templates of
// inputs/quantum_ai_partners/domain_spec.normalized.yaml) plus one long-titled
// service route, and whose blueprint renders every registered section
// component and both layout variants. The structured copy is adversarial but
// spec-legal: long title-case headings and labels, sections with no heading
// or no eyebrow, one-item and many-item lists, long words, adjacent CTA and
// phone buttons. The site is built for real, then judged by the same two
// checkers the pipeline runs: the rendered-site quality checker through
// SiteQualityCheckStage, and rendered-site validation at desktop and mobile
// width. Every finding is a template defect to fix in the component that
// produced it; no checker rule is relaxed here. The site is built twice: with
// its titles as planned, which the compiler shell fails today (its one-row
// navigation lists every route, M5-MIG-G03, and an eyebrow has no rendering of
// its own, M5-MIG-G04: a todo witness), and with those labels shortened, so
// every other defect class stays guarded. Copy is a fixture of this
// file, not recorded client copy. Requires the Playwright chromium binary;
// its absence fails this test, never skips it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  type StructuredContentRoute,
  sealIntelligenceArtifact,
  WEBSITE_INTELLIGENCE_SCHEMAS,
} from "@quantum-l9/bot-interop";
import type { BuildContext, DomainSpec } from "../../../src/pipeline/BuildContext.js";
import { LeadEndpointVerificationStage } from "../../../src/stages/LeadEndpointVerificationStage.js";
import { routeVisualExpectations } from "../../../src/stages/RenderedSiteValidationStage.js";
import { SiteBuildStage } from "../../../src/stages/SiteBuildStage.js";
import { SiteQualityCheckStage } from "../../../src/stages/SiteQualityCheckStage.js";
import { StructuredContentProjectionStage } from "../../../src/stages/StructuredContentProjectionStage.js";
import {
  PlaywrightSiteRenderer,
  type RenderedSiteValidationReport,
} from "../../../src/validation/rendered-site.js";
import type { SiteQualityReport } from "../../../src/validation/site-quality/checks.js";
import { runSiteQuality } from "../../../src/validation/site-quality/run.js";
import { normalizeRouteSlug } from "../../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../../helpers/compilerPathFixture.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";
import {
  makeRedesignAuthorities,
  type RedesignRouteFixture,
} from "../../unit/redesign-fixtures.js";

const BUSINESS = "Quantum AI Partners";
const PRIMARY = "Get AI Here";
const LONG_SERVICE = "/services/enterprise-crm-relationship-graph-enrichment";

/** The QAP routes (slug, title, layout template) plus one long-titled service route. */
const ROUTES: DomainSpec["routes"] = [
  {
    slug: "/",
    title: "CRM Transformation & AI RevOps",
    components: ["hero"],
    template: "layout:editorial",
  },
  {
    slug: "/crm-transformation",
    title: "CRM Transformation",
    components: ["hero"],
    template: "layout:diagram",
  },
  { slug: "/revops", title: "AI RevOps", components: ["hero"], template: "layout:editorial" },
  {
    slug: "/how-it-works",
    title: "How It Works",
    components: ["hero"],
    template: "layout:diagram",
  },
  {
    slug: "/contact",
    title: "Start the Conversation",
    components: ["hero"],
    template: "layout:editorial",
  },
  {
    slug: LONG_SERVICE,
    // Six title-case words: the longest nested title the footer sitemap and the
    // service card can render as link text without run-on-text. A longer one
    // trips it (open LIVE-F-12 finding A, a checker/spec decision, not a
    // component defect), so it is not exercised here.
    title: "Enterprise CRM Relationship Graph Enrichment Program",
    components: ["hero"],
  },
] as DomainSpec["routes"];

/**
 * Every registered section component and both layout variants, across the five
 * layouts: per route, its sections as "section_id:component_class".
 */
const PLAN: Record<string, string> = {
  "/": "hero:hero problem:editorial offer:services-overview steps:process-steps proof:trust-signals paths:audience-paths questions:faq-accordion closing:cta-banner",
  "/crm-transformation":
    "hero:hero graph:diagram graph-single:diagram evidence:prose work:gallery closing:cta-banner",
  "/revops":
    "hero:hero discovery:editorial actions:prose coverage:service-area notice:compliance-note questions:faq-accordion closing:cta-banner",
  "/how-it-works":
    "hero:hero steps:process-steps graph:diagram more-services:services-overview closing:cta-banner",
  "/contact": "hero:hero inquiry:editorial availability:prose thanks:confirmation",
  [LONG_SERVICE]: "hero:hero detail:editorial",
};
const BLUEPRINT: RedesignRouteFixture[] = Object.entries(PLAN).map(([route_id, plan]) => ({
  route_id,
  sections: plan.split(" ").map((entry) => {
    const [section_id, component_class] = entry.split(":");
    return { section_id, component_class };
  }),
}));

// Adversarial, spec-legal copy. Headings and labels are long and title-case;
// some sections carry no heading (or only an eyebrow); lists have one item and
// many items; one word is long enough to overflow a 390px column.
const LONG_HEADING = "Turn Every CRM Record Into A Governed Revenue Relationship Graph";
const LONG_WORD = "Hyperpersonalization";
const para = (text: string) => ({ kind: "paragraph" as const, text });
const bullets = (...items: string[]) => ({ kind: "bullets" as const, items });
const steps = (...items: string[]) => ({ kind: "steps" as const, items });
const toContact = { label: PRIMARY, action: "/contact" };

function routeCopy(
  route_id: string,
  sections: StructuredContentRoute["sections"],
  faqs: StructuredContentRoute["faqs"] = [],
): StructuredContentRoute {
  return {
    route_id,
    path: route_id,
    metadata: {
      title: `${ROUTES.find((route) => route.slug === route_id)?.title ?? route_id} | ${BUSINESS}`,
      description: `How ${BUSINESS} approaches ${route_id === "/" ? "CRM transformation" : route_id.slice(1)} for revenue teams.`,
    },
    sections,
    faqs,
    internal_links: [],
    schema_content_inputs: {},
  };
}

function packageRoutes(): StructuredContentRoute[] {
  return [
    routeCopy(
      "/",
      [
        {
          section_id: "hero",
          eyebrow: "CRM Transformation And AI Revenue Operations",
          heading: LONG_HEADING,
          subheading:
            "Existing CRM data becomes a relationship graph your revenue team can act on.",
          blocks: [
            para(
              "We connect, enrich and govern the records you already own, then turn them into prioritized next actions a person approves.",
            ),
          ],
          cta: toContact,
        },
        {
          section_id: "problem",
          eyebrow: "Why CRM Rows Hide The Relationships That Close Deals",
          blocks: [
            para(
              "A CRM stores rows. Buying decisions run through relationships between people, accounts and opportunities that rows never show.",
            ),
            bullets("Duplicate accounts"),
          ],
        },
        {
          section_id: "offer",
          heading: "CRM Transformation And AI RevOps Services For Revenue Teams",
          blocks: [
            para(
              "Two engagements share one evidence graph, so what the first one learns the second one can act on.",
            ),
          ],
          cta: toContact,
        },
        {
          section_id: "steps",
          heading: "Connect, Enrich, Activate And Close In Four Governed Steps",
          blocks: [
            steps(
              "Connect your existing CRM without migrating anything.",
              "Enrich accounts and contacts with evidence you can inspect.",
              "Activate prioritized next actions that a person approves.",
              "Close deals and measure the ones that actually closed.",
            ),
          ],
          cta: toContact,
        },
        {
          section_id: "proof",
          heading: "Evidence You Can Inspect Before You Act On It",
          blocks: [
            bullets(
              "Every enrichment cites its source",
              "Human approval before any outreach",
              "No data leaves your CRM tenancy",
              "Read-only by default",
              "Audit trail per action",
              "Role-based access",
            ),
          ],
        },
        {
          section_id: "paths",
          heading: "Choose The Starting Point That Matches Your Revenue Team",
          blocks: [
            bullets(
              "Revenue leaders who need pipeline they can trust.",
              "Operations teams who maintain the CRM every day.",
            ),
          ],
          cta: toContact,
        },
        {
          section_id: "questions",
          heading: "Questions Revenue Leaders Ask Before Starting A CRM Transformation",
          blocks: [para("Short answers to what buyers ask in the first conversation.")],
          cta: toContact,
        },
        {
          section_id: "closing",
          heading: "Talk To Quantum AI Partners About Your CRM Transformation Program",
          blocks: [],
          cta: toContact,
        },
      ],
      [
        {
          question: "Do we have to migrate off our current CRM?",
          answer: "No. We work on top of the CRM you already run.",
        },
        {
          question: "Who approves the actions the system suggests?",
          answer: "A person on your team approves every action before it happens.",
        },
        {
          question: `Is ${LONG_WORD} part of the engagement?`,
          answer: "Only where the evidence supports it, and always with approval.",
        },
      ],
    ),
    routeCopy("/crm-transformation", [
      {
        section_id: "hero",
        heading: "CRM Transformation",
        blocks: [
          para(
            "Most revenue teams already hold years of account history, meeting notes and opportunity records, yet the links between those records live only in the memory of the people who created them. The transformation work makes those links explicit, so a new account executive can see who introduced whom, which contacts moved past deals, and where a stalled opportunity shares a sponsor with one that closed last quarter.",
          ),
          para(
            "We turn the records in your CRM into a graph of the relationships that drive revenue.",
          ),
        ],
        cta: toContact,
      },
      {
        section_id: "graph",
        heading: "From CRM Rows To A Relationship Graph In Three Stages",
        blocks: [
          para("Rows are connected into accounts, people and opportunities."),
          bullets(
            "Accounts",
            "People",
            "Opportunities",
            "Signals",
            "Evidence",
            "Actions",
            "Outcomes",
          ),
          {
            kind: "quote",
            text: "We finally saw which relationships actually moved our deals.",
            attribution: "Illustrative revenue leader",
          },
        ],
      },
      {
        section_id: "graph-single",
        blocks: [
          para(
            "An illustrative three-dimensional view shows how accounts, people and opportunities connect.",
          ),
        ],
      },
      {
        section_id: "evidence",
        blocks: [
          para(
            `Every enrichment cites its source, and ${LONG_WORD}-level detail is only shown when the evidence supports it.`,
          ),
        ],
      },
      {
        section_id: "work",
        heading: "Illustrative Relationship Graph Views From A Fictional Example Account",
        blocks: [
          para("These illustrations are fictional and show the kind of view the graph supports."),
        ],
      },
      {
        section_id: "closing",
        heading: "See What Your CRM Already Knows",
        blocks: [para("Start with one conversation about the data you already have.")],
        cta: toContact,
      },
    ]),
    routeCopy(
      "/revops",
      [
        {
          section_id: "hero",
          eyebrow: "AI RevOps",
          heading: "Evidence-Based Prioritization With Human-Approved Next Actions",
          blocks: [
            para(
              "Revenue operations teams spend much of their week reconciling fields, chasing updates and building reports that are stale by the time anyone reads them. With the graph in place, the same team reviews a short list of suggested next steps, each one showing the evidence behind it, approves the ones that make sense, and records why the others were declined so the next suggestion improves.",
            ),
            para(
              "AI RevOps turns the graph into prioritized work that people approve and follow through.",
            ),
          ],
          cta: toContact,
        },
        {
          section_id: "discovery",
          heading: "Opportunity Discovery Grounded In The Evidence Graph",
          blocks: [
            para(
              "Opportunities are ranked by the evidence behind them, not by a score nobody can explain.",
            ),
          ],
        },
        {
          section_id: "actions",
          heading: "Governed Actions",
          blocks: [steps("Suggest", "Approve", "Act", "Measure")],
        },
        {
          section_id: "coverage",
          heading: "Revenue Teams We Work With Across The United States",
          blocks: [bullets("United States")],
        },
        {
          section_id: "notice",
          heading: "What We Do Not Promise",
          blocks: [
            para(
              "We never guarantee closed deals or revenue; results depend on your team, market and data.",
            ),
          ],
        },
        {
          section_id: "questions",
          blocks: [para("Answers about how governed actions work in practice.")],
        },
        {
          section_id: "closing",
          heading: "Put Your Pipeline On Evidence",
          blocks: [],
          cta: toContact,
        },
      ],
      [
        {
          question: "Does anything happen without approval?",
          answer: "No. Every action waits for a person on your team.",
        },
      ],
    ),
    routeCopy("/how-it-works", [
      {
        section_id: "hero",
        heading: "How It Works",
        blocks: [
          para(
            "Nothing in these four steps requires replacing the tools your team already uses every day. Each step produces something you can inspect before the next one starts: a connection report, an enrichment log with sources, a queue of proposed actions, and a closed-deal measure that counts only opportunities your own CRM marks as won, so progress is visible in terms your leadership already trusts.",
          ),
          para("Four steps take you from the CRM you have to deals you can measure."),
        ],
        cta: toContact,
      },
      {
        section_id: "steps",
        heading: "Connect, Enrich And Transform, Activate RevOps, Close Deals",
        blocks: [steps("Connect")],
      },
      {
        section_id: "graph",
        heading: "An Illustrative Example Of Potential Deal Progression",
        blocks: [
          para("A fictional account moves from a dormant record to an approved next action."),
          para("The relationship graph shows who influences the decision and why."),
          para("A person approves the outreach before anything is sent."),
        ],
      },
      {
        section_id: "more-services",
        heading: "Where Each Step Leads Next",
        blocks: [para("Each step hands its evidence to the next, so nothing is collected twice.")],
      },
      {
        section_id: "closing",
        heading: "Start With Step One",
        blocks: [para("Connecting your CRM is the first conversation.")],
        cta: toContact,
      },
    ]),
    routeCopy("/contact", [
      {
        section_id: "hero",
        heading: "Start the Conversation",
        blocks: [para("Tell us about your CRM and what your revenue team needs from it.")],
        cta: toContact,
      },
      {
        section_id: "inquiry",
        heading: "What To Include In Your First Message To Our Team",
        blocks: [bullets("Your CRM platform and roughly how many records it holds.")],
      },
      {
        section_id: "availability",
        heading: "How The First Conversation Works",
        blocks: [para("We read every message and reply by email to arrange a first conversation.")],
      },
      {
        section_id: "thanks",
        heading: "Thank You For Reaching Out To Quantum AI Partners Today",
        blocks: [para("We will reply by email.")],
      },
    ]),
    routeCopy(LONG_SERVICE, [
      {
        section_id: "hero",
        heading: "Enterprise CRM Relationship Graph Enrichment And Evidence Program",
        blocks: [
          para(
            "Large organisations usually run several CRM instances, or one instance carved up by region and product line, and the same customer appears in each of them under slightly different names. The enterprise program reconciles those records into one relationship graph, keeps every merge decision reviewable, and lets each business unit keep ownership of its own accounts while sharing the evidence that connects them across the company.",
          ),
          para("A structured program for enterprises whose CRM spans many business units."),
        ],
        cta: toContact,
      },
      {
        section_id: "detail",
        eyebrow: "Program Detail",
        heading: "What The Enterprise Program Covers",
        blocks: [
          para("Business units, shared accounts and the evidence behind every merged record."),
          para(
            "The program starts with a read-only inventory of every instance and the fields each business unit relies on, then proposes a reconciliation plan that names which records would merge and why. Nothing merges until the owning team approves it, every approved merge keeps a link back to its source records, and a reversal restores the originals exactly, so the shared graph never erases a unit's own history or reporting.",
          ),
        ],
      },
    ]),
  ];
}

/** Related links (rendered as a list of links under the page): one short, one long anchor. */
function withRelatedLinks(routes: StructuredContentRoute[]): StructuredContentRoute[] {
  const [home, ...rest] = routes;
  return [
    {
      ...home,
      internal_links: [
        {
          target_route_id: "/how-it-works",
          anchor_text: "how the four steps fit together in practice",
        },
        { target_route_id: "/contact", anchor_text: "Contact our team" },
      ],
    },
    ...rest,
  ];
}

/** Labels the compiler shell cannot carry yet, and the short form the guarded build uses. */
const SHORT_LABELS: Record<string, string> = {
  "CRM Transformation & AI RevOps": "CRM Transformation",
  "Start the Conversation": "Contact",
  "Enterprise CRM Relationship Graph Enrichment Program": "Enterprise Program",
  "Why CRM Rows Hide The Relationships That Close Deals": "Why CRM Rows Hide Relationships",
};
/** The same fixture value with every such label shortened, wherever it is the whole string. */
const shortened = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_key, entry: unknown) =>
    typeof entry === "string" ? (SHORT_LABELS[entry] ?? entry) : entry,
  ) as T;

interface JudgedSite {
  ctx: BuildContext;
  quality?: SiteQualityReport;
  qualityError?: unknown;
  rendered: RenderedSiteValidationReport;
}
const builds: BuildContext[] = [];
/** The guarded build (labels shortened) and the build of the titles as planned. */
let guarded: JudgedSite;
let planned: JudgedSite;

async function build(copy: <T>(value: T) => T): Promise<JudgedSite> {
  const ctx = fixtureContext({
    business_name: BUSINESS,
    routes: copy(ROUTES),
    seo_contract: {
      site_url: "ci-test.example.com",
      contact_email: "hello@example.com",
      contact_route: "/contact",
      phone: "+1 (555) 010-0100",
    },
    conversion_authority: {
      primary_action: PRIMARY,
      secondary_actions: [],
      cta_library: [PRIMARY],
    },
  } as Partial<DomainSpec>);
  builds.push(ctx);
  ctx.buildIntent = "REDESIGN_IMPROVE";
  ctx.generatedContent.clear();
  const authorities = makeRedesignAuthorities(BLUEPRINT, { primaryAction: PRIMARY });
  ctx.websiteBlueprint = authorities.websiteBlueprint;
  ctx.pageContentContract = authorities.pageContentContract;
  ctx.structuredContentPackage = sealIntelligenceArtifact({
    artifact_type: "structured_content_package",
    client_id: ctx.clientId,
    build_id: ctx.buildId,
    producer: { repo: "SEO-Bot", version: "1.0.0" },
    produced_at: "2026-12-01T00:00:00.000Z",
    payload: {
      schema: WEBSITE_INTELLIGENCE_SCHEMAS.structuredContentPackage,
      page_content_contract_ref: {
        artifact_type: "page_content_contract",
        artifact_id: authorities.pageContentContract.artifact_id,
        payload_digest: authorities.pageContentContract.integrity.payload_digest,
      },
      routes: copy(withRelatedLinks(packageRoutes())),
      validation: {
        seo_blueprint_passed: true,
        contract_passed: true,
        unsupported_claims: [],
        failed_requirements: [],
      },
      route_evidence: [],
    },
  });
  await new StructuredContentProjectionStage().run(ctx);
  // Offline: the contact-action check is a shape check and sends nothing.
  await new LeadEndpointVerificationStage(async () => {
    throw new Error("no network in this test");
  }).run(ctx);
  await realizeCompilerPathFixture(ctx);
  await new SiteBuildStage().run(ctx);
  assert.ok(ctx.distDir, "astro check + astro build produced dist");

  // The pipeline's own stage and options; the report is kept for assertions.
  let quality: SiteQualityReport | undefined;
  let qualityError: unknown;
  try {
    await new SiteQualityCheckStage(async (invocation) => {
      quality = await runSiteQuality(invocation);
      return quality;
    }).run(ctx);
  } catch (error) {
    qualityError = error;
  }

  const expectations = routeVisualExpectations(ctx);
  const rendered = await new PlaywrightSiteRenderer().render({
    buildId: ctx.buildId,
    clientId: ctx.clientId,
    distDir: ctx.distDir,
    routes: ctx.domainSpec.routes.map((route) => ({
      slug: route.slug,
      title: route.title,
      noindex: route.noindex,
      expect: expectations.get(normalizeRouteSlug(route.slug)),
    })),
    screenshotDir: join(ctx.evidenceStore.rootDir, "renders"),
  });
  return { ctx, quality, qualityError, rendered };
}

before(
  async () => {
    guarded = await build(shortened);
    planned = await build((value) => value);
  },
  { timeout: 900_000 },
);

after(() => {
  for (const ctx of builds) cleanupContext(ctx);
});

function assertQualityPasses({ quality, qualityError }: JudgedSite): void {
  assert.ok(quality, `the quality checker ran: ${String(qualityError)}`);
  assert.deepEqual(quality.errors, [], JSON.stringify(quality.errors));
  const failures = quality.findings.filter((finding) => finding.severity === "fail");
  assert.deepEqual(failures, [], JSON.stringify(failures, null, 2));
  assert.equal(qualityError, undefined, String(qualityError));
}

function assertRenderPasses({ rendered }: JudgedSite): void {
  const failed = rendered.routes.flatMap((route) =>
    route.checks
      .filter((check) => check.status !== "PASS")
      .map((check) => ({ route: route.route, viewport: route.viewport, check })),
  );
  assert.deepEqual(failed, [], JSON.stringify(failed, null, 2));
  const viewports = new Set(rendered.routes.map((route) => route.viewport));
  assert.deepEqual([...viewports].sort(), ["desktop", "mobile"]);
}

void test("the build renders every planned section of every route, in blueprint order", () => {
  for (const { route_id, sections } of BLUEPRINT) {
    const html = readFileSync(
      join(guarded.ctx.distDir as string, route_id.slice(1), "index.html"),
      "utf-8",
    );
    assert.deepEqual(
      [...html.matchAll(/data-section-id="([^"]+)"/g)].map((match) => match[1]),
      sections.map((section) => section.section_id),
      route_id,
    );
  }
});

void test("the build renders each registered section component and both layout variants distinctly (open gap M5-MIG-G02)", {
  todo: "M5-MIG-G02: the compiler shell has one section component; a component class or a layout variant selects no rendering of its own. Owner: L6 seam (presentation authoring) + L3 shell templates.",
}, () => {
  const classes = new Set<string>();
  for (const { route_id } of BLUEPRINT) {
    const html = readFileSync(
      join(guarded.ctx.distDir as string, route_id.slice(1), "index.html"),
      "utf-8",
    );
    for (const match of html.matchAll(/data-(?:section|layout)="([a-z_]+)"/g))
      classes.add(match[1] ?? "");
  }
  for (const expected of [
    "services_overview",
    "process",
    "trust_bar",
    "audience_paths",
    "gallery",
    "service_area",
    "compliance_note",
    "confirmation",
    "editorial",
    "diagram",
  ])
    assert.ok(classes.has(expected), `${expected} rendered (saw ${[...classes].join(", ")})`);
});

void test("the rendered-site quality checker passes the adversarial site", () => {
  assertQualityPasses(guarded);
});

void test("rendered-site validation passes every route at desktop and mobile width", () => {
  assertRenderPasses(guarded);
});

void test("both checkers pass the adversarial site with its titles as planned (open gaps M5-MIG-G03, M5-MIG-G04)", {
  todo: "M5-MIG-G03: the shell's one-row primary navigation lists every route, so long titles overflow it at 1440px and a nested service title fails nav-label-run-on; M5-MIG-G04: a long eyebrow is shown as body copy. Owner: L3 shell layout.",
}, () => {
  assertRenderPasses(planned);
  assertQualityPasses(planned);
});
