// L9_META: layer=stage, role=compiler_realization, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c (docs/campaigns/campaign-11-sce-gdr-02/integration/seam-design.md).
// Realizes the client site by an actual run of the pinned L9 semantic compiler, in place of
// the retired SiteAssemblerStage in every execution mode (M5-RET-ASM). It produces the same
// downstream contract the assembler did (ctx.outputDir, ctx.deployTarget, the `assembly`
// evidence) plus the `realization` evidence record. Downstream stages read nothing else.
//
// Fail closed (COMPILER_NATIVE_INVARIANTS I05): a stale pin, an unverifiable compiler, a compiler
// refusal or a realized tree that differs from the compiler's recorded output is a typed stage
// failure. Nothing here can reach the legacy assembler.

import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { parse, stringify } from "yaml";
import { hostingHeaderFindings } from "../build-sandbox/postvalidate.js";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { resolveDeployTarget } from "../pipeline/deployTarget.js";
import type { EvidenceKind } from "../pipeline/evidence/EvidenceReference.js";
import { writeHostingReport } from "../pipeline/evidence/Qualification.js";
import {
  REALIZATION_EVIDENCE_SCHEMA,
  type RealizationEvidence,
  type RealizationInputDigest,
} from "../pipeline/evidence/RealizationEvidence.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { assertNoPretendInquiry } from "../realization/leadCapture.js";
import { REDIRECT_PROPOSAL_FILE, redirectObligation } from "../realization/redirects.js";
import {
  buildRunRequest,
  pinnedRedirects,
  type RunRequestTemplate,
} from "../realization/runCompileRequest.js";
import {
  COMPILER_ROOT_ENV,
  type CompileResultDocument,
  type CompilerPin,
  ExecFileProcessRunner,
  type ProcessRunner,
  readCompilerPin,
  runCompile,
  verifyCompilerInstallation,
  verifyRealizedTree,
} from "../realization/semanticCompiler.js";
import { shellPolicyDocument } from "../realization/shellPolicyInput.js";
import { compilerSiteConfig } from "../realization/siteConfig.js";
import { digestDirectory, sha256Bytes, sha256Text } from "../services/hashing.js";
import {
  buildAssemblyManifest,
  safePathSegment,
  validateRouteContracts,
  writeAssemblyManifest,
} from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:compiler-realization");
const SHA256 = /^sha256:[a-f0-9]{64}$/;

/**
 * Confine a compile-request path to the workspace before any read. Absolute paths and `..`
 * segments are refused; the resolved file must stay inside workspaceRoot.
 */
export function confinedCompileRequestPath(
  requestPath: string,
  workspaceRoot: string = process.cwd(),
): string {
  const trimmed = requestPath.trim();
  if (!trimmed) throw new BuildError("VALIDATION_FAILED", "compile request path is empty");
  if (isAbsolute(trimmed))
    throw new BuildError(
      "VALIDATION_FAILED",
      `compile request path must be repository-relative: ${trimmed}`,
    );
  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  if (segments.includes(".."))
    throw new BuildError(
      "VALIDATION_FAILED",
      `compile request path escapes the repository: ${trimmed}`,
    );
  const root = resolve(workspaceRoot);
  const resolved = resolve(root, trimmed);
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  if (resolved !== root && !resolved.startsWith(prefix))
    throw new BuildError(
      "VALIDATION_FAILED",
      `compile request path escapes the repository: ${trimmed}`,
    );
  return trimmed;
}

interface Pin {
  path: string;
  digest: string;
  ref?: string;
  revision?: string;
}

/** The l9.semantic-compile-request/v1 fields this stage reads; everything else is passed through. */
export interface CompileRequest {
  schema: string;
  semantic_spec: Pin & { ref: string; revision: string };
  semantic_inputs?: (Pin & { ref: string })[];
  compilation_profile: { ref: string; revision: string; digest: string; path?: string };
  outputs: { id: string; path: string; template?: Pin; asset?: Pin }[];
  output_root: string;
  [key: string]: unknown;
}

export interface CompilerRealizationOptions {
  /** The compile request, relative to `workspaceRoot`. It pins the five versioned inputs. */
  requestPath: string;
  /** Where request paths resolve and the compiler runs. Default: the process cwd. */
  workspaceRoot?: string;
  /** Compiler git checkout at the pin. Default: $L9_SEMANTIC_COMPILER_ROOT. */
  compilerRoot?: string;
  runner?: ProcessRunner;
  now?: () => Date;
  /** Test seam only: the pin to verify against. Default: config/semantic-compiler.json. */
  pin?: CompilerPin;
  /**
   * The DomainSpec this run loaded (the plan's spec path). The run's compile request envelopes
   * it as its semantic spec (D-23 Q3); without it the stage cannot build that request.
   */
  specPath?: string;
}

const sha256Of = (bytes: Buffer | string) =>
  `sha256:${sha256Bytes(typeof bytes === "string" ? Buffer.from(bytes) : bytes)}`;

export class CompilerRealizationStage implements Stage {
  name = "compiler-realization";
  version = "2.13.0";
  evidence = {
    // Same image-evidence dependency as the assembler it replaces.
    inputs: (ctx: BuildContext): EvidenceKind[] =>
      ctx.dryRun ||
      ((ctx.imageAssetPlan?.assets.length ?? 0) === 0 &&
        (ctx.domainSpec.assets?.imageSlots ?? []).length === 0)
        ? []
        : ["image_assets"],
    outputs: (_ctx: BuildContext): EvidenceKind[] => ["realization", "assembly"],
    resumable: true,
    externalMutation: false,
  };

  private readonly workspaceRoot: string;
  private readonly runner: ProcessRunner;
  private readonly now: () => Date;

  constructor(private readonly options: CompilerRealizationOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
    this.runner = options.runner ?? new ExecFileProcessRunner();
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Reuse a checkpoint only when the stored realization was made from this exact request and
   * every pin still matches its file (I04: changed material input invalidates the evidence).
   */
  async canResume(ctx: BuildContext): Promise<boolean> {
    const stored = await ctx.evidenceStore.readRealization();
    if (!stored) return false;
    const requestText = readFileSync(this.confinedRequestFile(), "utf-8");
    try {
      const template = parse(requestText) as CompileRequest;
      this.verifyPins(template);
      if (stored.value.request_template_digest !== sha256Of(requestText)) return false;
      const run = this.runRequest(template, ctx);
      return stored.value.request_digest === sha256Of(run.text);
    } catch {
      return false;
    }
  }

  async run(ctx: BuildContext): Promise<void> {
    this.validateInputs(ctx);
    // R-06 (retain): the deploy target is resolved here, exactly as the retired assembler did.
    ctx.deployTarget = resolveDeployTarget(ctx);
    const requestPath = this.confinedRequestFile();
    const requestText = readFileSync(requestPath, "utf-8");
    const request = parse(requestText) as CompileRequest;
    this.assertRequestForClient(request, ctx.clientId);
    // The committed request is the realization template; its own pins must hold before it is used.
    this.verifyPins(request);

    if (ctx.dryRun) {
      logger.info(
        { requestPath, outputs: request.outputs.length },
        "[dry-run] Would realize the site with the pinned semantic compiler",
      );
      return;
    }

    this.requireOldAddresses(ctx, request);

    const pin = this.options.pin ?? readCompilerPin(this.workspaceRoot);
    const installation = await verifyCompilerInstallation(
      pin,
      this.options.compilerRoot ?? process.env[COMPILER_ROOT_ENV],
      this.runner,
    );

    // D-23 Q3: the compile runs on this run's own content, images and DomainSpec.
    const run = this.runRequest(request, ctx);
    const inputs = this.verifyPins(run.request as unknown as CompileRequest);

    safePathSegment(ctx.clientId, "clientId");
    const outputDir = resolve(ctx.outputDir.trim() || join("build", "sites", ctx.clientId));
    const temporaryParent = resolve(dirname(outputDir), ".tmp");
    mkdirSync(temporaryParent, { recursive: true });
    const work = mkdtempSync(join(temporaryParent, `${safePathSegment(ctx.buildId, "buildId")}-`));
    const backupRoot = `${outputDir}.backup-${safePathSegment(ctx.buildId, "buildId")}`;
    try {
      // A clean output root per run: the compiler records incremental state against an
      // existing root (qualification 6a), and the committed request's root is never written.
      const realized = join(work, "out");
      const runRequest = join(work, "request.yaml");
      writeFileSync(runRequest, stringify({ ...run.request, output_root: realized }), "utf-8");
      const outcome = await runCompile(
        installation,
        pin,
        runRequest,
        this.workspaceRoot,
        this.runner,
      );
      if (outcome.status === "refused") {
        const failure = outcome.failure;
        const pass = failure.failing_pass_ref ? ` at ${failure.failing_pass_ref}` : "";
        const subject = JSON.stringify(failure.exact_subject_coordinates ?? {}).slice(0, 400);
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `compiler refused: ${failure.typed_failure}${pass} (${subject})`,
        );
      }
      verifyRealizedTree(realized, outcome.result);
      // Campaign 15 L1: the realized hosting configuration ships every security header and the
      // asset cache rule shell-policy.ts owns, or the realization is refused before it is used.
      // The policy compared is this run's own, not merely some policy.
      const hosting = hostingHeaderFindings(realized, shellPolicyDocument(ctx).header);
      // Campaign 15 L6: the verdict is evidence for the release qualification, which reads it from
      // the evidence store rather than reaching into the site tree itself.
      writeHostingReport(ctx.evidenceStore.rootDir, realized, hosting);
      if (hosting.length > 0)
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `realized hosting configuration refused: ${hosting
            .map((finding) => `${finding.file} ${finding.rule} (${finding.detail})`)
            .join("; ")}`,
        );

      const manifest = buildAssemblyManifest(
        realized,
        ctx.buildId,
        ctx.clientId,
        `l9-semantic-compiler@${installation.version}+${installation.sha.slice(0, 12)}`,
        ctx.domainSpec.routes,
        request.compilation_profile.revision,
        request.compilation_profile.digest.replace(/^sha256:/, ""),
      );
      writeAssemblyManifest(realized, manifest);
      const record = this.realizationRecord(
        ctx,
        request,
        { template: requestText, run: run.text },
        inputs,
        installation,
        outcome,
        realized,
      );

      mkdirSync(dirname(outputDir), { recursive: true });
      rmSync(backupRoot, { recursive: true, force: true });
      let swapped = false;
      try {
        try {
          renameSync(outputDir, backupRoot);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        renameSync(realized, outputDir);
        swapped = true;
      } finally {
        if (!swapped) {
          try {
            renameSync(backupRoot, outputDir);
          } catch {
            // nothing was moved aside
          }
        }
      }
      rmSync(backupRoot, { recursive: true, force: true });

      manifest.generatedAt = this.now().toISOString();
      manifest.outputDir = outputDir;
      await ctx.evidenceStore.writeRealization(record);
      await ctx.evidenceStore.writeAssembly(manifest);
      ctx.outputDir = outputDir;
      ctx.assemblyManifest = manifest;
      ctx.realizationEvidence = record;
      // Gap G-02: the same contract the assembler gives downstream stages.
      ctx.siteConfig = compilerSiteConfig(ctx, run.images);
      ctx.deployTarget = resolveDeployTarget(ctx);
      logger.info(
        {
          outputDir,
          compiler: installation.sha,
          outputDigest: record.output_digest,
          sourceDigest: manifest.sourceDigest,
        },
        "Site realized by the semantic compiler",
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /**
   * A redesign replaces a live site: every address the crawled old site served is kept, redirected or
   * retired by the operator's map, or the build stops here, before it compiles, publishes or deploys
   * anything. The proposal is written either way, and says when the crawl was incomplete.
   */
  private requireOldAddresses(ctx: BuildContext, request: CompileRequest): void {
    const map = pinnedRedirects(request as unknown as RunRequestTemplate, this.workspaceRoot);
    const obligation = redirectObligation(ctx, map);
    if (!obligation) return;
    const { proposal, refusal } = obligation;
    const root = ctx.evidenceStore.rootDir;
    if (!root.includes("://")) {
      mkdirSync(root, { recursive: true });
      writeFileSync(
        join(root, REDIRECT_PROPOSAL_FILE),
        `${JSON.stringify(proposal, null, 2)}\n`,
        "utf-8",
      );
    }
    if (proposal.crawl.status === "incomplete")
      logger.warn(
        { reasons: proposal.crawl.reasons, pages: proposal.crawl.pages },
        "The old site's crawl is incomplete: addresses it did not reach are not covered",
      );
    if (refusal)
      throw new BuildError(
        "VALIDATION_FAILED",
        `redesign redirects: ${refusal} (proposal: ${REDIRECT_PROPOSAL_FILE}; decide them in the redirect map the compile request pins)`,
        false,
        { unresolved: proposal.unresolved, crawl: proposal.crawl },
      );
  }

  /** Resolve the compile request only after confinement to this workspace. */
  private confinedRequestFile(): string {
    return resolve(
      this.workspaceRoot,
      confinedCompileRequestPath(this.options.requestPath, this.workspaceRoot),
    );
  }

  /** The request names this client's DomainSpec, so another client's pins cannot be realized. */
  /**
   * R-01 (retain): the pre-realization input gate of the retired assembler. A failure is a typed
   * stage failure before any compile; design tokens are not a compiler input, so they are not
   * required here (presentation semantics arrive through the pinned presentation spec).
   */
  private validateInputs(ctx: BuildContext): void {
    if (!ctx.domainSpec.business_name?.trim())
      throw new BuildError("MISSING_INPUT", "domainSpec.business_name is required");
    if (!ctx.domainSpec.client_id?.trim())
      throw new BuildError("MISSING_INPUT", "domainSpec.client_id is required");
    if (ctx.domainSpec.client_id !== ctx.clientId)
      throw new BuildError(
        "VALIDATION_FAILED",
        `BuildContext clientId (${ctx.clientId}) does not match DomainSpec (${ctx.domainSpec.client_id})`,
      );
    if (!ctx.domainSpec.geography?.primary_state || !Array.isArray(ctx.domainSpec.geography.states))
      throw new BuildError("MISSING_INPUT", "domainSpec.geography is required");
    validateRouteContracts(ctx.domainSpec.routes);
    assertNoPretendInquiry(ctx);
  }

  private assertRequestForClient(request: CompileRequest, clientId: string): void {
    if (request?.schema !== "l9.semantic-compile-request/v1")
      throw new BuildError(
        "COMPILER_REALIZATION_FAILED",
        `compile request schema is ${String(request?.schema)}, not l9.semantic-compile-request/v1`,
      );
    const ref = request.semantic_spec?.ref ?? "";
    if (!ref.endsWith(`/${clientId}`))
      throw new BuildError(
        "VALIDATION_FAILED",
        `compile request realizes ${ref || "no DomainSpec"}, not client ${clientId}`,
      );
  }

  /** The run's request (D-23 Q3) and its canonical text: output_root as committed, so it is stable. */
  private runRequest(template: CompileRequest, ctx: BuildContext) {
    const run = buildRunRequest(template as unknown as RunRequestTemplate, ctx, {
      workspaceRoot: this.workspaceRoot,
      specPath: this.options.specPath ?? ctx.domainSpecPath,
    });
    return { ...run, text: stringify(run.request) };
  }

  /** Every pinned input is the current file's sha256 (I04): a stale pin is refused, not rerun. */
  private verifyPins(request: CompileRequest): RealizationInputDigest[] {
    const out: RealizationInputDigest[] = [];
    const check = (role: RealizationInputDigest["role"], ref: string, pin: Pin) => {
      if (!pin?.path || !SHA256.test(String(pin.digest)))
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `${ref}: pin needs a path and a sha256`,
        );
      const actual = sha256Of(readFileSync(resolve(this.workspaceRoot, pin.path)));
      if (actual !== pin.digest)
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `${ref}: ${pin.path} is ${actual}, but the request pins ${pin.digest}`,
        );
      out.push({ role, ref, path: pin.path, digest: pin.digest });
    };
    check("semantic_spec", request.semantic_spec.ref, request.semantic_spec);
    for (const input of request.semantic_inputs ?? []) check("semantic_input", input.ref, input);
    const profile = request.compilation_profile;
    if (!profile?.ref || !SHA256.test(String(profile.digest)))
      throw new BuildError("COMPILER_REALIZATION_FAILED", "compile request has no pinned profile");
    if (profile.path)
      check("compilation_profile", profile.ref, { path: profile.path, digest: profile.digest });
    for (const output of request.outputs ?? []) {
      if (output.template) check("template", `${output.id}/template`, output.template);
      else if (output.asset) check("asset", `${output.id}/asset`, output.asset);
      else
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `output ${output.id} names neither a pinned template nor a pinned asset`,
        );
    }
    return out;
  }

  private realizationRecord(
    ctx: BuildContext,
    request: CompileRequest,
    requestText: { template: string; run: string },
    inputs: RealizationInputDigest[],
    installation: Awaited<ReturnType<typeof verifyCompilerInstallation>>,
    outcome: { stdout: string; result: CompileResultDocument },
    realized: string,
  ): RealizationEvidence {
    const { result } = outcome;
    const tree = digestDirectory(realized, {
      exclude: (path) => path.split("/")[0] === ".l9",
    });
    // At the qualified pin this reads producer_self_check (finding F-6A-01); copied, never upgraded.
    const independence = String(
      result.receipt?.verification_basis?.semantic_equivalence?.independence ?? "not_recorded",
    );
    return {
      schema: REALIZATION_EVIDENCE_SCHEMA,
      build_id: ctx.buildId,
      client_id: ctx.clientId,
      compiler: {
        repository: installation.repository,
        sha: installation.sha,
        version: installation.version,
        executable_digest: installation.executableDigest,
      },
      request_digest: sha256Of(requestText.run),
      request_template_digest: sha256Of(requestText.template),
      inputs,
      profile: {
        ref: request.compilation_profile.ref,
        revision: request.compilation_profile.revision,
        digest: request.compilation_profile.digest,
      },
      status: "succeeded",
      output_digest: result.provenance.output_digest,
      output_tree_digest: `sha256:${tree.digest}`,
      output_files: tree.files.map((file) => ({
        path: file.path,
        digest: `sha256:${file.sha256}`,
      })),
      receipt_digest: result.receipt.receipt_digest,
      receipt_identity: result.receipt.receipt_identity,
      semantic_equivalence_independence: independence,
      compile_result_sha256: `sha256:${sha256Text(outcome.stdout)}`,
      post_realization_transformations: [],
      recorded_at: this.now().toISOString(),
    };
  }
}
