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
import { shellPolicy, vercelHeaderRules } from "../../../src/build-sandbox/shell-policy.js";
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
import { withRunInputs } from "../c11-compiler-realization/runInputs.js";

export const ROOT = process.cwd();
export const REQUEST = "tests/fixtures/c11-compiler-realization/qap.compile-request.yaml";
export const QAP = "quantumaipartners_com";
const QAP_ROUTES = ["/", "/crm-transformation", "/revops", "/how-it-works", "/contact"];
export const PIN: CompilerPin = readCompilerPin(ROOT);

export const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export const qapContext = (): BuildContext =>
  withRunInputs(
    fixtureContext({
      client_id: QAP,
      routes: QAP_ROUTES.map((slug) => ({ slug, title: slug, components: [] })),
    } as never),
  );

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
  /** The receipt's verdict (default `pass`, as the qualified compiler writes it); `null` omits it. */
  verdict?: string | null;
}

const answer = (stdout: string, exitCode = 0): ProcessOutcome => ({ exitCode, stdout, stderr: "" });

/** The compiler's succeeded result: its receipt plus the digest it observed for every output. */
function succeeded(
  observations: Array<{ relative_path: string; observed_content_digest: string }>,
  verdict: string | null = "pass",
) {
  const receipt = {
    receipt_digest: sha256("receipt"),
    receipt_identity: "l9.receipt-instance/fixture",
    ...(verdict === null ? {} : { result: verdict }),
    producer_identity: { compiler: "l9-semantic-compiler", version: PIN.version },
    verification_basis: { semantic_equivalence: { independence: "producer_self_check" } },
  };
  const provenance = { output_digest: sha256("output"), target_observation: { observations } };
  return answer(stringify({ status: "succeeded", receipt, provenance }));
}

/**
 * Test double for git, the import probe and `compile`, keyed on how the stage calls each
 * (src/realization/semanticCompiler.ts): `git status`, `git rev-parse`, `python -c`, compile.
 */
export class CompilerDouble implements ProcessRunner {
  compiles = 0;
  constructor(private readonly behaviour: Behaviour = {}) {}

  async run(command: string, args: string[]): Promise<ProcessOutcome> {
    if (command === "git")
      return answer(args.includes("status") ? "" : `${this.behaviour.sha ?? PIN.sha}\n`);
    // The stage runs <root>/.venv/bin/python, so the checkout root is three levels up.
    const checkout = dirname(dirname(dirname(command)));
    if (args[0] === "-c") {
      const loadedFrom =
        this.behaviour.importedDir?.(checkout) ?? join(checkout, "src", PIN.package);
      return answer(`${loadedFrom}\n`);
    }
    return this.compile(args[3]);
  }

  private compile(requestFile: string): ProcessOutcome {
    this.compiles += 1;
    const request = parse(readFileSync(requestFile, "utf8"));
    const { refuse, tamper } = this.behaviour;
    if (refuse) {
      const subject = { ref: request.semantic_spec.ref };
      return answer(
        stringify({ status: "refused", ...refuse, exact_subject_coordinates: subject }),
        2,
      );
    }
    const written = (request.outputs as { path: string }[]).map(({ path }) => {
      // vercel.json is a real hosting configuration: the realization stage refuses one without
      // the headers shell-policy.ts owns (Campaign 15 L1).
      const recorded =
        path === "vercel.json"
          ? `${JSON.stringify({ headers: vercelHeaderRules(shellPolicy()) }, null, 2)}\n`
          : `fixture output for ${path}\n`;
      const file = join(request.output_root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, tamper === path ? "tampered" : recorded);
      return { relative_path: path, observed_content_digest: sha256(recorded) };
    });
    return succeeded(written, this.behaviour.verdict);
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
