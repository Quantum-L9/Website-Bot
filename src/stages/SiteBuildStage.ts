// L9_META: layer=stage, role=local_site_build_gate, stage_index=8, status=active, version=2.1.0
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CopyOutRefused, copyOut } from "../build-sandbox/copy-out.js";
import {
  type PresentationBoundaryReport,
  postvalidateDist,
  presentationBoundary,
} from "../build-sandbox/postvalidate.js";
import {
  declaredPresentationMode,
  PresentationModeError,
  presentationEvidence,
} from "../build-sandbox/presentation.js";
import { prevalidateGenerated } from "../build-sandbox/prevalidate.js";
import {
  DockerSandbox,
  SANDBOX_LOCKFILE,
  type SandboxStepResult,
  sha256File,
  stageProject,
} from "../build-sandbox/runner.js";
import { createModuleLogger } from "../core/logger.js";
import type { BuildContext } from "../pipeline/BuildContext.js";
import { BuildError } from "../pipeline/BuildError.js";
import { childProcessEnv } from "../pipeline/child-env.js";
import type { BuildProof } from "../pipeline/evidence/BuildProof.js";
import { sha256Text } from "../pipeline/evidence/EvidenceCanonicalizer.js";
import type { Stage } from "../pipeline/PipelineRunner.js";
import { digestDirectory, isSourceDigestExcluded } from "../services/hashing.js";
import {
  distPathForRoute,
  normalizeSiteUrl,
  refreshAssemblyManifest,
  safeChild,
} from "../validation/validate-generated-site.js";

const logger = createModuleLogger("stage:site-build");

/**
 * Where untrusted-capable build steps run (ADR-0023 §3).
 * - `sandbox` (default): the trusted Docker image under the spike's flags.
 * - `host`: the factory's own npm, for a developer machine without Docker.
 *   It is never chosen automatically, it is refused in every publishing mode,
 *   and the build evidence records it.
 */
export type BuildIsolation = "sandbox" | "host";
export const BUILD_ISOLATION_ENV = "SITE_BUILD_ISOLATION";
const HOST_ISOLATION_MODES: ReadonlySet<string> = new Set(["plan", "local-proof"]);

export function buildIsolation(mode: string, env: NodeJS.ProcessEnv = process.env): BuildIsolation {
  const raw = env[BUILD_ISOLATION_ENV]?.trim();
  if (!raw || raw === "sandbox") return "sandbox";
  if (raw !== "host")
    throw new BuildError(
      "BUILD_FAILED",
      `${BUILD_ISOLATION_ENV} must be sandbox or host, received ${JSON.stringify(raw)}`,
    );
  if (!HOST_ISOLATION_MODES.has(mode))
    throw new BuildError(
      "BUILD_FAILED",
      `${BUILD_ISOLATION_ENV}=host is refused in ${mode}: a publishing build always runs in the sandbox`,
    );
  return "host";
}

/** Origins the trusted shell declares, read from the assembled vercel.json CSP header. */
export function declaredShellOrigins(projectDir: string): string[] {
  const path = join(projectDir, "vercel.json");
  if (!existsSync(path)) return [];
  const config = JSON.parse(readFileSync(path, "utf-8")) as {
    headers?: Array<{ headers?: Array<{ key?: string; value?: string }> }>;
  };
  const policy = (config.headers ?? [])
    .flatMap((rule) => rule.headers ?? [])
    .find((header) => header.key?.toLowerCase() === "content-security-policy")?.value;
  if (!policy) return [];
  return [
    ...new Set([...policy.matchAll(/https:\/\/[^\s;]+/g)].map((match) => new URL(match[0]).origin)),
  ];
}

/**
 * The image lockfile, rewritten to the generated package's identity, so the
 * published source installs exactly what the sandbox built with.
 */
export function sandboxLockfileFor(packageJson: {
  name?: string;
  version?: string;
  engines?: unknown;
}): string {
  const lock = JSON.parse(readFileSync(SANDBOX_LOCKFILE, "utf-8")) as {
    name?: string;
    version?: string;
    packages?: Record<string, Record<string, unknown>>;
  };
  lock.name = packageJson.name;
  lock.version = packageJson.version;
  const root = lock.packages?.[""];
  if (root) {
    root.name = packageJson.name;
    root.version = packageJson.version;
    if (packageJson.engines) root.engines = packageJson.engines;
  }
  return `${JSON.stringify(lock, null, 2)}\n`;
}

function stepFailure(step: SandboxStepResult): string | undefined {
  if (step.timedOut) return `sandbox ${step.mode} timed out`;
  if (step.outputTruncated) return `sandbox ${step.mode} output exceeded its cap`;
  if (step.oomKilled) return `sandbox ${step.mode} was killed for exceeding its memory limit`;
  if (step.exitCode !== 0) {
    // The last lines of the build's own output name the cause in the error itself.
    const tail = step.stderrTail.trim().split("\n").slice(-4).join(" | ").slice(-400);
    return `sandbox ${step.mode} failed (exit ${String(step.exitCode)})${tail ? `: ${tail}` : ""}`;
  }
  return undefined;
}
export interface CommandResult {
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface CommandRunner {
  run(
    command: string,
    args: string[],
    options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
  ): Promise<CommandResult>;
}

export class SpawnCommandRunner implements CommandRunner {
  // Injectable seam over `spawn` so timeout, kill escalation, and timer cleanup are deterministically testable.
  constructor(private readonly spawnImpl: typeof spawn = spawn) {}

  async run(
    command: string,
    args: string[],
    options: { cwd: string; timeoutMs: number; env: NodeJS.ProcessEnv },
  ): Promise<CommandResult> {
    return await new Promise((resolvePromise, reject) => {
      const started = Date.now();
      const child = this.spawnImpl(command, args, {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
        process.stdout.write(chunk);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
        process.stderr.write(chunk);
      });
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
      }, options.timeoutMs);
      timer.unref();
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(new BuildError("BUILD_FAILED", `${command} failed to start: ${error.message}`));
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        const durationMs = Date.now() - started;
        if (code === 0) resolvePromise({ stdout, stderr, durationMs });
        else
          reject(
            new BuildError(
              "BUILD_FAILED",
              `${command} ${args.join(" ")} failed (code=${String(code)}, signal=${String(signal)})`,
              false,
              { stderr: stderr.slice(-2_000) },
            ),
          );
      });
    });
  }
}

export class SiteBuildStage implements Stage {
  name = "site-build";
  version = "4.1.0";
  evidence = {
    inputs: (_ctx: BuildContext) => ["assembly" as const],
    // The build refreshes the assembly manifest (install adds the lockfile) and
    // writes it before the proof, so the stage declares both: a resume then
    // knows the assembly that later stages consumed came from this stage.
    outputs: (_ctx: BuildContext) => ["assembly" as const, "build" as const],
    resumable: true,
    externalMutation: false,
  };

  constructor(
    private readonly runner: CommandRunner = new SpawnCommandRunner(),
    private readonly timeoutMs = Number(process.env.SITE_BUILD_TIMEOUT_MS ?? 900_000),
    private readonly sandboxFactory: () => DockerSandbox = () => new DockerSandbox(),
  ) {}

  async run(ctx: BuildContext): Promise<void> {
    if (ctx.dryRun) {
      logger.info(
        { outputDir: ctx.outputDir },
        "[dry-run] Would install dependencies, run Astro check, and build",
      );
      return;
    }
    const storedAssembly = await ctx.evidenceStore.readAssembly();
    if (!storedAssembly)
      throw new BuildError(
        "EVIDENCE_ARTIFACT_MISSING",
        "SiteBuildStage requires persisted assembly evidence",
      );
    ctx.assemblyManifest = storedAssembly.value;
    const packagePath = join(ctx.outputDir, "package.json");
    if (!existsSync(packagePath))
      throw new BuildError("BUILD_FAILED", `Generated package.json not found in ${ctx.outputDir}`);
    let packageJson: { name?: string; version?: string; engines?: unknown; dependencies?: unknown };
    try {
      packageJson = JSON.parse(readFileSync(packagePath, "utf-8"));
    } catch (error) {
      throw new BuildError("BUILD_FAILED", `Generated package.json is invalid: ${String(error)}`);
    }
    const isolation = buildIsolation(ctx.mode);
    const generatedDir = join(ctx.outputDir, "src", "generated");
    const generatedBodyPresent = existsSync(generatedDir);
    let declaredMode: ReturnType<typeof declaredPresentationMode>;
    try {
      declaredMode = declaredPresentationMode(ctx.domainSpec);
    } catch (error) {
      throw new BuildError("BUILD_FAILED", String((error as Error).message));
    }
    if (isolation === "host" && generatedBodyPresent)
      throw new BuildError(
        "BUILD_FAILED",
        "a generated presentation body only ever builds in the sandbox; host isolation refuses it",
      );
    if (isolation === "sandbox") {
      await this.runSandboxed(ctx, packageJson, generatedBodyPresent, declaredMode);
      return;
    }

    const ignoreScripts = process.env.SITE_BUILD_IGNORE_SCRIPTS === "true";
    const common = ["--no-audit", "--no-fund"];
    if (ignoreScripts) common.push("--ignore-scripts");
    const lockExists = existsSync(join(ctx.outputDir, "package-lock.json"));
    const installCommand = ["npm", lockExists ? "ci" : "install", ...common];
    const checkCommand = ["npm", "run", "check"];
    const buildCommand = ["npm", "run", "build"];
    const startedAt = new Date().toISOString();
    // An explicit allow-list, never process.env: the client site's build tooling
    // receives none of the factory's hydrated secrets (WB-5b, RC7).
    const environment = childProcessEnv({ CI: "true", ASTRO_TELEMETRY_DISABLED: "1" });

    const installResult = await this.runner.run(installCommand[0], installCommand.slice(1), {
      cwd: ctx.outputDir,
      timeoutMs: this.timeoutMs,
      env: environment,
    });
    const generatorVersion = ctx.assemblyManifest?.generatorVersion ?? "Unknown";
    ctx.assemblyManifest = refreshAssemblyManifest(
      ctx.outputDir,
      ctx.buildId,
      ctx.clientId,
      generatorVersion,
      ctx.domainSpec.routes,
      ctx.assemblyManifest.templateVersion,
      ctx.assemblyManifest.templateDigest,
    );
    ctx.assemblyManifest.generatedAt = new Date().toISOString();
    ctx.assemblyManifest.outputDir = ctx.outputDir;
    const assemblyRecord = await ctx.evidenceStore.writeAssembly(ctx.assemblyManifest);
    const checkResult = await this.runner.run(checkCommand[0], checkCommand.slice(1), {
      cwd: ctx.outputDir,
      timeoutMs: this.timeoutMs,
      env: environment,
    });
    const buildResult = await this.runner.run(buildCommand[0], buildCommand.slice(1), {
      cwd: ctx.outputDir,
      timeoutMs: this.timeoutMs,
      env: environment,
    });

    const versionResult = await this.runner.run("npm", ["--version"], {
      cwd: ctx.outputDir,
      timeoutMs: 30_000,
      env: environment,
    });
    let hostPresentation: ReturnType<typeof presentationEvidence>;
    try {
      hostPresentation = presentationEvidence({
        declaredMode,
        generatedBodyPresent: false,
        generatedBodyValid: false,
        realization: compiledRealization(ctx),
      });
    } catch (error) {
      if (error instanceof PresentationModeError)
        throw new BuildError("BUILD_FAILED", error.message);
      throw error;
    }
    await this.finish(ctx, {
      assemblySha256: assemblyRecord.sha256,
      startedAt,
      packageManagerVersion: versionResult.stdout.trim() || "Unknown",
      installCommand,
      checkCommand,
      buildCommand,
      durations: {
        install: installResult.durationMs,
        check: checkResult.durationMs,
        build: buildResult.durationMs,
      },
      isolation: {
        isolation: "host",
        note: `${BUILD_ISOLATION_ENV}=host: built by the factory's own npm outside the sandbox (allowed only in plan and local-proof)`,
      },
      presentation: hostPresentation,
    });
  }

  /** Install (image identity), check and build inside the trusted sandbox. */
  private async runSandboxed(
    ctx: BuildContext,
    packageJson: { name?: string; version?: string; engines?: unknown; dependencies?: unknown },
    generatedBodyPresent: boolean,
    declaredMode: ReturnType<typeof declaredPresentationMode>,
  ): Promise<void> {
    const startedAt = new Date().toISOString();
    const sandbox = this.sandboxFactory();
    const identityStarted = Date.now();
    let identity: Awaited<ReturnType<DockerSandbox["identity"]>>;
    try {
      identity = await sandbox.identity();
    } catch (error) {
      throw new BuildError(
        "BUILD_FAILED",
        `build sandbox unavailable: ${(error as Error).message}`,
      );
    }
    const committedLock = sha256File(SANDBOX_LOCKFILE);
    if (identity.lockfileSha256 !== committedLock)
      throw new BuildError(
        "BUILD_FAILED",
        `build sandbox image ${sandbox.image} was built from lockfile ${identity.lockfileSha256}, not the committed ${committedLock}; rebuild it from build-sandbox/image`,
      );
    const imagePackage = JSON.parse(
      readFileSync(join(dirname(SANDBOX_LOCKFILE), "package.json"), "utf-8"),
    ) as { dependencies?: Record<string, string> };
    if (
      JSON.stringify(packageJson.dependencies ?? {}) !==
      JSON.stringify(imagePackage.dependencies ?? {})
    )
      throw new BuildError(
        "BUILD_FAILED",
        "the generated package.json dependencies differ from the build sandbox image's; the image can only build what it installed",
      );
    // The published source installs exactly what the sandbox built with.
    writeFileSync(
      join(ctx.outputDir, "package-lock.json"),
      sandboxLockfileFor(packageJson),
      "utf-8",
    );
    const installMs = Date.now() - identityStarted;

    const generatorVersion = ctx.assemblyManifest?.generatorVersion ?? "Unknown";
    ctx.assemblyManifest = refreshAssemblyManifest(
      ctx.outputDir,
      ctx.buildId,
      ctx.clientId,
      generatorVersion,
      ctx.domainSpec.routes,
      ctx.assemblyManifest?.templateVersion ?? "Unknown",
      ctx.assemblyManifest?.templateDigest ?? "",
    );
    ctx.assemblyManifest.generatedAt = new Date().toISOString();
    ctx.assemblyManifest.outputDir = ctx.outputDir;
    const assemblyRecord = await ctx.evidenceStore.writeAssembly(ctx.assemblyManifest);

    const prevalidation = prevalidateGenerated(join(ctx.outputDir, "src", "generated"));
    if (prevalidation.verdict === "BLOCK")
      throw new BuildError(
        "BUILD_FAILED",
        `generated presentation refused before the sandbox: ${prevalidation.findings
          .slice(0, 5)
          .map((finding) => `${finding.file} ${finding.rule} (${finding.detail})`)
          .join("; ")}`,
      );

    await sandbox.reap();
    const staged = stageProject(ctx.outputDir);
    let check: SandboxStepResult;
    let build: SandboxStepResult;
    try {
      check = await sandbox.run(staged.dir, "check");
      const checkFailure = stepFailure(check);
      if (checkFailure)
        throw new BuildError("BUILD_FAILED", checkFailure, false, {
          stderr: check.stderrTail.slice(-2_000),
        });
      build = await sandbox.run(staged.dir, "build");
      const buildFailure = stepFailure(build);
      if (buildFailure)
        throw new BuildError("BUILD_FAILED", buildFailure, false, {
          stderr: build.stderrTail.slice(-2_000),
        });
    } finally {
      staged.dispose();
    }

    const distDir = join(ctx.outputDir, "dist");
    try {
      copyOut(build.stdout, distDir);
    } catch (error) {
      if (error instanceof CopyOutRefused) throw new BuildError("BUILD_FAILED", error.message);
      throw error;
    }
    const siteUrl = ctx.domainSpec.seo_contract?.site_url;
    const postvalidation = postvalidateDist({
      distDir,
      siteOrigin: new URL(normalizeSiteUrl(siteUrl ?? "https://example.invalid")).origin,
      declaredOrigins: declaredShellOrigins(ctx.outputDir),
      routes: ctx.domainSpec.routes.map((route) => route.slug),
    });
    if (postvalidation.verdict === "BLOCK")
      throw new BuildError(
        "BUILD_FAILED",
        `sandbox output refused by the post-build validator: ${postvalidation.findings
          .slice(0, 5)
          .map((finding) => `${finding.file} ${finding.rule} (${finding.detail})`)
          .join("; ")}`,
      );

    // A generated body is valid only when the shell it lands in is unchanged,
    // its text is accepted content, and it actually rendered on every route
    // (ADR-0023 §1, §4, §5). Directory presence proves nothing.
    let boundary: PresentationBoundaryReport | undefined;
    if (generatedBodyPresent) {
      boundary = await this.presentationBoundaryOf(ctx, sandbox, distDir);
      if (boundary.verdict === "BLOCK")
        throw new BuildError(
          "BUILD_FAILED",
          `generated presentation refused by the trusted-shell boundary: ${boundary.findings
            .slice(0, 5)
            .map((finding) => `${finding.file} ${finding.rule} (${finding.detail})`)
            .join("; ")}`,
        );
    }

    let presentation: ReturnType<typeof presentationEvidence>;
    try {
      presentation = presentationEvidence({
        declaredMode,
        realization: compiledRealization(ctx),
        generatedBodyPresent,
        generatedBodyValid:
          boundary !== undefined &&
          boundary.verdict === "PASS" &&
          boundary.renderedRoutes.length > 0 &&
          boundary.unrenderedRoutes.length === 0,
      });
    } catch (error) {
      if (error instanceof PresentationModeError)
        throw new BuildError("BUILD_FAILED", error.message);
      throw error;
    }
    await this.finish(ctx, {
      assemblySha256: assemblyRecord.sha256,
      startedAt,
      packageManagerVersion: identity.npmVersion,
      installCommand: ["sandbox-image", `${sandbox.image}@${identity.imageId}`],
      checkCommand: ["docker", ...check.dockerArgs],
      buildCommand: ["docker", ...build.dockerArgs],
      durations: { install: installMs, check: check.durationMs, build: build.durationMs },
      isolation: {
        isolation: "sandbox",
        image: sandbox.image,
        imageId: identity.imageId,
        lockfileSha256: identity.lockfileSha256,
        limits: sandbox.limits,
        prevalidation,
        postvalidation,
      },
      presentation,
    });
  }

  /**
   * Builds the reference (the same project without its generated tree) in the
   * sandbox and compares the candidate dist with it.
   */
  private async presentationBoundaryOf(
    ctx: BuildContext,
    sandbox: DockerSandbox,
    candidateDir: string,
  ): Promise<PresentationBoundaryReport> {
    const staged = stageProject(ctx.outputDir);
    const referenceRoot = mkdtempSync(join(tmpdir(), "website-bot-reference-"));
    try {
      rmSync(join(staged.dir, "src", "generated"), { recursive: true, force: true });
      const reference = await sandbox.run(staged.dir, "build");
      const failure = stepFailure(reference);
      if (failure)
        throw new BuildError(
          "BUILD_FAILED",
          `reference build without the generated body: ${failure}`,
        );
      const referenceDir = join(referenceRoot, "dist");
      copyOut(reference.stdout, referenceDir);
      const labels = new Set<string>([
        ctx.domainSpec.business_name,
        ...ctx.domainSpec.routes.map((route) => route.title),
      ]);
      return presentationBoundary({
        candidateDir,
        referenceDir,
        routes: ctx.domainSpec.routes.map((route) => route.slug),
        accepted: [...ctx.generatedContent.values()],
        labels,
      });
    } finally {
      staged.dispose();
      rmSync(referenceRoot, { recursive: true, force: true });
    }
  }

  /** Route and sitemap assertions, digests, the build proof and its evidence. */
  private async finish(
    ctx: BuildContext,
    details: {
      assemblySha256: string;
      startedAt: string;
      packageManagerVersion: string;
      installCommand: string[];
      checkCommand: string[];
      buildCommand: string[];
      durations: { install: number; check: number; build: number };
      isolation: Record<string, unknown>;
      presentation: ReturnType<typeof presentationEvidence>;
    },
  ): Promise<void> {
    const distDir = join(ctx.outputDir, "dist");
    if (!existsSync(distDir) || !statSync(distDir).isDirectory())
      throw new BuildError("BUILD_FAILED", `Astro build completed without dist/: ${distDir}`);
    const builtRoutes: string[] = [];
    for (const route of ctx.domainSpec.routes) {
      const relativePath = distPathForRoute(route.slug);
      const absolutePath = safeChild(distDir, relativePath);
      if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
        throw new BuildError(
          "BUILD_FAILED",
          `Astro build is missing route output: ${relativePath}`,
        );
      }
      builtRoutes.push(route.slug);
    }
    if (!existsSync(join(distDir, "index.html")))
      throw new BuildError("BUILD_FAILED", "Astro dist/ has no HTML entrypoint");
    const sitemapPath = join(distDir, "sitemap-index.xml");
    if (!existsSync(sitemapPath))
      throw new BuildError("BUILD_FAILED", "Astro dist/ is missing sitemap-index.xml");

    const source = digestDirectory(ctx.outputDir, { exclude: isSourceDigestExcluded });
    if (source.digest !== ctx.assemblyManifest?.sourceDigest) {
      throw new BuildError(
        "ASSEMBLY_PROOF_FAILED",
        "Source digest does not match refreshed assembly manifest",
      );
    }
    const dist = digestDirectory(distDir);
    const proofSeed = `${ctx.buildId}\0${source.digest}\0${dist.digest}`;
    const proof: BuildProof = {
      schema: "website-bot.build-proof/v2",
      proofId: `build_${sha256Text(proofSeed).slice(0, 32)}`,
      buildId: ctx.buildId,
      clientId: ctx.clientId,
      assemblyManifestSha256: details.assemblySha256,
      sourceDir: ctx.outputDir,
      distDir,
      sourceDigest: source.digest,
      distDigest: dist.digest,
      packageManager: "npm",
      packageManagerVersion: details.packageManagerVersion,
      installCommand: details.installCommand,
      checkCommand: details.checkCommand,
      buildCommand: details.buildCommand,
      checks: [
        { name: "install", status: "passed", durationMs: details.durations.install },
        { name: "astro-check", status: "passed", durationMs: details.durations.check },
        { name: "astro-build", status: "passed", durationMs: details.durations.build },
        { name: "route-assertion", status: "passed", durationMs: 0 },
        { name: "sitemap-assertion", status: "passed", durationMs: 0 },
      ],
      builtRoutes,
      startedAt: details.startedAt,
      completedAt: new Date().toISOString(),
      status: "passed",
    };
    const proofPath = join(ctx.outputDir, ".l9/build-proof.json");
    mkdirSync(dirname(proofPath), { recursive: true });
    writeFileSync(proofPath, `${JSON.stringify(proof, null, 2)}\n`, "utf-8");
    // Isolation and presentation evidence (ADR-0023 §3, §5): which boundary
    // built the site, from which image, and whether the presentation was
    // generated or the registry's (a registry render fails creative acceptance).
    writeFileSync(
      join(ctx.outputDir, ".l9/build-sandbox.json"),
      `${JSON.stringify(
        {
          schema: "website-bot.build-isolation/v1",
          buildId: ctx.buildId,
          ...details.isolation,
          presentation: details.presentation,
        },
        null,
        2,
      )}\n`,
      "utf-8",
    );
    ctx.distDir = distDir;
    ctx.buildProof = proof;
    await ctx.evidenceStore.writeBuild(proof);
    logger.info(
      { distDir, sourceDigest: source.digest, distDigest: dist.digest, routes: builtRoutes.length },
      "Astro local proof passed",
    );
  }
}

/** C11 L6 6c (G-06): the realization a compiler-path build records as its presentation source. */
function compiledRealization(
  ctx: BuildContext,
): { compilerSha: string; outputDigest: string } | undefined {
  const record = ctx.realizationEvidence;
  return record
    ? { compilerSha: record.compiler.sha, outputDigest: record.output_digest }
    : undefined;
}
