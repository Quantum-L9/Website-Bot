// L9_META: layer=realization, role=compile_request_selection, status=active, version=1.1.0
//
// Which compile request a build realizes, decided before anything is paid for. Legacy assembly is
// retired (M5-RET-ASM), so a build without a compile request for its client realizes nothing, and
// it is refused here with the reason, never guessed:
//
//   - an explicit request must exist, be an l9.semantic-compile-request/v1 and name the client;
//   - without one, the client's only committed request is used; with several (one per version)
//     the operator names the one to build; with none the build is refused;
//   - a request that pins the run's SEO-Bot structured content package is realizable only by an
//     intent that produces that package (REDESIGN_IMPROVE). COPY authors none, so a COPY build on
//     such a request would pay for content generation and then fail at compiler-realization;
//   - a build that publishes realizes the current template family only. An older family's trees stay
//     in the repository as records of past campaigns; they carry no robots.txt and no sitemap, so the
//     discoverability gate would refuse such a site after its content was paid for.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { BuildError } from "../pipeline/BuildError.js";
import { type BuildIntent, parseBuildIntent } from "../pipeline/BuildIntent.js";
import {
  type CompileRequest,
  confinedCompileRequestPath,
} from "../stages/CompilerRealizationStage.js";
import { CONTENT_PACKAGE_REF_PREFIX } from "./runCompileRequest.js";

/** Committed requests of the current template family, one or more per client. */
export const COMPILE_REQUEST_DIR = "semantic/sce-gdr-02";
/** The one template family a published site is built from. */
const RELEASE_TEMPLATES = "templates/sce-gdr-02/";
const REQUEST_FILE = /\.compile-request\.ya?ml$/;
const REQUEST_SCHEMA = "l9.semantic-compile-request/v1";

/** The parsed request at a workspace-relative path; missing or foreign files are refused, typed. */
export function readCompileRequest(
  requestPath: string,
  workspaceRoot: string = process.cwd(),
): CompileRequest {
  const file = resolve(workspaceRoot, confinedCompileRequestPath(requestPath, workspaceRoot));
  if (!existsSync(file))
    throw new BuildError("VALIDATION_FAILED", `compile request does not exist: ${requestPath}`);
  let request: CompileRequest | undefined;
  try {
    request = parse(readFileSync(file, "utf-8")) as CompileRequest;
  } catch {
    // The parser's message quotes the file; the path is enough.
    throw new BuildError("VALIDATION_FAILED", `compile request is not valid YAML: ${requestPath}`);
  }
  if (request?.schema !== REQUEST_SCHEMA)
    throw new BuildError(
      "VALIDATION_FAILED",
      `${requestPath} is not a compile request (schema is not ${REQUEST_SCHEMA})`,
    );
  return request;
}

/** Why no site may be published from this request, or undefined when one may. */
export function unreleasableRequest(request: CompileRequest): string | undefined {
  const older = (request.outputs ?? []).find(
    (output) => output.template && !output.template.path.startsWith(RELEASE_TEMPLATES),
  );
  return older
    ? `it is built from ${older.template?.path}; a published site is built from ${RELEASE_TEMPLATES}`
    : undefined;
}

const realizesClient = (request: CompileRequest, clientId: string) =>
  String(request.semantic_spec?.ref ?? "").endsWith(`/${clientId}`);

/** The committed requests that realize this client, in name order. */
export function committedCompileRequests(
  clientId: string,
  workspaceRoot: string = process.cwd(),
): string[] {
  const dir = resolve(workspaceRoot, COMPILE_REQUEST_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => REQUEST_FILE.test(name))
    .sort()
    .map((name) => `${COMPILE_REQUEST_DIR}/${name}`)
    .filter((path) => realizesClient(readCompileRequest(path, workspaceRoot), clientId));
}

/** The compile request this client's build uses, or the typed refusal that says why there is none. */
export function selectCompileRequest(options: {
  clientId: string;
  requested?: string;
  /** The build publishes or deploys what it realizes. */
  release?: boolean;
  workspaceRoot?: string;
}): string {
  const { clientId, workspaceRoot = process.cwd() } = options;
  const requested = options.requested?.trim();
  if (requested) {
    const request = readCompileRequest(requested, workspaceRoot);
    if (!realizesClient(request, clientId))
      throw new BuildError(
        "VALIDATION_FAILED",
        `${requested} realizes ${String(request.semantic_spec?.ref ?? "no DomainSpec")}, not client ${clientId}`,
      );
    const reason = options.release ? unreleasableRequest(request) : undefined;
    if (reason)
      throw new BuildError("VALIDATION_FAILED", `${requested} cannot be released: ${reason}`);
    return requested;
  }
  const committed = committedCompileRequests(clientId, workspaceRoot);
  if (committed.length === 1) return committed[0] as string;
  if (committed.length === 0)
    throw new BuildError(
      "LEGACY_REALIZATION_REFUSED",
      `client ${clientId} has no compile request under ${COMPILE_REQUEST_DIR}, and legacy assembly is retired (D-13); commit one, or name one with --compile-request`,
    );
  throw new BuildError(
    "VALIDATION_FAILED",
    `client ${clientId} has ${committed.length} compile requests; name the one to build with --compile-request: ${committed.join(", ")}`,
  );
}

/** Why a build of this intent cannot realize this request, or undefined when it can. */
export function unrealizableIntent(
  buildIntent: BuildIntent | undefined,
  request: CompileRequest,
): string | undefined {
  // An absent intent is COPY (BuildIntent's legacy default).
  if (parseBuildIntent(buildIntent) === "REDESIGN_IMPROVE") return undefined;
  const pinned = (request.semantic_inputs ?? []).find((input) =>
    String(input.ref).startsWith(CONTENT_PACKAGE_REF_PREFIX),
  );
  return pinned
    ? `a COPY build produces no SEO-Bot structured content package, but the compile request pins ${pinned.ref}; set build_intent: REDESIGN_IMPROVE`
    : undefined;
}
