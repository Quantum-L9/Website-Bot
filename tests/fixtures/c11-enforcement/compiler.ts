// L9_META: layer=test, role=c11_enforcement_compiler_double, status=active, version=1.0.0
//
// Campaign 11 L7b: drives the REAL CompilerRealizationStage (L6 6c) through its ProcessRunner
// seam. The double stands in for git, the import probe and the compiler CLI exactly as the
// stage calls them (src/realization/semanticCompiler.ts), so every witness exercises the
// stage's own verification and failure paths. It reuses L6's committed request fixture
// (tests/fixtures/c11-compiler-realization/qap.compile-request.yaml) instead of a second copy.

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse, stringify } from "yaml";
import type { BuildContext } from "../../../src/pipeline/BuildContext.js";
import {
  type CompilerPin,
  type ProcessOutcome,
  type ProcessRunner,
  packageDigest,
  readCompilerPin,
} from "../../../src/realization/semanticCompiler.js";
import { CompilerRealizationStage } from "../../../src/stages/CompilerRealizationStage.js";
import { cleanupContext, fixtureContext } from "../../helpers/siteFactoryFixture.js";

export const ROOT = process.cwd();
export const REQUEST = "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml";
export const QAP = "quantumaipartners_com";
const QAP_ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
export const PIN: CompilerPin = readCompilerPin(ROOT);

export const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export const qapContext = (): BuildContext =>
  fixtureContext({
    client_id: QAP,
    routes: QAP_ROUTES.map((slug) => ({ slug, title: slug, components: [] })),
  } as never);

/** A compiler checkout stand-in: a .git dir, an interpreter path and the package source. */
export function fakeCompilerRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "c11-l7b-compiler-"));
  mkdirSync(join(root, ".git"));
  mkdirSync(join(root, ".venv/bin"), { recursive: true });
  writeFileSync(join(root, ".venv/bin/python"), "");
  mkdirSync(join(root, "src", PIN.package), { recursive: true });
  writeFileSync(join(root, "src", PIN.package, "__init__.py"), "VERSION = 'fixture'\n");
  return root;
}

/** The pin the fake checkouts satisfy: the real pin's identity with the stand-in package digest. */
export const FAKE_PIN: CompilerPin = (() => {
  const root = fakeCompilerRoot();
  try {
    return { ...PIN, package_digest: packageDigest(join(root, "src", PIN.package)) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();

export interface Behaviour {
  /** `git rev-parse HEAD` answer (default: the pinned sha). */
  sha?: string;
  /** Where the import probe says the package was loaded from. */
  importedDir?: (root: string) => string;
  /** The compiler refuses with this typed failure (exit 2). */
  refuse?: { typed_failure: string; failing_pass_ref: string };
  /** The realized tree differs from the compiler's own record for this path. */
  tamper?: string;
}

/** Test double for git, the import probe and `compile`, in the order the stage calls them. */
export class CompilerDouble implements ProcessRunner {
  compiles = 0;
  constructor(private readonly behaviour: Behaviour = {}) {}
  async run(command: string, args: string[]): Promise<ProcessOutcome> {
    if (command === "git" && args.includes("status"))
      return { exitCode: 0, stdout: "", stderr: "" };
    if (command === "git")
      return { exitCode: 0, stdout: `${this.behaviour.sha ?? PIN.sha}\n`, stderr: "" };
    const root = dirname(dirname(dirname(command)));
    if (args[0] === "-c") {
      const dir = this.behaviour.importedDir?.(root) ?? join(root, "src", PIN.package);
      return { exitCode: 0, stdout: `${dir}\n`, stderr: "" };
    }
    this.compiles += 1;
    const request = parse(readFileSync(args[3], "utf8"));
    if (this.behaviour.refuse)
      return {
        exitCode: 2,
        stdout: stringify({
          status: "refused",
          ...this.behaviour.refuse,
          exact_subject_coordinates: { ref: request.semantic_spec.ref },
        }),
        stderr: "",
      };
    const observations = [];
    for (const output of request.outputs as { path: string }[]) {
      const bytes = `fixture output for ${output.path}\n`;
      const target = join(request.output_root, output.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, this.behaviour.tamper === output.path ? "tampered" : bytes);
      observations.push({ relative_path: output.path, observed_content_digest: sha256(bytes) });
    }
    return {
      exitCode: 0,
      stdout: stringify({
        status: "succeeded",
        receipt: {
          receipt_digest: sha256("receipt"),
          receipt_identity: "l9.receipt-instance/fixture",
          producer_identity: { compiler: "l9-semantic-compiler", version: PIN.version },
          verification_basis: { semantic_equivalence: { independence: "producer_self_check" } },
        },
        provenance: { output_digest: sha256("output"), target_observation: { observations } },
      }),
      stderr: "",
    };
  }
}

/** The real stage over the request at `requestPath`, with a fresh compiler stand-in. */
export function realStage(
  options: { requestPath?: string; behaviour?: Behaviour; noRoot?: boolean } = {},
): { stage: CompilerRealizationStage; runner: CompilerDouble; dispose: () => void } {
  const compilerRoot = fakeCompilerRoot();
  const runner = new CompilerDouble(options.behaviour);
  const stage = new CompilerRealizationStage({
    pin: FAKE_PIN,
    requestPath: options.requestPath ?? REQUEST,
    compilerRoot: options.noRoot ? undefined : compilerRoot,
    runner,
  });
  return { stage, runner, dispose: () => rmSync(compilerRoot, { recursive: true, force: true }) };
}

/** A context plus its disposal, with a sentinel standing for the previously accepted release. */
export function withContext<T>(check: (ctx: BuildContext) => Promise<T>): Promise<T> {
  const ctx = qapContext();
  writeFileSync(join(ctx.outputDir, "sentinel"), "prior release");
  return check(ctx).finally(() => cleanupContext(ctx));
}

/** The l9.semantic-compile-request/v1 fields the witnesses edit. */
export interface CompileRequestLike {
  schema: string;
  semantic_spec: Record<string, unknown>;
  semantic_inputs?: Array<Record<string, unknown>>;
  outputs: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/** Write a variant of the L6 request fixture into a scratch directory; returns its path. */
export function requestVariant(edit: (request: CompileRequestLike) => void): {
  path: string;
  dispose: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "c11-l7b-request-"));
  const request = parse(readFileSync(join(ROOT, REQUEST), "utf8")) as CompileRequestLike;
  edit(request);
  const path = join(dir, "request.yaml");
  writeFileSync(path, stringify(request));
  return { path, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}
