// L9_META: layer=realization, role=product_build, status=active, version=1.0.0
//
// WB-SCE-CANONICAL-REALIZATION-01 (Phase 3): the run's site through the canonical compiler path,
// `product-lock` then `package-build`, on the same verified compiler installation the stage uses.
//
// The current `compile` stays the realizer until the target binding is admitted. This build runs
// beside it and is accepted only when both give the same files with the same bytes, so retiring
// `compile` later removes a step and changes no site.
//
// It needs a clone of the authority repository, $L9_SEMANTIC_AUTHORITY_ROOT. Unset means the build
// is not asked for. Set, everything is fail closed: nothing here downgrades to a skip.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { BuildError } from "../pipeline/BuildError.js";
import type { ProductBuildRecord } from "../pipeline/evidence/RealizationEvidence.js";
import { digestDirectory, sha256File, sha256Text } from "../services/hashing.js";
import type { CompilerInstallation, CompilerPin, ProcessRunner } from "./semanticCompiler.js";
import { SITE_BINDING, type SiteRequest, siteProduct, writeSiteProduct } from "./siteProduct.js";

export const AUTHORITY_ROOT_ENV = "L9_SEMANTIC_AUTHORITY_ROOT";
const EVIDENCE = "evidence";
const SHA1 = /^[a-f0-9]{40}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;

const fail = (message: string): never => {
  throw new BuildError("COMPILER_REALIZATION_FAILED", `canonical product build: ${message}`);
};

export interface ProductBuildOptions {
  installation: CompilerInstallation;
  pin: CompilerPin;
  runner: ProcessRunner;
  /** Clone of Quantum-L9/.github that holds the pinned revisions. */
  authorityRoot: string;
  workspaceRoot: string;
  /** New directory this build may write in. */
  work: string;
  timeoutMs?: number;
}

/** Files of a tree with their digests; `skip` is one top-level directory left out. */
const files = (dir: string, skip: string): Map<string, string> =>
  new Map(
    digestDirectory(dir, { exclude: (path) => path.split("/")[0] === skip }).files.map((file) => [
      file.path,
      file.sha256,
    ]),
  );

const differing = (a: Map<string, string>, b: Map<string, string>): string[] =>
  [...new Set([...a.keys(), ...b.keys()])].filter((path) => a.get(path) !== b.get(path)).sort();

/** Every file of a product package that its artifact manifest does not record as it is, or misses. */
export function packageDifferences(
  tree: string,
  artifacts: readonly { path: string; digest: string }[],
): string[] {
  const recorded = new Map(artifacts.map(({ path, digest }) => [path, digest.slice(7)]));
  return differing(files(tree, EVIDENCE), recorded);
}

// biome-ignore lint/suspicious/noExplicitAny: compiler documents are read field by field
type Document = Record<string, any>;

/** Builds the run's site as a product and requires `realized`, the current compile's tree. */
export async function buildSiteProduct(
  request: SiteRequest,
  realized: string,
  options: ProductBuildOptions,
): Promise<ProductBuildRecord> {
  const { installation, pin, runner, authorityRoot, workspaceRoot, work } = options;
  const revisions = pin.product_build;
  if (!revisions || !SHA1.test(revisions.authority_revision))
    return fail("the compiler pin names no authority revision");
  if (!existsSync(join(authorityRoot, ".git")))
    return fail(`${AUTHORITY_ROOT_ENV}: ${authorityRoot} is not a git checkout`);

  const source = join(work, "source");
  const output = join(work, "product");
  mkdirSync(source, { recursive: true });
  const product = siteProduct(request, workspaceRoot);
  writeSiteProduct(product, workspaceRoot, source);

  const run = async (command: string, args: string[]): Promise<Document> => {
    const outcome = await runner.run(
      installation.python,
      ["-m", pin.package, command, ...args, "--authority-root", authorityRoot],
      { cwd: source, timeoutMs: options.timeoutMs ?? 600_000 },
    );
    let report: Document = {};
    try {
      report = (parse(outcome.stdout) as Document) ?? {};
    } catch {
      // The exit code and stderr below name the failure.
    }
    if (outcome.exitCode !== 0)
      return fail(
        `${command} exited ${outcome.exitCode}: ${String(
          report.typed_failure ?? outcome.stderr.trim(),
        ).slice(0, 400)} ${String(report.message ?? "").slice(0, 400)}`,
      );
    return report;
  };
  const roots = ["topology", "repository-spec", "workflow-spec"].flatMap((name) => [
    `--${name}`,
    name === "topology" ? "product-topology.yaml" : `${name}.yaml`,
  ]);
  const lock = "semantics.lock.yaml";
  await run("product-lock", [
    ...roots,
    "--authority-revision",
    revisions.authority_revision,
    "--output",
    lock,
  ]);
  const candidate = revisions.candidate;
  const report = await run("package-build", [
    "--source-root",
    ".",
    "--output-dir",
    output,
    ...(candidate
      ? [
          "--pending-admission-gate",
          candidate.gate,
          "--candidate-authority-root",
          authorityRoot,
          "--candidate-authority-revision",
          candidate.revision,
        ]
      : []),
  ]);
  if (report.status !== "built_unrealized" || (report.unresolved ?? []).length > 0)
    return fail(`package-build reports ${String(report.status)}`);

  const tree = join(output, "package");
  const manifestPath = join(tree, EVIDENCE, "artifact-manifest.yaml");
  if (!existsSync(manifestPath)) return fail("package-build wrote no artifact manifest");
  const manifestText = readFileSync(manifestPath, "utf-8");
  const manifest = (parse(manifestText) as Document) ?? {};
  const emission = (manifest.emission ?? {}) as Document;
  const contract = emission.site_realization_contract as { ref?: string; digest?: string };
  if (manifest.product_ref !== product.productRef || manifest.target_binding !== SITE_BINDING)
    return fail(
      `the artifact manifest is of ${manifest.product_ref} by ${manifest.target_binding}`,
    );
  const bindingRevision = `Quantum-L9/.github@${candidate?.revision ?? revisions.authority_revision}`;
  if (manifest.authority_revision !== bindingRevision)
    return fail(`the binding was read at ${manifest.authority_revision}, not ${bindingRevision}`);
  if (contract?.ref !== product.contract.ref || contract.digest !== product.contract.digest)
    return fail("the artifact manifest was made from another site contract");

  const artifacts = emission.artifacts as { path: string; digest: string }[];
  if (!Array.isArray(artifacts) || !artifacts.every(({ digest }) => SHA256.test(String(digest))))
    return fail("the artifact manifest records files without digests");
  const unrecorded = packageDifferences(tree, artifacts);
  if (unrecorded.length > 0)
    return fail(`files differ from the artifact manifest: ${unrecorded.slice(0, 10).join(", ")}`);
  const unlike = differing(files(tree, EVIDENCE), files(realized, ".l9"));
  if (unlike.length > 0)
    return fail(`files differ from the current compile: ${unlike.slice(0, 10).join(", ")}`);

  const record: ProductBuildRecord = {
    product_ref: product.productRef,
    site_contract: product.contract,
    lock_digest: `sha256:${sha256File(join(source, lock))}`,
    manifest_digest: manifest.manifest_digest,
    implementation_ir_digest: manifest.implementation_ir_digest,
    emission_record_digest: emission.record_digest,
    artifact_manifest_sha256: `sha256:${sha256Text(manifestText)}`,
    authority_revision: revisions.authority_revision,
    binding: { ref: SITE_BINDING, revision: bindingRevision },
    binding_admission: manifest.binding_admission,
    // Only independent conformance can report a site realized; the compiler never does.
    realized: false,
    matches_current_compile: true,
  };
  for (const field of [
    "manifest_digest",
    "implementation_ir_digest",
    "emission_record_digest",
  ] as const)
    if (!SHA256.test(String(record[field]))) fail(`the artifact manifest states no ${field}`);
  if (!["admitted", "pending_admission"].includes(record.binding_admission))
    fail(`unknown binding admission ${String(record.binding_admission)}`);
  if (!candidate && record.binding_admission !== "admitted")
    fail("the binding is not admitted, and the pin names no candidate");
  return record;
}
