// L9_META: layer=realization, role=semantic_compiler_port, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c (seam-design.md sections 3, 7, 8; DECISIONS D-09, D-20).
// The L9 semantic compiler is the only website realizer (COMPILER_NATIVE_INVARIANTS I01).
// Website-Bot never vendors, forks or imports it: it runs the compiler's public CLI from a git
// checkout at the pinned sha. Before any run the installation is verified:
//   - the checkout HEAD is exactly the pinned sha;
//   - the package the interpreter imports is byte-identical to the checkout's package source
//     (its executable digest), so a stale, editable-but-dirty or substituted install is refused.
// Both values are recorded in the realization evidence. Anything absent or mismatched is a
// typed failure; there is no fallback to another realizer (I05).

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { BuildError } from "../pipeline/BuildError.js";
import { comparePaths, digestDirectory, sha256Bytes } from "../services/hashing.js";

export const COMPILER_PIN_PATH = "config/semantic-compiler.json";
export const COMPILER_ROOT_ENV = "L9_SEMANTIC_COMPILER_ROOT";
const SHA1 = /^[a-f0-9]{40}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;

export interface CompilerPin {
  repository: string;
  sha: string;
  version: string;
  package: string;
  /**
   * sha256 over the package tree at the pinned commit (bytecode caches excluded). A checkout or
   * install whose package differs from it, an edited editable install included, is refused.
   */
  package_digest: string;
  /** The authority revisions of the canonical product build (src/realization/productBuild.ts). */
  product_build?: {
    /** Admitted Quantum-L9/.github revision the product lock is made at. */
    authority_revision: string;
    /** Present only while the site binding is an unadmitted candidate. */
    candidate?: { revision: string; gate: string };
  };
}

export interface ProcessOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Runs one process and reports its exit code; never throws on a non-zero exit. */
export interface ProcessRunner {
  run(
    command: string,
    args: string[],
    options: { cwd: string; timeoutMs: number },
  ): Promise<ProcessOutcome>;
}

export class ExecFileProcessRunner implements ProcessRunner {
  run(
    command: string,
    args: string[],
    options: { cwd: string; timeoutMs: number },
  ): Promise<ProcessOutcome> {
    return new Promise((resolvePromise) => {
      execFile(
        command,
        args,
        { cwd: options.cwd, timeout: options.timeoutMs, maxBuffer: 64 * 1024 * 1024 },
        (error, stdout, stderr) => {
          let code = 0;
          if (error) code = typeof error.code === "number" ? error.code : -1;
          resolvePromise({ exitCode: code, stdout: String(stdout), stderr: String(stderr) });
        },
      );
    });
  }
}

/** The verified identity of the compiler that will run (seam-design.md section 7). */
export interface CompilerInstallation {
  repository: string;
  sha: string;
  version: string;
  root: string;
  python: string;
  /** sha256 over the imported package tree; equals the checkout's package source digest. */
  executableDigest: string;
}

/** Recorded compiler stdout for one run, kept unedited (GDR-E4 precedent). */
export type CompileOutcome =
  | { status: "succeeded"; stdout: string; result: CompileResultDocument }
  | { status: "refused"; stdout: string; failure: CompilationFailureDocument };

export interface CompileResultDocument {
  status: "succeeded";
  receipt: {
    receipt_digest: string;
    receipt_identity: string;
    producer_identity: { compiler: string; version: string };
    // biome-ignore lint/suspicious/noExplicitAny: the receipt is carried verbatim and read field by field.
    [key: string]: any;
  };
  provenance: {
    output_digest: string;
    target_observation: {
      observations: { relative_path: string; observed_content_digest: string }[];
    };
    // biome-ignore lint/suspicious/noExplicitAny: provenance is carried verbatim and read field by field.
    [key: string]: any;
  };
}

export interface CompilationFailureDocument {
  status: string;
  typed_failure: string;
  failing_pass_ref?: string;
  exact_subject_coordinates?: Record<string, unknown>;
  diagnostic_coordinates?: Record<string, unknown>;
}

export function readCompilerPin(root: string = process.cwd()): CompilerPin {
  const path = join(root, COMPILER_PIN_PATH);
  if (!existsSync(path))
    throw new BuildError("COMPILER_REALIZATION_FAILED", `compiler pin is missing: ${path}`);
  const pin = JSON.parse(readFileSync(path, "utf-8")) as Partial<CompilerPin>;
  if (
    !pin.repository ||
    !pin.version ||
    !pin.package ||
    !SHA1.test(String(pin.sha)) ||
    !SHA256.test(String(pin.package_digest))
  )
    throw new BuildError(
      "COMPILER_REALIZATION_FAILED",
      `${COMPILER_PIN_PATH} must name repository, version, package, a full 40-hex sha (D-09) and the package_digest at that sha`,
    );
  return pin as CompilerPin;
}

const isPackageNoise = (path: string) =>
  path.split("/").includes("__pycache__") || path.endsWith(".pyc");

/** Digest of a Python package tree, ignoring interpreter bytecode caches. */
export function packageDigest(dir: string): string {
  return `sha256:${digestDirectory(dir, { exclude: isPackageNoise }).digest}`;
}

/**
 * Verifies the compiler checkout and its installed package (D-20 Q-2). Throws
 * COMPILER_REALIZATION_FAILED naming exactly what is absent or mismatched.
 */
export async function verifyCompilerInstallation(
  pin: CompilerPin,
  root: string | undefined,
  runner: ProcessRunner,
  timeoutMs = 60_000,
): Promise<CompilerInstallation> {
  const fail = (message: string): never => {
    throw new BuildError("COMPILER_REALIZATION_FAILED", `compiler installation: ${message}`);
  };
  if (!root?.trim()) return fail(`${COMPILER_ROOT_ENV} is not set; no compiler checkout to run`);
  const checkout = resolve(root);
  const python = join(checkout, ".venv/bin/python");
  if (!existsSync(join(checkout, ".git"))) return fail(`${checkout} is not a git checkout`);
  if (!existsSync(python)) return fail(`${python} does not exist`);

  const head = await runner.run("git", ["-C", checkout, "rev-parse", "HEAD"], {
    cwd: checkout,
    timeoutMs,
  });
  const sha = head.stdout.trim();
  if (head.exitCode !== 0 || sha !== pin.sha)
    return fail(`checkout is at ${sha || "an unreadable HEAD"}, not the pinned ${pin.sha}`);

  const source = join(checkout, "src", pin.package);
  if (!existsSync(source)) return fail(`package source ${source} is missing`);
  // A modified package path is not the pinned compiler, whatever HEAD says (D-20 Q-2, E7/E11).
  const status = await runner.run(
    "git",
    ["-C", checkout, "status", "--porcelain", "--untracked-files=all", "--", `src/${pin.package}`],
    { cwd: checkout, timeoutMs },
  );
  if (status.exitCode !== 0) return fail(`cannot read the worktree state of src/${pin.package}`);
  if (status.stdout.trim())
    return fail(
      `src/${pin.package} has local modifications: ${status.stdout.trim().slice(0, 300)}`,
    );
  const located = await runner.run(
    python,
    ["-c", `import ${pin.package}, os; print(os.path.dirname(${pin.package}.__file__))`],
    { cwd: checkout, timeoutMs },
  );
  const imported = located.stdout.trim();
  if (located.exitCode !== 0 || !imported || !existsSync(imported))
    return fail(`${python} cannot import ${pin.package}`);
  const sourceDigest = packageDigest(source);
  if (sourceDigest !== pin.package_digest)
    return fail(
      `the checkout's package (${sourceDigest}) is not the pinned package content (${pin.package_digest})`,
    );
  const executableDigest = packageDigest(imported);
  if (executableDigest !== pin.package_digest)
    return fail(
      `the imported package (${imported}, ${executableDigest}) is not the pinned package content (${pin.package_digest})`,
    );
  return {
    repository: pin.repository,
    sha,
    version: pin.version,
    root: checkout,
    python,
    executableDigest,
  };
}

/** Runs `python -m <package> compile <request>` from `cwd` and classifies the stdout. */
export async function runCompile(
  installation: CompilerInstallation,
  pin: CompilerPin,
  requestPath: string,
  cwd: string,
  runner: ProcessRunner,
  timeoutMs = 600_000,
): Promise<CompileOutcome> {
  const outcome = await runner.run(
    installation.python,
    ["-m", pin.package, "compile", requestPath],
    { cwd, timeoutMs },
  );
  let document: unknown;
  try {
    document = parse(outcome.stdout);
  } catch {
    document = undefined;
  }
  const record = (document ?? {}) as Record<string, unknown>;
  if (outcome.exitCode === 0 && record.status === "succeeded") {
    const result = record as unknown as CompileResultDocument;
    if (
      !SHA256.test(String(result.provenance?.output_digest)) ||
      !Array.isArray(result.provenance?.target_observation?.observations) ||
      !result.receipt?.receipt_digest
    )
      throw new BuildError(
        "COMPILER_REALIZATION_FAILED",
        "compiler reported success without output_digest, observations and a receipt",
      );
    // Since compiler v0.23.0 a receipt carries its stage's real verdict instead of a hard-coded
    // `pass`. A receipt that is unknown, unresolved or fail is not a realization, whatever the
    // top-level status says: it stays explicit and is never read as success (L9-UNKNOWN-001).
    const verdict = result.receipt.result;
    if (verdict !== "pass")
      throw new BuildError(
        "COMPILER_REALIZATION_FAILED",
        `compiler receipt verdict is ${verdict === undefined ? "absent" : JSON.stringify(verdict)}, not "pass"; the realization is not accepted`,
      );
    return { status: "succeeded", stdout: outcome.stdout, result };
  }
  if (typeof record.typed_failure === "string")
    return {
      status: "refused",
      stdout: outcome.stdout,
      failure: record as unknown as CompilationFailureDocument,
    };
  throw new BuildError(
    "COMPILER_REALIZATION_FAILED",
    `compiler exited ${outcome.exitCode} without a result or a typed failure: ${outcome.stderr.trim().slice(0, 500)}`,
  );
}

const byPath = comparePaths;

function regularFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) out.push(relative(root, path).replaceAll("\\", "/"));
      else
        throw new BuildError(
          "COMPILER_REALIZATION_FAILED",
          `realized tree holds a non-regular file: ${path}`,
        );
    }
  };
  walk(root);
  out.sort(byPath);
  return out;
}

/**
 * The realized tree is exactly the compiler's recorded output: the same set of files, each
 * with the digest the compiler observed (I03, derived artifact immutability).
 */
export function verifyRealizedTree(outputRoot: string, result: CompileResultDocument): void {
  const recorded = new Map(
    result.provenance.target_observation.observations.map((o) => [
      o.relative_path,
      o.observed_content_digest,
    ]),
  );
  const realized = regularFiles(outputRoot);
  const expected = [...recorded.keys()];
  expected.sort(byPath);
  if (JSON.stringify(realized) !== JSON.stringify(expected))
    throw new BuildError(
      "COMPILER_REALIZATION_FAILED",
      `realized files ${JSON.stringify(realized)} differ from the compiler's recorded outputs ${JSON.stringify(expected)}`,
    );
  for (const path of realized) {
    const digest = `sha256:${sha256Bytes(readFileSync(join(outputRoot, path)))}`;
    if (digest !== recorded.get(path))
      throw new BuildError(
        "COMPILER_REALIZATION_FAILED",
        `${path} is ${digest}, but the compiler recorded ${recorded.get(path)}`,
      );
  }
}
