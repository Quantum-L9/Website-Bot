// L9_META: layer=script, role=site_qualification, status=active, version=1.0.0
//
// Qualifies one site built from the canonical product compiler's output, and binds the result to the
// exact product it is (WB-SCE-CANONICAL-REALIZATION-01, WB-06). Every check is the one the pipeline
// already runs on a build; this script only runs them on a given site and records what they judged.
//
//   npx tsx scripts/quality/qualify-site.ts --package <package-build output>/package \
//     --site <the same tree after astro build> --out <dir>
//
// Refused before any check: a package whose files differ from its artifact manifest, a site whose
// source differs from the package, a DomainSpec or shell policy that is not the pinned one.
// A check that did not pass but does not stop a release stays listed in
// not_passed. Exit 0 accepted, 1 a check stops the release, 2 not judged.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";
import { hostingHeaderFindings, postvalidateDist } from "../../src/build-sandbox/postvalidate.js";
import { siteSpecFromDomainSpec } from "../../src/discoverability/site-spec.js";
import { directorySource } from "../../src/discoverability/source.js";
import { validateDiscoverability } from "../../src/discoverability/validate.js";
import type { DomainSpec } from "../../src/pipeline/BuildContext.js";
import { digestDirectory, sha256File, sha256Text } from "../../src/services/hashing.js";
import {
  accessibilityReport,
  loadAccessibilityConfig,
} from "../../src/validation/accessibility-report.js";
import { auditAxeSite } from "../../src/validation/axe.js";
import { measurePerformance } from "../../src/validation/performance-measure.js";
import { measureLayout } from "../../src/validation/rendered-layout/probe.js";
import { runSiteQuality } from "../../src/validation/site-quality/run.js";
import { contactFactsFromSpec } from "./site-quality-checks.js";

const { values } = parseArgs({
  options: {
    package: { type: "string" },
    site: { type: "string" },
    out: { type: "string" },
  },
});
class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message);
};

interface Pinned {
  ref: string;
  path: string;
  digest: string;
}

async function qualify(packageDir: string, site: string, out: string): Promise<boolean> {
  const manifestText = readFileSync(join(packageDir, "evidence/artifact-manifest.yaml"), "utf-8");
  const manifest = parse(manifestText);
  const { emission } = manifest;
  const artifacts = emission.artifacts as { path: string; digest: string }[];
  for (const { path, digest } of artifacts)
    for (const root of [packageDir, site])
      if (`sha256:${sha256File(join(root, path))}` !== digest)
        refuse(`${join(root, path)} is not the file the artifact manifest records`);

  const pinned = (kind: string): string => {
    const input = (emission.semantic_inputs as Pinned[]).find((i) => i.ref.startsWith(`${kind}/`));
    if (!input) return refuse(`the site names no ${kind}`);
    if (`sha256:${sha256File(input.path)}` !== input.digest)
      return refuse(`${input.path} is not the ${kind} the site was made from`);
    return input.path;
  };
  const specPath = pinned("website-bot.domain-spec");
  const domain = (parse(readFileSync(specPath, "utf-8")) as { body: DomainSpec }).body;
  const policy = JSON.parse(readFileSync(pinned("website-bot.shell-policy"), "utf-8"));
  const discoverabilitySpec = siteSpecFromDomainSpec(domain);
  const dist = join(site, "dist");
  const distDigest = digestDirectory(dist).digest;

  const discoverability = await validateDiscoverability(directorySource(dist), discoverabilitySpec);
  const shell = postvalidateDist({
    distDir: dist,
    siteOrigin: discoverabilitySpec.origin,
    declaredOrigins: policy.declared_origins,
    routes: domain.routes.map((route) => route.slug),
  });
  const hosting = hostingHeaderFindings(site, policy.header);
  mkdirSync(out, { recursive: true });
  const quality = await runSiteQuality({
    dist,
    businessName: domain.business_name,
    reportPath: join(out, "site-quality.json"),
    options: { contactFacts: contactFactsFromSpec(domain) },
  });
  const layout = await measureLayout({ dist, businessName: domain.business_name });
  const accessibility = accessibilityReport(
    loadAccessibilityConfig(),
    await auditAxeSite({ distDir: dist }),
  );
  // Last and alone: it is a timing measurement.
  const performance = await measurePerformance({ distDir: dist });
  if (digestDirectory(dist).digest !== distDigest) refuse("the built site changed while judged");

  // Whether a verdict stops a release is the pipeline's own rule: accessibility and performance state
  // it in their reports (enforcement), every other gate refuses anything but PASS.
  const checks: Record<string, { status: string; report: unknown }> = {
    discoverability: { status: discoverability.status, report: discoverability },
    shell_security: { status: shell.verdict, report: shell },
    hosting_headers: { status: hosting.length ? "FAIL" : "PASS", report: hosting },
    site_quality: { status: quality.status, report: quality },
    rendered_layout: { status: layout.status, report: layout },
    accessibility: { status: accessibility.status, report: accessibility },
    performance: { status: performance.status, report: performance },
  };
  const results = Object.entries(checks).map(([check, { status, report }]) => {
    const text = `${JSON.stringify(report, null, 2)}\n`;
    writeFileSync(join(out, `${check}.json`), text);
    const stated = (report as { refuses_release?: boolean }).refuses_release;
    return {
      check,
      status,
      refuses_release: stated ?? status !== "PASS",
      report_sha256: sha256Text(text),
    };
  });
  const open = results.filter(({ status }) => status !== "PASS");
  const refused = results.some((result) => result.refuses_release);
  const record = {
    schema: "website-bot.site-qualification/v1",
    status: refused ? "refused_by_release_policy" : "accepted_by_release_policy",
    not_passed: open.map(({ check, status }) => `${check}: ${status}`),
    subject: {
      product_ref: manifest.product_ref,
      site_contract: emission.site_realization_contract,
      manifest_digest: manifest.manifest_digest,
      implementation_ir_digest: manifest.implementation_ir_digest,
      emission_record_digest: emission.record_digest,
      artifact_manifest_sha256: `sha256:${sha256Text(manifestText)}`,
      authority_revision: manifest.authority_revision,
      binding: manifest.target_binding,
      binding_admission: manifest.binding_admission,
      compiler_version: emission.compiler_version,
      site_files: artifacts.length,
      dist_digest: `sha256:${distDigest}`,
    },
    checks: results,
    not_run: ["visual_judgment", "live_deployment_probe", "independent_conformance"],
  };
  writeFileSync(join(out, "qualification.json"), `${JSON.stringify(record, null, 2)}\n`);
  console.log(
    JSON.stringify({ status: record.status, checks: results.map((r) => `${r.check} ${r.status}`) }),
  );
  return !refused;
}

if (!values.package || !values.site || !values.out)
  throw new Error("usage: --package <dir> --site <dir> --out <dir>");
try {
  const accepted = await qualify(
    resolve(values.package),
    resolve(values.site),
    resolve(values.out),
  );
  process.exitCode = accepted ? 0 : 1;
} catch (error) {
  if (!(error instanceof Refused)) throw error;
  console.error(`refused: ${error.message}`);
  process.exitCode = 2;
}
