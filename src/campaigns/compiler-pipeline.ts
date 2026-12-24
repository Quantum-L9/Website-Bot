// L9_META: layer=campaign, role=compiler_campaign_pipeline, status=active, version=1.0.0
/**
 * The real CandidatePipeline for compiler-path campaigns (Campaign 12):
 *
 *   compile   verifyCompilerInstallation + runCompile (src/realization/semanticCompiler.ts),
 *             then verifyRealizedTree: every realized byte is the compiler's, recorded beside
 *             the tree as <output_root>.compile-result.yaml
 *   build     npm install --ignore-scripts + astro build in a work copy of the realized tree;
 *             the realized tree itself is never written to
 *   evaluate  the rendered-layout and page-acceptance probes, site-quality and the c11 evidence
 *             harness (axe, discoverability, rendered-site, lab vitals, screenshots), all on
 *             loopback, held to the inputs the candidate's own compile request pins
 *
 * No step makes a paid call: compilation is deterministic over pinned inputs, the build
 * installs the realized tree's own locked dependencies, and the evaluators only read.
 */

import { execFile } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";
import { runEvidence } from "../../scripts/c11/evidence.js";
import {
  COMPILER_ROOT_ENV,
  ExecFileProcessRunner,
  readCompilerPin,
  runCompile,
  verifyCompilerInstallation,
  verifyRealizedTree,
} from "../realization/semanticCompiler.js";
import { probeMotion } from "../validation/motion-probe.js";
import { measurePageAcceptance } from "../validation/page-acceptance.js";
import { measureLayout } from "../validation/rendered-layout/probe.js";
import { runSiteQuality } from "../validation/site-quality/run.js";
import type { CandidatePipeline, CompileStep, SiteCampaignConfig } from "./compiler-deps.js";
import { siteExpectations } from "./site-expectations.js";
import type { AxeRouteLike, EvidenceLike, RenderedSiteLike } from "./site-quality-dimensions.js";

const run = promisify(execFile);
/** One evidence file the harness wrote; undefined when it wrote none. */
function readEvidence<T>(evidenceDir: string, file: string): T | undefined {
  const path = join(evidenceDir, file);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined;
}

const BUILD_EXCLUDES = new Set(["node_modules", "dist", ".astro"]);

export function compilerPipeline(options: {
  root: string;
  config: SiteCampaignConfig;
  compilerRoot?: string;
}): CandidatePipeline {
  const { root, config } = options;
  const pin = readCompilerPin(root);
  const runner = new ExecFileProcessRunner();
  const compilerRoot = options.compilerRoot ?? process.env[COMPILER_ROOT_ENV];
  return {
    identity: `${pin.repository}@${pin.sha} ${pin.package_digest}`,
    async compile(requestPath): Promise<CompileStep> {
      const request = parse(readFileSync(join(root, requestPath), "utf8")) as {
        output_root: string;
      };
      const outputRoot = join(root, request.output_root);
      // A partial tree from an interrupted compile would read as unrecorded files.
      rmSync(outputRoot, { recursive: true, force: true });
      const installation = await verifyCompilerInstallation(pin, compilerRoot, runner);
      const outcome = await runCompile(installation, pin, requestPath, root, runner);
      writeFileSync(`${outputRoot}.compile-result.yaml`, outcome.stdout.replace(/\n\n$/, "\n"));
      if (outcome.status !== "succeeded")
        return {
          status: "refused",
          detail: `${outcome.failure.status}: ${JSON.stringify(outcome.failure).slice(0, 400)}`,
        };
      verifyRealizedTree(outputRoot, outcome.result);
      return {
        status: "succeeded",
        output_digest: outcome.result.provenance.output_digest,
        receipt_digest: outcome.result.receipt.receipt_digest,
        files: outcome.result.provenance.target_observation.observations.length,
      };
    },
    async build(realizedDir, workDir) {
      rmSync(workDir, { recursive: true, force: true });
      const source = resolve(realizedDir);
      cpSync(source, workDir, {
        recursive: true,
        filter: (from) => from === source || !BUILD_EXCLUDES.has(basename(from)),
      });
      const step = async (command: string, args: string[]): Promise<string | null> => {
        try {
          await run(command, args, { cwd: workDir, maxBuffer: 64 * 1024 * 1024 });
          return null;
        } catch (error) {
          const detail = error as { stderr?: string; message: string };
          return `${command} ${args.join(" ")} failed: ${(detail.stderr ?? detail.message).slice(-600)}`;
        }
      };
      const installError = await step("npm", [
        "install",
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        "--prefer-offline",
      ]);
      if (installError) return { error: installError };
      const buildError = await step("npx", ["--no-install", "astro", "build"]);
      if (buildError) return { error: buildError };
      const dist = join(workDir, "dist");
      if (!existsSync(join(dist, "index.html")))
        return { error: "astro build wrote no index.html" };
      return { dist };
    },
    async evaluate(dist, evidenceDir, requestPath) {
      rmSync(evidenceDir, { recursive: true, force: true });
      const expected = siteExpectations(root, requestPath);
      const layout = await measureLayout({ dist, businessName: config.business_name });
      writeFileSync(
        join(dist, "..", "rendered-layout.json"),
        `${JSON.stringify(layout, null, 2)}\n`,
      );
      const siteQuality = await runSiteQuality({
        dist,
        businessName: config.business_name,
        reportPath: join(dist, "..", "site-quality.json"),
      });
      const summary = await runEvidence({
        site: config.site,
        outDir: evidenceDir,
        dist,
        semanticSpec: join(root, config.semantic_spec),
        expectations: expected.render,
      });
      const axe = readEvidence<{ results?: AxeRouteLike[] }>(evidenceDir, "axe.json");
      const rendered = readEvidence<{ report?: RenderedSiteLike }>(
        evidenceDir,
        "rendered-site-validation.json",
      );
      const discoverability = readEvidence<{
        report?: { checks?: EvidenceLike["discoverability"] };
      }>(evidenceDir, "discoverability-report.json");
      const acceptance = await measurePageAcceptance({
        dist,
        expectation: expected.acceptance,
      });
      writeFileSync(
        join(dist, "..", "page-acceptance.json"),
        `${JSON.stringify(acceptance, null, 2)}\n`,
      );
      // Campaign 14: motion is measured with no reduced-motion preference; every other evaluator
      // above renders with one.
      const motion = await probeMotion({ dist });
      writeFileSync(join(dist, "..", "motion.json"), `${JSON.stringify(motion, null, 2)}\n`);
      return {
        layout,
        siteQuality,
        evidence: {
          gates: summary.gates,
          axe: axe?.results ?? [],
          axe_detail: summary.axe_detail,
          rendered_site: rendered?.report ?? null,
          discoverability: discoverability?.report?.checks,
        },
        motion,
        acceptance,
      };
    },
  };
}
