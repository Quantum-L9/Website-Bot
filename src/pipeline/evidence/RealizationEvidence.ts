// L9_META: layer=pipeline, role=realization_evidence_contract, status=active, version=1.0.0
//
// Campaign 11 lane L6 6c: the record that a website's source was realized by an actual run of
// the pinned semantic compiler (seam-design.md section 7; COMPILER_NATIVE_INVARIANTS I01, I04,
// I09). Stored as evidence kind `realization` and referenced by the assembly evidence and the
// release receipt. It attests only to what the run observed (L9-EVIDENCE-001): the compiler's own
// semantic-equivalence result is a producer self-check and is copied, never upgraded.

import { comparePaths } from "../../services/hashing.js";

export const REALIZATION_EVIDENCE_SCHEMA = "website-bot.realization-evidence/v1";

const SHA256 = /^sha256:[a-f0-9]{64}$/;
const SHA1 = /^[a-f0-9]{40}$/;

export interface RealizationInputDigest {
  role: "semantic_spec" | "semantic_input" | "compilation_profile" | "template" | "asset";
  ref: string;
  path: string;
  digest: string;
}

export interface PostRealizationTransformation {
  id: string;
  stage: string;
  version: string;
  path: string;
  pre_digest: string;
  post_digest: string;
  config_digest?: string;
}

export interface RealizationEvidence {
  schema: typeof REALIZATION_EVIDENCE_SCHEMA;
  build_id: string;
  client_id: string;
  compiler: {
    repository: string;
    sha: string;
    version: string;
    executable_digest: string;
  };
  /** The request this run compiled: built from the run's own evidence (D-23 Q3). */
  request_digest: string;
  /** The committed request the run's request was built from (templates, profile, outputs). */
  request_template_digest: string;
  inputs: RealizationInputDigest[];
  profile: { ref: string; revision: string; digest: string };
  status: "succeeded";
  output_digest: string;
  output_tree_digest: string;
  output_files: { path: string; digest: string }[];
  receipt_digest: string;
  receipt_identity: string;
  /** Copied verbatim from the compiler receipt; at the qualified pin it is a producer self-check. */
  semantic_equivalence_independence: string;
  /** The compiler's own stdout, kept unedited; its sha256 binds this record to it. */
  compile_result_sha256: string;
  post_realization_transformations: PostRealizationTransformation[];
  recorded_at: string;
}

function fail(message: string): never {
  throw new Error(`realization evidence invalid: ${message}`);
}

const byPath = comparePaths;

function validateIdentity(record: Partial<RealizationEvidence>): void {
  if (record?.schema !== REALIZATION_EVIDENCE_SCHEMA) fail("schema");
  if (!record.build_id || !record.client_id) fail("build or client identity");
  const compiler = record.compiler;
  if (!compiler?.repository || !compiler.version) fail("compiler identity");
  if (!SHA1.test(String(compiler.sha))) fail("compiler sha must be a full 40-hex commit");
  if (!SHA256.test(String(compiler.executable_digest))) fail("compiler executable digest");
}

function validateInputs(record: Partial<RealizationEvidence>): void {
  if (!SHA256.test(String(record.request_digest))) fail("request digest");
  if (!SHA256.test(String(record.request_template_digest))) fail("request template digest");
  const inputs = record.inputs;
  if (!Array.isArray(inputs) || inputs.length === 0) fail("inputs");
  const bad = inputs.find(
    (input) => !input.ref || !input.path || !SHA256.test(String(input.digest)),
  );
  if (bad) fail(`input ${bad.path ?? "?"}`);
  if (!inputs.some((input) => input.role === "semantic_spec")) fail("no semantic spec input");
  if (!record.profile?.ref || !SHA256.test(String(record.profile.digest))) fail("profile");
}

function validateOutputs(record: Partial<RealizationEvidence>): void {
  if (record.status !== "succeeded") fail("only a succeeded compiler run is realization evidence");
  const digests = [
    "output_digest",
    "output_tree_digest",
    "receipt_digest",
    "compile_result_sha256",
  ] as const;
  const badDigest = digests.find((field) => !SHA256.test(String(record[field])));
  if (badDigest) fail(badDigest);
  if (!record.receipt_identity) fail("receipt identity");
  const files = record.output_files;
  if (!Array.isArray(files) || files.length === 0) fail("output files");
  const badFile = files.find((file) => !file.path || !SHA256.test(String(file.digest)));
  if (badFile) fail(`output file ${badFile.path ?? "?"}`);
  if (!record.semantic_equivalence_independence) fail("semantic equivalence independence");
}

function validateTransformations(record: Partial<RealizationEvidence>): void {
  const steps = record.post_realization_transformations;
  if (!Array.isArray(steps)) fail("transformations");
  const bad = steps.find(
    (step) =>
      !step.id ||
      !step.stage ||
      !step.path ||
      !SHA256.test(String(step.pre_digest)) ||
      !SHA256.test(String(step.post_digest)),
  );
  if (bad) fail(`transformation ${bad.id ?? "?"}`);
}

export function validateRealizationEvidence(value: unknown): asserts value is RealizationEvidence {
  const record = value as Partial<RealizationEvidence>;
  validateIdentity(record);
  validateInputs(record);
  validateOutputs(record);
  validateTransformations(record);
  if (!record.recorded_at) fail("recorded_at");
}

/** The generator identity CompilerRealizationStage stamps on the assembly manifest it writes. */
export const COMPILER_GENERATOR_PREFIX = "l9-semantic-compiler@";

export function isCompilerRealizedGenerator(generatorVersion: string | undefined): boolean {
  return Boolean(generatorVersion?.startsWith(COMPILER_GENERATOR_PREFIX));
}

export interface RealizationDrift {
  /** Realized files whose bytes changed, or that disappeared, with no recorded transformation. */
  unrecorded: string[];
  /** Files present in the source that the compiler did not realize (for example a lockfile). */
  added: string[];
}

/**
 * Compares the compiler's realized files with the current assembly files (sha256 hex) (I03).
 * A realized file may change only through a recorded post-realization transformation.
 */
export function realizationDrift(
  realization: RealizationEvidence,
  assemblyFiles: { path: string; sha256: string }[],
): RealizationDrift {
  const current = new Map(assemblyFiles.map((file) => [file.path, `sha256:${file.sha256}`]));
  const transformed = new Map(
    realization.post_realization_transformations.map((step) => [step.path, step.post_digest]),
  );
  const unrecorded: string[] = [];
  for (const file of realization.output_files) {
    const now = current.get(file.path);
    if (now === file.digest) continue;
    if (now !== undefined && transformed.get(file.path) === now) continue;
    unrecorded.push(file.path);
  }
  const realized = new Set(realization.output_files.map((file) => file.path));
  const added = assemblyFiles.map((file) => file.path).filter((path) => !realized.has(path));
  unrecorded.sort(byPath);
  added.sort(byPath);
  return { unrecorded, added };
}
