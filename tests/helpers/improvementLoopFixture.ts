// L9_META: layer=test, role=improvement_loop_fixture, status=active, version=1.0.0
//
// Sealed proposals, SEO-Bot's list of them over loopback HTTP, and a released build whose handoff
// is still to be emitted: the two ends of the improvement loop, for the tests of both.
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import {
  BOT_INTEROP_CONTRACT_DIGEST,
  IMPROVEMENT_PROPOSAL_SCHEMA,
  type ImprovementProposalV1,
  sealImprovementProposal,
} from "@quantum-l9/bot-interop";
import {
  type ImprovementSnapshot,
  selectImprovements,
} from "../../src/intelligence/improvement-snapshot.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import type { DeploymentEvidence } from "../../src/pipeline/evidence/DeploymentEvidence.js";
import { FileEvidenceStore } from "../../src/pipeline/evidence/FileEvidenceStore.js";
import { ReleaseReceiptFinalizerStage } from "../../src/stages/ReleaseReceiptFinalizerStage.js";
import { ReleaseReceiptStage } from "../../src/stages/ReleaseReceiptStage.js";
import { ACCESSIBILITY_REPORT_SCHEMA } from "../../src/validation/accessibility-report.js";
import { contentDigest, type RouteContent } from "../../src/validation/route-content-digest.js";
import {
  fixtureAssemblyManifest,
  fixtureBuildProof,
  fixtureDeploymentEvidence,
  fixturePublicationEvidence,
} from "./siteFactoryFixture.js";

export const CLIENT = "ci-test-client";
export const SITE = "ci-test.example.com";
export const FIRST = "11111111-1111-4111-8111-111111111111";
export const SECOND = "22222222-2222-4222-8222-222222222222";

type Payload = Parameters<typeof sealImprovementProposal>[0];

export function proposal(
  id: string = FIRST,
  overrides: Partial<Payload> = {},
): ImprovementProposalV1 {
  return sealImprovementProposal({
    schema: IMPROVEMENT_PROPOSAL_SCHEMA,
    proposal_id: id,
    client_id: CLIENT,
    site: SITE,
    action: "meta_title_update",
    module: "serp-intelligence",
    proposed_at: "2026-07-01T09:00:00.000Z",
    target: { page: "/services", keyword: "roof repair" },
    untrusted_text: { description: "Update the title", rationale: "Rank higher", truncated: [] },
    evidence_refs: [],
    approval: { approved_by: "operator", approved_at: "2026-07-02T09:00:00.000Z" },
    ...overrides,
  });
}

export function snapshotOf(
  proposals: ImprovementProposalV1[] = [proposal(FIRST), proposal(SECOND)],
  overrides: { listed_at?: string; contract_digest?: string } = {},
): ImprovementSnapshot {
  return selectImprovements(
    {
      client_id: proposals[0]?.client_id ?? CLIENT,
      listed_at: "2026-07-19T00:00:00.000Z",
      contract_digest: BOT_INTEROP_CONTRACT_DIGEST,
      proposals,
      ...overrides,
    },
    proposals.map((entry) => entry.proposal_id),
  );
}

export interface ListServer {
  url: string;
  requests: Array<{ url: URL; authorization?: string }>;
  close: () => Promise<void>;
}

/** SEO-Bot's listing route: `answer` decides status and body from the request. */
export async function startListServer(
  answer: (url: URL) => { status?: number; body: unknown },
): Promise<ListServer> {
  const requests: ListServer["requests"] = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({ url, authorization: request.headers.authorization });
    const { status = 200, body } = answer(url);
    response.writeHead(status, { "content-type": "application/json" });
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("list server has no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

export const listBody = (
  proposals: ImprovementProposalV1[],
  overrides: Record<string, unknown> = {},
) => ({
  contract_digest: BOT_INTEROP_CONTRACT_DIGEST,
  client_id: CLIENT,
  listed_at: new Date().toISOString(),
  proposals,
  ...overrides,
});

export const pageContent = (overrides: Partial<RouteContent> = {}): RouteContent => ({
  title: "Services | CI Test Business",
  description: "What we do.",
  robots: "",
  headings: [{ level: 1, text: "Services" }],
  text: "Services We repair roofs. © 2026 CI Test Business",
  links: ["/", "tel:+15550100"],
  image_alts: ["A roof"],
  json_ld: ['{"@type":"Organization","name":"CI Test Business"}'],
  ...overrides,
});

const VIEWPORTS = ["desktop", "mobile"];

/** The report RenderedSiteValidationStage leaves, as far as the handoff reads it. */
export function writeRenderedReport(
  ctx: BuildContext,
  distDigest: string,
  pages: Record<string, Partial<RouteContent>> = {},
): void {
  const routes = ctx.domainSpec.routes.flatMap((route) =>
    VIEWPORTS.map((viewport) => ({
      route: route.slug,
      viewport,
      content_digest: contentDigest(
        pageContent({ title: route.title, ...pages[route.slug] }),
        2026,
      ),
    })),
  );
  writeFileSync(
    join(ctx.evidenceStore.rootDir, "rendered-site-validation.json"),
    JSON.stringify({
      build_id: ctx.buildId,
      dist_digest: distDigest,
      viewports: VIEWPORTS.map((name) => ({ name })),
      routes,
      status: "PASS",
    }),
  );
}

export interface ReleaseOptions {
  deployment?: Partial<DeploymentEvidence>;
  pages?: Record<string, Partial<RouteContent>>;
  /** Leave the rendered-site report out, as a build from before the digests has it. */
  report?: false;
  commitSha?: string;
}

/** What the gates before a production release leave when they pass (Qualification.ts). */
function writeQualificationReports(ctx: BuildContext, distDigest: string): void {
  const reports = {
    "hosting-report.json": { status: "PASS", findings: [] },
    "performance-report.json": {
      schema: "website-bot.performance-report/v1",
      status: "PASS",
      enforcement: "blocking",
      refuses_release: false,
      dist_digest: distDigest,
      conditions_digest: "4".repeat(64),
      reused: false,
    },
    "discoverability-report.json": { status: "PASS", contract_version: "1.0.0" },
    "accessibility-report.json": {
      schema: ACCESSIBILITY_REPORT_SCHEMA,
      status: "PASS",
      enforcement: "advisory",
      refuses_release: false,
      dist_digest: distDigest,
      reused: false,
      summary: { violations: 0, undecided_contrast: 0, undecided_other: 0 },
    },
  };
  for (const [name, report] of Object.entries(reports))
    writeFileSync(join(ctx.evidenceStore.rootDir, name), JSON.stringify(report));
}

/** Everything up to the handoff: persisted, sealed evidence of a released production build. */
export async function prepareRelease(ctx: BuildContext, options: ReleaseOptions = {}) {
  ctx.mode = "end-to-end";
  ctx.deployTarget = {
    githubRepo: "example/disposable-site",
    githubRepoId: "123",
    sourceBranch: "main",
    vercelProjectId: "prj_1",
    seoBotGithubCredentialRef: "env://SEO_BOT_SITE_GITHUB_TOKEN",
  };
  ctx.evidenceStore = new FileEvidenceStore({
    rootDir: ctx.evidenceStore.rootDir,
    clientId: ctx.clientId,
    buildId: ctx.buildId,
    mode: "end-to-end",
  });
  ctx.evidenceIndex = await ctx.evidenceStore.initialize();
  const assembly = fixtureAssemblyManifest(ctx);
  const assemblyRecord = await ctx.evidenceStore.writeAssembly(assembly);
  const build = fixtureBuildProof(ctx, assemblyRecord.sha256, assembly.sourceDigest);
  const buildRecord = await ctx.evidenceStore.writeBuild(build);
  writeQualificationReports(ctx, build.distDigest);
  if (options.report !== false) writeRenderedReport(ctx, build.distDigest, options.pages);
  const publication = fixturePublicationEvidence(ctx, build, buildRecord.sha256, options.commitSha);
  const publicationRecord = await ctx.evidenceStore.writePublication(publication);
  const deployment: DeploymentEvidence = {
    ...fixtureDeploymentEvidence(ctx, publication, publicationRecord.sha256),
    deploymentUrl: `https://${SITE}`,
    target: "production",
    reportedTarget: "production",
    probe: {
      schema: "website-bot.deployment-probe/v1",
      status: "PASS",
      reportSha256: "5".repeat(64),
      filesChecked: 1,
      headersChecked: 1,
    },
    ...options.deployment,
  };
  await ctx.evidenceStore.writeDeployment(deployment);
  ctx.qualityEvidence = { seoBaseline: "skipped", visualQa: "passed" };
  ctx.visualQaPassed = true;
  await new ReleaseReceiptStage(() => new Date("2026-07-20T00:00:03.000Z")).run(ctx);
  await new ReleaseReceiptFinalizerStage().run(ctx);
  return { build, publication, deployment };
}
