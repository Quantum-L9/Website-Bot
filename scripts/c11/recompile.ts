// L9_META: layer=script, role=c11_recompile, status=active, version=1.0.0
//
// Re-pin and recompile the committed SCE-GDR-02 compile requests after a template or a pinned input
// changed. Every digest it writes is read from the file it pins, and every realized byte is the pinned
// compiler's own (src/campaigns/compiler-pipeline.ts: clean output root, verified installation,
// verified tree). It writes nothing else under realized/.
//
//   L9_SEMANTIC_COMPILER_ROOT=<checkout> npx tsx scripts/c11/recompile.ts [--check] [--note <why>] [request.yaml ...]
//
//   (default)  bring every request (or those named) up to date and compile it
//              A run record beside the tree (<output_root>.run.json) gets the new request and tree
//              digests, and --note "<why>" is put before its determinism history. A tree that changed
//              without a note is recorded as undescribed, until a run with one describes it.
//   --check    write nothing in the repository: fail when a pin is stale, or when a compile from a
//              clean root elsewhere differs from the committed tree in any byte
//
// A request also gains the shell outputs and inputs every sce-gdr-02 site carries (SHELL_OUTPUTS,
// REDIRECTS below), so a site cannot be left without one of them. The form style script is there
// exactly when the site's lead-capture document asks for it (src/realization/formStyle.ts).
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parse, stringify } from "yaml";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { withFormStyleOutput } from "../../src/realization/formStyle.js";
import { LEAD_CAPTURE_REF_PREFIX } from "../../src/realization/leadCapture.js";
import {
  COMPILER_ROOT_ENV,
  ExecFileProcessRunner,
  readCompilerPin,
  runCompile,
  verifyCompilerInstallation,
  verifyRealizedTree,
} from "../../src/realization/semanticCompiler.js";

export const REQUESTS_DIR = "semantic/sce-gdr-02";
const TEMPLATES = "templates/sce-gdr-02";
const TEXT_BINDING = ["l9.binding/templated-text@1"];
const TEXT_IR = "l9.target-ir/templated-text@1";

/** Trusted-shell files every sce-gdr-02 site ships, each placed after the output it follows. */
export const SHELL_OUTPUTS = [
  { path: "src/components/RelatedLinks.astro", after: "src/components/LeadForm.astro" },
  { path: "src/components/ContextualText.astro", after: "src/components/RelatedLinks.astro" },
  { path: "src/components/ListItem.astro", after: "src/components/ContextualText.astro" },
  { path: "src/pages/404.astro", after: "src/pages/robots.txt.ts" },
  { path: "src/components/Network.astro", after: "src/components/Figure.astro" },
  { path: "src/lib/tones.ts", after: "src/lib/presentation.ts" },
  {
    path: "src/components/capabilities/ConstellationIllustration.astro",
    after: "src/components/capabilities/RelationshipGraphIllustration.astro",
  },
] as const;

/** The redirect map input and the vercel.json value it binds. */
const REDIRECTS = { ref: "website-bot.redirects/", value: "redirects" } as const;

interface Pin {
  path: string;
  digest: string;
}
interface Input extends Pin {
  ref: string;
  revision?: string;
  semantic_owner?: string;
}
interface Output {
  id: string;
  path: string;
  template?: Pin;
  asset?: Pin;
  values?: Record<string, unknown>;
  [key: string]: unknown;
}
export interface Request {
  semantic_spec: Input;
  semantic_inputs: Input[];
  compilation_profile: { ref: string; digest: string };
  outputs: Output[];
  output_root: string;
  [key: string]: unknown;
}

const digestOf = (root: string, path: string) =>
  `sha256:${createHash("sha256")
    .update(readFileSync(join(root, path)))
    .digest("hex")}`;

/** The request with every shell output and input present and every pin read from its file. */
export function refreshRequest(root: string, request: Request): Request {
  const next = structuredClone(request);
  const client = next.semantic_spec.ref.slice(next.semantic_spec.ref.lastIndexOf("/") + 1);
  const redirectsRef = `${REDIRECTS.ref}${client}`;
  if (!next.semantic_inputs.some((input) => input.ref === redirectsRef))
    next.semantic_inputs.push({
      ref: redirectsRef,
      path: `${REQUESTS_DIR}/${client}.redirects.json`,
      revision: "",
      semantic_owner: "Quantum-L9/Website-Bot",
      digest: "",
    });
  const vercel = next.outputs.find((output) => output.path === "vercel.json");
  if (vercel)
    vercel.values = {
      ...vercel.values,
      [REDIRECTS.value]: { $select: { source: redirectsRef, selector: "$.vercel_redirects" } },
    };
  for (const { path, after } of SHELL_OUTPUTS) {
    if (next.outputs.some((output) => output.path === path)) continue;
    const at = next.outputs.findIndex((output) => output.path === after);
    if (at === -1)
      throw new Error(`${next.output_root}: no ${after} output to place ${path} after`);
    next.outputs.splice(at + 1, 0, {
      id: path,
      path,
      binding_chain: [...TEXT_BINDING],
      target_ir_contract: TEXT_IR,
      template: { path: `${TEMPLATES}/${path}.template`, digest: "" },
      values: {},
    });
  }
  const capture = next.semantic_inputs.find((input) =>
    input.ref.startsWith(LEAD_CAPTURE_REF_PREFIX),
  );
  next.outputs = withFormStyleOutput(
    next.outputs,
    capture && JSON.parse(readFileSync(join(root, capture.path), "utf-8")),
    (path) => digestOf(root, path),
  );
  // A document this repository generates has its digest as its revision, as every request writes it;
  // an input with a revision of its own (a spec, a content package) keeps it.
  const ownRevision = (input: Input) =>
    input.path.startsWith(`${REQUESTS_DIR}/`) && input.path.endsWith(".json");
  for (const input of [next.semantic_spec, ...next.semantic_inputs]) {
    input.digest = digestOf(root, input.path);
    if (ownRevision(input)) input.revision = input.digest;
  }
  next.compilation_profile.digest = digestOf(root, `${REQUESTS_DIR}/compilation-profile.yaml`);
  for (const output of next.outputs) {
    const pin = output.template ?? output.asset;
    if (pin) pin.digest = digestOf(root, pin.path);
  }
  return next;
}

/** The request's text: its own leading comment, then its fields in the committed layout. */
export function requestText(source: string, request: Request): string {
  const lines = source.split("\n");
  const first = lines.findIndex((line) => !line.startsWith("#"));
  const comment = lines.slice(0, first).join("\n");
  const body = stringify(request, { indentSeq: false, lineWidth: 0, aliasDuplicateObjects: false });
  return comment ? `${comment}\n${body}` : body;
}

function treeFiles(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else
        files.set(
          relative(dir, path).replaceAll("\\", "/"),
          createHash("sha256").update(readFileSync(path)).digest("hex"),
        );
    }
  };
  walk(dir);
  return files;
}

/** Paths that differ between two trees, in either direction. */
export function treeDifferences(a: Map<string, string>, b: Map<string, string>): string[] {
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((path) => a.get(path) !== b.get(path))
    .sort();
}

/** A tree's digest as a run record states it: sorted paths, each with its file's sha256. */
export function recordedTreeDigest(files: Map<string, string>): string {
  const hash = createHash("sha256");
  for (const [path, digest] of [...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    hash.update(`${path}\0`);
    hash.update(Buffer.from(digest, "hex"));
  }
  return `sha256:${hash.digest("hex")}`;
}

/** What a record says of a changed tree nobody described: never the last tree's description. */
export const UNDESCRIBED = "recompiled; what changed is not described here. Earlier record: ";

/** A file's text, or undefined when there is no such file. */
function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Binds an existing run record to the request and tree just compiled. */
export function updateRunRecord(
  root: string,
  path: string,
  request: Pick<Request, "output_root">,
  note?: string,
): void {
  const file = join(root, `${request.output_root}.run.json`);
  const recorded = readIfPresent(file);
  if (recorded === undefined) return;
  const record = JSON.parse(recorded) as {
    compile: { request: Pin; determinism: string; realized_tree_digest: string };
  };
  const { compile } = record;
  const tree = recordedTreeDigest(treeFiles(join(root, request.output_root)));
  const digest = digestOf(root, path);
  const treeChanged = compile.realized_tree_digest !== tree;
  if (!note && !treeChanged && compile.request.digest === digest) return;
  compile.request.digest = digest;
  compile.realized_tree_digest = tree;
  const history = compile.determinism.startsWith(UNDESCRIBED)
    ? compile.determinism.slice(UNDESCRIBED.length)
    : compile.determinism;
  // An earlier run without the note may have compiled this tree already: the note still belongs to it.
  if (note)
    compile.determinism = history.startsWith(`${note}. `)
      ? history
      : `${note}. Earlier record: ${history}`;
  else if (treeChanged) compile.determinism = `${UNDESCRIBED}${history}`;
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
}

async function check(root: string, path: string, request: Request): Promise<string[]> {
  const installation = await verifyCompilerInstallation(
    readCompilerPin(root),
    process.env[COMPILER_ROOT_ENV],
    new ExecFileProcessRunner(),
  );
  const work = mkdtempSync(join(tmpdir(), "c11-recompile-"));
  try {
    const out = join(work, "out");
    const file = join(work, "request.yaml");
    writeFileSync(file, stringify({ ...request, output_root: out }));
    const outcome = await runCompile(
      installation,
      readCompilerPin(root),
      file,
      root,
      new ExecFileProcessRunner(),
    );
    if (outcome.status !== "succeeded")
      return [`${path}: ${JSON.stringify(outcome.failure).slice(0, 400)}`];
    verifyRealizedTree(out, outcome.result);
    return treeDifferences(treeFiles(out), treeFiles(join(root, request.output_root))).map(
      (file_) => `${request.output_root}/${file_} differs from a clean compile`,
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { check: { type: "boolean" }, note: { type: "string" } },
    allowPositionals: true,
  });
  const root = process.cwd();
  const requests = positionals.length
    ? positionals.map((path) => relative(root, resolve(path)))
    : readdirSync(join(root, REQUESTS_DIR))
        .filter((name) => name.endsWith(".compile-request.yaml"))
        .sort()
        .map((name) => `${REQUESTS_DIR}/${name}`);
  const problems: string[] = [];
  for (const path of requests) {
    const source = readFileSync(join(root, path), "utf-8");
    const refreshed = refreshRequest(root, parse(source) as Request);
    const text = requestText(source, refreshed);
    if (values.check) {
      if (text !== source) problems.push(`${path}: its pins or shell outputs are stale`);
      else problems.push(...(await check(root, path, refreshed)));
      console.log(`${path}: checked`);
      continue;
    }
    if (text !== source) writeFileSync(join(root, path), text, "utf-8");
    const step = await compilerPipeline({ root, config: {} as never }).compile(path);
    if (step.status !== "succeeded") throw new Error(`${path}: ${step.detail}`);
    updateRunRecord(root, path, refreshed, values.note);
    console.log(`${path}: ${step.files} files, output ${step.output_digest}`);
  }
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else if (values.check) console.log(`STATUS: PASS (${requests.length} requests reproduce)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
