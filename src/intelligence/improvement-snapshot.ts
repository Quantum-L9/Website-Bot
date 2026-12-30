// L9_META: layer=intelligence, role=improvement_snapshot, status=active, version=1.0.0
//
// The accepted SEO-Bot proposals one release answers, as a file. scripts/import-improvements.ts
// writes it, the operator commits it in the pull request that changes the site specification, and
// the build carries the references to SEO-Bot (HandoffEmitterStage).
//
// A proposal is text to read. Nothing here, and nothing that reads this file, changes the site
// from it: the specification does that, and the compiler realizes the specification. The text was
// written by a model or taken from the web, so it is shown as text and never passed to a model.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  assertImprovementProposalV1,
  BOT_INTEROP_CONTRACT_DIGEST,
  canonicalJson,
  type ImprovementProposalV1,
  type ImprovementRef,
  isUtcInstant,
  MAX_IMPROVEMENT_REFS,
} from "@quantum-l9/bot-interop";
import { BuildError } from "../pipeline/BuildError.js";
import type { ImprovementSnapshotRecord } from "../pipeline/evidence/BuildEconomics.js";

export const IMPROVEMENT_SNAPSHOT_SCHEMA = "website-bot.improvement-snapshot/v1" as const;
/** Committed snapshots: `<dir>/<client>/<digest>.json`. */
export const IMPROVEMENT_SNAPSHOT_DIR = "semantic/improvements";
/** The build's own copy, in its evidence root. */
export const IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE = "improvement-snapshot.json";
/** An older list is imported again. There is no override. */
export const IMPROVEMENT_SNAPSHOT_MAX_AGE_DAYS = 30;

const DAY_MS = 86_400_000;
/** How far SEO-Bot's clock may be ahead of this one. */
const CLOCK_SKEW_MS = 5 * 60_000;
/** Fifty proposals at the contract's limits stay well under this. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;
/** A client id that is also one directory name. */
const CLIENT_DIRECTORY = /^(?!\.)[A-Za-z0-9._-]{1,200}$/;

export interface ImprovementSnapshot {
  schema: typeof IMPROVEMENT_SNAPSHOT_SCHEMA;
  client_id: string;
  /** When SEO-Bot listed the proposals. */
  listed_at: string;
  /** The bot-interop contract both bots had at the import. */
  contract_digest: string;
  /** Sealed by SEO-Bot, all for one site. */
  proposals: ImprovementProposalV1[];
  integrity: { algorithm: "sha256"; payload_digest: string };
}

type SnapshotPayload = Omit<ImprovementSnapshot, "integrity">;

function refuse(message: string): never {
  throw new BuildError("VALIDATION_FAILED", `improvement snapshot: ${message}`);
}

const digestOf = (payload: SnapshotPayload): string =>
  createHash("sha256").update(canonicalJson(payload)).digest("hex");

function assertClosed(value: unknown, field: string, known: readonly string[]): void {
  if (!value || typeof value !== "object" || Array.isArray(value))
    refuse(`${field} must be an object`);
  for (const key of Object.keys(value as object))
    if (!known.includes(key)) refuse(`${field} has an unknown field ${JSON.stringify(key)}`);
}

/** The file says what SEO-Bot sealed, for one client and one site, and nothing changed since. */
export function assertImprovementSnapshot(value: unknown): asserts value is ImprovementSnapshot {
  assertClosed(value, "document", [
    "schema",
    "client_id",
    "listed_at",
    "contract_digest",
    "proposals",
    "integrity",
  ]);
  const snapshot = value as ImprovementSnapshot;
  if (snapshot.schema !== IMPROVEMENT_SNAPSHOT_SCHEMA)
    refuse(`schema must be ${IMPROVEMENT_SNAPSHOT_SCHEMA}`);
  if (typeof snapshot.client_id !== "string" || !snapshot.client_id) refuse("client_id is missing");
  if (!isUtcInstant(snapshot.listed_at)) refuse("listed_at must be a UTC ISO timestamp");
  if (!SHA256.test(String(snapshot.contract_digest))) refuse("contract_digest is invalid");
  const { proposals } = snapshot;
  if (
    !Array.isArray(proposals) ||
    proposals.length === 0 ||
    proposals.length > MAX_IMPROVEMENT_REFS
  )
    refuse(`it must hold 1 to ${MAX_IMPROVEMENT_REFS} proposals`);
  const ids = new Set<string>();
  for (const proposal of proposals) {
    try {
      assertImprovementProposalV1(proposal);
    } catch (error) {
      refuse((error as Error).message);
    }
    if (proposal.client_id !== snapshot.client_id)
      refuse(`proposal ${proposal.proposal_id} belongs to another client`);
    if (ids.has(proposal.proposal_id)) refuse(`proposal ${proposal.proposal_id} is in it twice`);
    ids.add(proposal.proposal_id);
  }
  const sites = [...new Set(proposals.map((proposal) => proposal.site))].sort();
  if (sites.length > 1)
    refuse(
      `the proposals are for ${sites.join(" and ")}; a release ships one site, so import each site's proposals on their own`,
    );
  const { integrity, ...payload } = snapshot;
  assertClosed(integrity, "integrity", ["algorithm", "payload_digest"]);
  if (integrity.algorithm !== "sha256" || digestOf(payload) !== integrity.payload_digest)
    refuse("the content does not match its digest; import the proposals again");
}

/** The one site every proposal of the snapshot is for. */
export const snapshotSite = (snapshot: ImprovementSnapshot): string =>
  (snapshot.proposals[0] as ImprovementProposalV1).site;

/** What the handoff names. */
export const snapshotRefs = (snapshot: ImprovementSnapshot): ImprovementRef[] =>
  snapshot.proposals.map((proposal) => ({
    proposal_id: proposal.proposal_id,
    payload_digest: proposal.integrity.payload_digest,
  }));

/** SEO-Bot's whole list for one client, already checked by the HTTP client. */
export interface ImprovementListing {
  client_id: string;
  listed_at: string;
  contract_digest: string;
  proposals: ImprovementProposalV1[];
}

/** The snapshot of the named proposals, in the order named. An id that is not listed is refused. */
export function selectImprovements(
  listing: ImprovementListing,
  ids: readonly string[],
): ImprovementSnapshot {
  if (ids.length === 0) refuse("name at least one proposal");
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) refuse(`${JSON.stringify(repeated)} is named twice`);
  const listed = new Map(listing.proposals.map((proposal) => [proposal.proposal_id, proposal]));
  const missing = ids.filter((id) => !listed.has(id));
  if (missing.length > 0)
    refuse(
      `SEO-Bot lists no accepted proposal ${missing.map((id) => JSON.stringify(id)).join(", ")} waiting for a release of client ${listing.client_id}`,
    );
  const payload: SnapshotPayload = {
    schema: IMPROVEMENT_SNAPSHOT_SCHEMA,
    client_id: listing.client_id,
    listed_at: listing.listed_at,
    contract_digest: listing.contract_digest,
    proposals: ids.map((id) => listed.get(id) as ImprovementProposalV1),
  };
  const snapshot: ImprovementSnapshot = {
    ...payload,
    integrity: { algorithm: "sha256", payload_digest: digestOf(payload) },
  };
  assertImprovementSnapshot(snapshot);
  return snapshot;
}

const isInside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** The whole file or no file: a reader never sees part of one. */
function writeAtomic(path: string, text: string): void {
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { encoding: "utf-8", flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const fileText = (snapshot: ImprovementSnapshot): string =>
  `${JSON.stringify(snapshot, null, 2)}\n`;

/** Writes `semantic/improvements/<client>/<digest>.json` and returns that path. */
export function writeImprovementSnapshot(
  snapshot: ImprovementSnapshot,
  workspaceRoot: string = process.cwd(),
): string {
  assertImprovementSnapshot(snapshot);
  if (!CLIENT_DIRECTORY.test(snapshot.client_id))
    refuse(`client id ${JSON.stringify(snapshot.client_id)} cannot name a directory`);
  const root = realpathSync(resolve(workspaceRoot));
  const directory = join(root, IMPROVEMENT_SNAPSHOT_DIR, snapshot.client_id);
  // The nearest directory that exists decides where the new ones land, so a link out of the
  // workspace is refused before anything is created behind it.
  let existing = directory;
  while (!existsSync(existing)) existing = resolve(existing, "..");
  const real = realpathSync(existing);
  if (real !== root && !isInside(root, real))
    refuse(`${IMPROVEMENT_SNAPSHOT_DIR}/${snapshot.client_id} leads out of the workspace`);
  mkdirSync(directory, { recursive: true });
  const name = `${snapshot.integrity.payload_digest}.json`;
  writeAtomic(join(directory, name), fileText(snapshot));
  return `${IMPROVEMENT_SNAPSHOT_DIR}/${snapshot.client_id}/${name}`;
}

/** The text of one regular file: what is judged and what is read are the same open file. */
function snapshotText(path: string, shown: string): string {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return refuse(`${shown} does not exist`);
  }
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) refuse(`${shown} does not exist`);
    if (stat.size > MAX_FILE_BYTES) refuse(`${shown} is too large to be one`);
    return readFileSync(descriptor, "utf-8");
  } finally {
    closeSync(descriptor);
  }
}

function readSnapshotFile(path: string, shown: string): ImprovementSnapshot {
  const text = snapshotText(path, shown);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's message quotes the file; the path is enough.
    refuse(`${shown} is not valid JSON`);
  }
  assertImprovementSnapshot(value);
  return value;
}

/** A repository-relative file that stays inside the workspace, links followed. */
export function readImprovementSnapshot(
  file: string,
  workspaceRoot: string = process.cwd(),
): ImprovementSnapshot {
  const shown = JSON.stringify(file);
  const root = realpathSync(resolve(workspaceRoot));
  const path = resolve(root, file);
  if (isAbsolute(file) || !isInside(root, path))
    refuse(`${shown} must be a path inside the repository`);
  // The file a link leads to is the one checked, and the one read.
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    return refuse(`${shown} does not exist`);
  }
  if (!isInside(root, real)) refuse(`${shown} leads out of the repository`);
  return readSnapshotFile(real, shown);
}

/** The bare host a proposal's `site` is compared with, or undefined when the value names none. */
export function siteHostOf(siteUrl: string | undefined): string | undefined {
  const value = siteUrl?.trim();
  if (!value) return undefined;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`).hostname
      .replace(/^www\./, "")
      .toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * The snapshot a new build starts with, checked before anything is paid for. A resumed build is
 * never held to the age or the contract again: its proposals were admitted when it started.
 */
export function admitImprovementSnapshot(options: {
  file: string;
  clientId: string;
  /** `seo_contract.site_url` of the specification being built. */
  siteUrl: string | undefined;
  now: Date;
  workspaceRoot?: string;
}): ImprovementSnapshot {
  const snapshot = readImprovementSnapshot(options.file, options.workspaceRoot);
  const again = "import the proposals again (npm run improvements:import)";
  if (snapshot.client_id !== options.clientId)
    refuse(`it holds proposals of client ${snapshot.client_id}, not ${options.clientId}`);
  if (snapshot.contract_digest !== BOT_INTEROP_CONTRACT_DIGEST)
    refuse(
      `it was imported under bot-interop contract ${snapshot.contract_digest.slice(0, 12)}, and this build has ${BOT_INTEROP_CONTRACT_DIGEST.slice(0, 12)}; ${again}`,
    );
  const age = options.now.getTime() - Date.parse(snapshot.listed_at);
  if (age > IMPROVEMENT_SNAPSHOT_MAX_AGE_DAYS * DAY_MS)
    refuse(
      `it was listed ${Math.floor(age / DAY_MS)} days ago, and ${IMPROVEMENT_SNAPSHOT_MAX_AGE_DAYS} is the most; ${again}`,
    );
  if (age < -CLOCK_SKEW_MS) refuse(`it was listed in the future (${snapshot.listed_at}); ${again}`);
  const site = snapshotSite(snapshot);
  const built = siteHostOf(options.siteUrl);
  if (site !== built)
    refuse(
      `its proposals are for ${site}, and this specification builds ${built ?? "a site it does not name (seo_contract.site_url)"}. SEO-Bot measures a proposal only on its own site, so this release would never be measured for them`,
    );
  return snapshot;
}

/** Stores the build's own copy; every resume reads that one. */
export function keepImprovementSnapshot(rootDir: string, snapshot: ImprovementSnapshot): void {
  mkdirSync(rootDir, { recursive: true });
  writeAtomic(join(rootDir, IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE), fileText(snapshot));
}

/**
 * The snapshot a build was started with, from its evidence root. A build keeps the proposals it
 * started with: another file, or one for a build that had none, is refused, and so is a copy that
 * is missing or was changed. Going on without them would release the site and record nothing.
 */
export function resumeImprovementSnapshot(options: {
  buildId: string;
  rootDir: string;
  recorded: ImprovementSnapshotRecord | undefined;
  /** `--improvements` of the resumed run, when repeated. */
  requested: string | undefined;
  workspaceRoot?: string;
}): ImprovementSnapshot | undefined {
  const { buildId, recorded, requested } = options;
  const refused = (code: "RESUME_INPUT_CHANGED" | "RESUME_STATE_MISSING", reason: string) =>
    new BuildError(code, `Cannot resume ${buildId}: ${reason}`);
  const repeated = requested
    ? readImprovementSnapshot(requested, options.workspaceRoot).integrity.payload_digest
    : undefined;
  if (!recorded) {
    if (repeated)
      throw refused(
        "RESUME_INPUT_CHANGED",
        "it was started without --improvements; start a new build to release them",
      );
    return undefined;
  }
  if (repeated && repeated !== recorded.digest)
    throw refused(
      "RESUME_INPUT_CHANGED",
      `it was started with ${recorded.path}, and --improvements names other proposals; start a new build to release those`,
    );
  const path = join(options.rootDir, IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE);
  let stored: ImprovementSnapshot;
  try {
    stored = readSnapshotFile(path, path);
  } catch (error) {
    throw refused(
      "RESUME_STATE_MISSING",
      `its copy of the improvement proposals cannot be used (${(error as Error).message}); restore it from ${recorded.path} or start a new build`,
    );
  }
  if (stored.integrity.payload_digest !== recorded.digest)
    throw refused(
      "RESUME_STATE_MISSING",
      `${path} is not the proposal list the build was started with; restore it from ${recorded.path} or start a new build`,
    );
  return stored;
}
