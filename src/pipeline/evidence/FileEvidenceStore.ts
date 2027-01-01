// L9_META: layer=pipeline, role=file_evidence_store, status=active, version=2.1.0

import { randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type SeoBotRegistrationAck,
  validateSeoBotRegistrationAck,
} from "../../contracts/SeoBotRegistrationAck.js";
import {
  assertWebsiteFactoryHandoffV3,
  type WebsiteFactoryHandoffV3,
} from "../../contracts/WebsiteFactoryHandoffV3.js";
import type { ExecutionMode } from "../BuildContext.js";
import { type StageCheckpoint, validateStageCheckpoint } from "../StageCheckpoint.js";
import { type AssemblyManifest, validateAssemblyManifest } from "./AssemblyManifest.js";
import { type BuildProof, validateBuildProof } from "./BuildProof.js";
import { type DeploymentEvidence, validateDeploymentEvidence } from "./DeploymentEvidence.js";
import { canonicalJson, sha256File } from "./EvidenceCanonicalizer.js";
import { validateReleaseEvidenceChain } from "./EvidenceChainValidator.js";
import {
  decodeCheckpoint,
  decodeEvidenceArtifact,
  decodeIndex,
  encodeCheckpoint,
  encodeEvidenceArtifact,
  encodeIndex,
} from "./EvidenceCodec.js";
import { type EvidenceIndex, validateEvidenceIndex } from "./EvidenceIndex.js";
import {
  transitionRunConverged as convergeIndex,
  derivedChainStatus,
  transitionStageFailed as failIndex,
  transitionStageSucceeded as succeedIndex,
} from "./EvidenceLifecycle.js";
import type { EvidenceKind, EvidenceRecord, EvidenceReference } from "./EvidenceReference.js";
import { recordToReference } from "./EvidenceReference.js";
import type { EvidenceStore } from "./EvidenceStore.js";
import { type ImageAssetManifest, validateImageAssetManifest } from "./ImageAssetManifest.js";
import { type ImageAssetPlan, validateImageAssetPlan } from "./ImageAssetPlan.js";
import { type PublicationEvidence, validatePublicationEvidence } from "./PublicationEvidence.js";
import { type RealizationEvidence, validateRealizationEvidence } from "./RealizationEvidence.js";
import { type ReleaseReceipt, validateReleaseReceipt } from "./ReleaseReceipt.js";
import { type SourceSiteManifest, validateSourceSiteManifest } from "./SourceSiteManifest.js";
import { type StageFailureEvidence, validateStageFailureEvidence } from "./StageFailureEvidence.js";
import type {
  EvidenceChainValidation,
  LoadReleaseBundleOptions,
  StoredEvidence,
  ValidatedReleaseBundle,
} from "./ValidatedReleaseBundle.js";
import { type VisualQaEvidence, validateVisualQaEvidence } from "./VisualQaEvidence.js";

export interface FileEvidenceStoreOptions {
  evidenceRoot?: string;
  rootDir?: string;
  clientId: string;
  buildId: string;
  mode: ExecutionMode;
  now?: () => Date;
}

const FILES: Record<Exclude<EvidenceKind, "failure">, string> = {
  assembly: "assembly-manifest.json",
  build: "build-proof.json",
  publication: "publication-evidence.json",
  deployment: "deployment-evidence.json",
  release: "release-receipt.json",
  handoff: "handoff-v3.json",
  registration_ack: "seo-bot-registration-ack.json",
  source_site: "source-site-manifest.json",
  image_plan: "image-asset-plan.json",
  image_assets: "image-asset-manifest.json",
  visual_qa: "visual-qa-report.json",
  realization: "realization-evidence.json",
};

const SCHEMAS: Record<EvidenceKind, string> = {
  assembly: "website-bot.assembly-manifest/v2",
  build: "website-bot.build-proof/v2",
  publication: "website-bot.publication-evidence/v2",
  deployment: "website-bot.deployment-evidence/v2",
  release: "website-bot.release-receipt/v2",
  handoff: "l9.website-factory.handoff/3.0",
  registration_ack: "seo-bot.website-factory-registration-ack/v1",
  source_site: "website-bot.source-site-manifest/v1",
  image_plan: "website-bot.image-asset-plan/v1",
  image_assets: "website-bot.image-asset-manifest/v1",
  visual_qa: "website-bot.visual-qa-evidence/v1",
  realization: "website-bot.realization-evidence/v1",
  failure: "website-bot.stage-failure/v2",
};

const LOCK_NAME = ".evidence-index.lock";

/**
 * Locks older than this with no readable holder are abandoned: a writer killed after it created the
 * lock and before it wrote its pid. takeLock leaves one only where there are no hard links.
 */
const ORPHAN_LOCK_MS = 30_000;

/** What link(2) answers on a file system without hard links, such as exFAT. */
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"]);

/** The index locks this process holds now. */
const heldLocks = new Set<string>();

/**
 * Create the lock with this process's pid and host already in it, or throw EEXIST. The file is
 * written under a name of its own and then linked, so a writer killed at any moment leaves either no
 * lock or one that names it. An empty lock names nobody, and a resume cannot tell it from a writer
 * that is about to write its pid. Without hard links the lock is created first and filled second.
 * The pid stays the first line: that is all an older version reads.
 */
function takeLock(lockPath: string): void {
  const own = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
  const holder = `${process.pid}\n${hostname()}\n`;
  const create = { encoding: "utf-8", flag: "wx", mode: 0o600 } as const;
  try {
    writeFileSync(own, holder, create);
    try {
      linkSync(own, lockPath);
    } catch (error) {
      if (!NO_HARD_LINKS.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      writeFileSync(lockPath, holder, create);
    }
    heldLocks.add(lockPath);
  } finally {
    rmSync(own, { force: true });
  }
}

/**
 * Remove the index lock when its holder is gone: the recorded pid is not a
 * live process, or is this process's own on this host although it holds no
 * such lock (a killed run had the same pid, as in a restarted container), or
 * no pid was written and the lock is older than ORPHAN_LOCK_MS. A lock held by
 * a live process of this host is never broken, nor one with this process's pid
 * and another host name: two containers can both run as process 1.
 */
function breakStaleLock(lockPath: string): boolean {
  let holder: number | undefined;
  let host: string | undefined;
  let ageMs: number;
  try {
    const lines = readFileSync(lockPath, "utf-8").split("\n");
    const recorded = Number.parseInt(lines[0], 10);
    host = lines[1];
    holder = Number.isInteger(recorded) && recorded > 0 ? recorded : undefined;
    ageMs = Date.now() - statSync(lockPath).mtimeMs;
  } catch {
    return false;
  }
  let alive = false;
  if (holder === process.pid) {
    alive = heldLocks.has(lockPath) || host !== hostname();
  } else if (holder !== undefined) {
    try {
      process.kill(holder, 0);
      alive = true;
    } catch (error) {
      alive = (error as NodeJS.ErrnoException).code === "EPERM";
    }
  }
  if (alive || (holder === undefined && ageMs < ORPHAN_LOCK_MS)) return false;
  rmSync(lockPath, { force: true });
  return true;
}

/** Remove what a writer killed inside takeLock left of its own file; a live one removes it at once. */
function removeAbandonedLockFiles(rootDir: string): void {
  for (const name of readdirSync(rootDir)) {
    if (!name.startsWith(`${LOCK_NAME}.`) || !name.endsWith(".tmp")) continue;
    const path = join(rootDir, name);
    const written = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    if (written !== undefined && Date.now() - written > ORPHAN_LOCK_MS)
      rmSync(path, { force: true });
  }
}

/** Immutable, content-addressed copy of one written record (see snapshotRevision). */
function revisionPath(kind: EvidenceKind, sha256: string): string {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("revision digest is invalid");
  return `revisions/${kind}/${sha256}.json`;
}

function safeStage(stage: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(stage)) throw new Error(`unsafe stage name: ${stage}`);
  return stage;
}

export class FileEvidenceStore implements EvidenceStore {
  readonly rootDir: string;
  private readonly indexPath: string;
  private readonly now: () => Date;

  constructor(private readonly options: FileEvidenceStoreOptions) {
    this.rootDir = resolve(
      options.rootDir ??
        join(options.evidenceRoot ?? join("build", "evidence"), options.clientId, options.buildId),
    );
    this.indexPath = join(this.rootDir, "evidence-index.json");
    this.now = options.now ?? (() => new Date());
  }

  async initialize(): Promise<EvidenceIndex> {
    mkdirSync(this.rootDir, { recursive: true });
    removeAbandonedLockFiles(this.rootDir);
    if (existsSync(this.indexPath)) {
      const index = await this.readIndex();
      this.assertIdentity(index);
      return index;
    }
    const timestamp = this.now().toISOString();
    const index: EvidenceIndex = {
      schema: "website-bot.evidence-index/v2",
      build_id: this.options.buildId,
      client_id: this.options.clientId,
      mode: this.options.mode,
      revision: 1,
      artifacts: {},
      failure_history: [],
      chain_status: "empty",
      created_at: timestamp,
      updated_at: timestamp,
    };
    this.atomicJson(this.indexPath, encodeIndex(index));
    return index;
  }

  async readIndex(): Promise<EvidenceIndex> {
    if (!existsSync(this.indexPath)) return this.initialize();
    const value = decodeIndex(JSON.parse(readFileSync(this.indexPath, "utf-8")) as unknown);
    validateEvidenceIndex(value);
    this.assertIdentity(value);
    return value;
  }

  async rebuildIndex(): Promise<EvidenceIndex> {
    const existing = existsSync(this.indexPath) ? await this.readIndex() : await this.initialize();
    const artifacts: EvidenceIndex["artifacts"] = {};

    for (const [kind, relativePath] of Object.entries(FILES) as Array<
      [Exclude<EvidenceKind, "failure">, string]
    >) {
      const path = join(this.rootDir, relativePath);
      if (!existsSync(path)) continue;
      const persisted = JSON.parse(readFileSync(path, "utf-8")) as unknown;
      const value = decodeEvidenceArtifact<Record<string, unknown>>(kind, persisted);
      this.validateByKind(kind, value);
      artifacts[kind] = this.recordFor(kind, relativePath, value, existing.updated_at);
    }

    const failureHistory: EvidenceRecord[] = [];
    const failuresDir = join(this.rootDir, "failures");
    if (existsSync(failuresDir)) {
      for (const name of readdirSync(failuresDir)
        .filter((name) => name.endsWith(".json") && name !== "active.json")
        .sort()) {
        const relativePath = `failures/${name}`;
        const persisted = JSON.parse(readFileSync(join(failuresDir, name), "utf-8")) as unknown;
        const value = decodeEvidenceArtifact<StageFailureEvidence>("failure", persisted);
        validateStageFailureEvidence(value);
        failureHistory.push(this.recordFor("failure", relativePath, value, existing.updated_at));
      }
    }
    const activeFailurePath = join(failuresDir, "active.json");
    if (existsSync(activeFailurePath)) {
      const value = decodeEvidenceArtifact<StageFailureEvidence>(
        "failure",
        JSON.parse(readFileSync(activeFailurePath, "utf-8")) as unknown,
      );
      validateStageFailureEvidence(value);
      artifacts.failure = this.recordFor(
        "failure",
        "failures/active.json",
        value,
        existing.updated_at,
      );
    }

    const index: EvidenceIndex = {
      ...existing,
      revision: existing.revision + 1,
      artifacts,
      failure_history: failureHistory,
      chain_status: artifacts.failure
        ? "failed"
        : derivedChainStatus({ ...existing, artifacts, failure_history: failureHistory }),
      updated_at: this.now().toISOString(),
    };
    this.atomicJson(this.indexPath, encodeIndex(index));
    return index;
  }

  async repairIndex(): Promise<EvidenceIndex> {
    return this.rebuildIndex();
  }

  async transitionStageSucceeded(stage: string): Promise<EvidenceIndex> {
    return this.withIndexLock(async () => {
      const current = await this.readIndex();
      const next = succeedIndex(current, stage, this.now().toISOString());
      if (!next.artifacts.failure)
        rmSync(join(this.rootDir, "failures", "active.json"), { force: true });
      this.atomicJson(this.indexPath, encodeIndex(next));
      return next;
    });
  }

  async transitionStageFailed(stage: string, failure: EvidenceRecord): Promise<EvidenceIndex> {
    return this.withIndexLock(async () => {
      const current = await this.readIndex();
      const next = failIndex(current, stage, failure, this.now().toISOString());
      this.atomicJson(this.indexPath, encodeIndex(next));
      return next;
    });
  }

  async transitionRunConverged(): Promise<EvidenceIndex> {
    return this.withIndexLock(async () => {
      const current = await this.readIndex();
      const next = convergeIndex(current, this.now().toISOString());
      this.atomicJson(this.indexPath, encodeIndex(next));
      return next;
    });
  }

  async validateChain(mode = this.options.mode): Promise<EvidenceChainValidation> {
    const assembly = await this.readAssembly();
    const receipt = await this.readReleaseReceipt();
    if (!assembly || !receipt) {
      return {
        valid: false,
        mode,
        checkedAt: this.now().toISOString(),
        gates: [],
        identities: {},
        errors: ["assembly manifest and release receipt are required"],
      };
    }
    return validateReleaseEvidenceChain({
      mode,
      assembly,
      build: await this.readBuild(),
      publication: await this.readPublication(),
      deployment: await this.readDeployment(),
      receipt,
      checkedAt: this.now().toISOString(),
    });
  }

  async referenceFor(kind: EvidenceKind): Promise<EvidenceReference | undefined> {
    const record = (await this.readIndex()).artifacts[kind];
    return record ? recordToReference(record) : undefined;
  }

  /**
   * True when the referenced bytes are still provable on disk. A reference to
   * the current record of its kind must match the live file; a reference to
   * an earlier record of a kind a later stage rewrote (assembly after the
   * build, image_assets after generation, release after finalization) is
   * proven by the immutable revision snapshot written beside it. The live
   * file is never accepted on the strength of a snapshot, so an edit to it
   * still fails verification.
   */
  async verifyReference(reference: EvidenceReference): Promise<boolean> {
    try {
      const path = this.safeResolve(reference.relative_path);
      if (existsSync(path) && sha256File(path) === reference.sha256) return true;
      if (reference.kind === "failure" || FILES[reference.kind] !== reference.relative_path)
        return false;
      const current = (await this.readIndex()).artifacts[reference.kind];
      if (!current || current.sha256 === reference.sha256) return false;
      const snapshot = this.safeResolve(revisionPath(reference.kind, reference.sha256));
      return existsSync(snapshot) && sha256File(snapshot) === reference.sha256;
    } catch {
      return false;
    }
  }

  async writeAssembly(value: AssemblyManifest): Promise<EvidenceRecord> {
    validateAssemblyManifest(value);
    return this.write("assembly", value);
  }
  async readAssembly(): Promise<StoredEvidence<AssemblyManifest> | undefined> {
    return this.read("assembly", validateAssemblyManifest);
  }
  async writeBuild(value: BuildProof): Promise<EvidenceRecord> {
    validateBuildProof(value);
    return this.write("build", value);
  }
  async readBuild(): Promise<StoredEvidence<BuildProof> | undefined> {
    return this.read("build", validateBuildProof);
  }
  async writePublication(value: PublicationEvidence): Promise<EvidenceRecord> {
    validatePublicationEvidence(value);
    return this.write("publication", value);
  }
  async readPublication(): Promise<StoredEvidence<PublicationEvidence> | undefined> {
    return this.read("publication", validatePublicationEvidence);
  }
  async writeDeployment(value: DeploymentEvidence): Promise<EvidenceRecord> {
    validateDeploymentEvidence(value);
    return this.write("deployment", value);
  }
  async readDeployment(): Promise<StoredEvidence<DeploymentEvidence> | undefined> {
    return this.read("deployment", validateDeploymentEvidence);
  }
  async writeReleaseReceipt(value: ReleaseReceipt): Promise<EvidenceRecord> {
    validateReleaseReceipt(value);
    return this.write("release", value);
  }
  async readReleaseReceipt(): Promise<StoredEvidence<ReleaseReceipt> | undefined> {
    return this.read("release", validateReleaseReceipt);
  }
  async writeHandoff(value: WebsiteFactoryHandoffV3): Promise<EvidenceRecord> {
    assertWebsiteFactoryHandoffV3(value);
    return this.write("handoff", value);
  }
  async readHandoff(): Promise<WebsiteFactoryHandoffV3 | undefined> {
    const stored = await this.readRaw<WebsiteFactoryHandoffV3>("handoff");
    if (!stored) return undefined;
    assertWebsiteFactoryHandoffV3(stored.value);
    return stored.value;
  }
  async writeRegistrationAck(value: SeoBotRegistrationAck): Promise<EvidenceRecord> {
    validateSeoBotRegistrationAck(value);
    return this.write("registration_ack", value);
  }
  async readRegistrationAck(): Promise<SeoBotRegistrationAck | undefined> {
    const stored = await this.readRaw<SeoBotRegistrationAck>("registration_ack");
    if (!stored) return undefined;
    validateSeoBotRegistrationAck(stored.value);
    return stored.value;
  }
  async retireRegistrationAck(): Promise<void> {
    await this.withIndexLock(async () => {
      const index = await this.readIndex();
      if (!index.artifacts.registration_ack) return;
      delete index.artifacts.registration_ack;
      index.revision += 1;
      index.chain_status = derivedChainStatus(index);
      index.updated_at = this.now().toISOString();
      this.atomicJson(this.indexPath, encodeIndex(index));
      // The write-once snapshot under revisions/ keeps what SEO-Bot answered.
      rmSync(join(this.rootDir, FILES.registration_ack), { force: true });
    });
  }
  async writeSourceSite(value: SourceSiteManifest): Promise<EvidenceRecord> {
    validateSourceSiteManifest(value);
    return this.write("source_site", value);
  }
  async readSourceSite(): Promise<StoredEvidence<SourceSiteManifest> | undefined> {
    return this.read("source_site", validateSourceSiteManifest);
  }
  async writeImagePlan(value: ImageAssetPlan): Promise<EvidenceRecord> {
    validateImageAssetPlan(value);
    return this.write("image_plan", value);
  }
  async readImagePlan(): Promise<StoredEvidence<ImageAssetPlan> | undefined> {
    return this.read("image_plan", validateImageAssetPlan);
  }
  async writeImageAssets(value: ImageAssetManifest): Promise<EvidenceRecord> {
    validateImageAssetManifest(value);
    return this.write("image_assets", value);
  }
  async readImageAssets(): Promise<StoredEvidence<ImageAssetManifest> | undefined> {
    return this.read("image_assets", validateImageAssetManifest);
  }
  async writeVisualQa(value: VisualQaEvidence): Promise<EvidenceRecord> {
    validateVisualQaEvidence(value);
    return this.write("visual_qa", value);
  }
  async readVisualQa(): Promise<StoredEvidence<VisualQaEvidence> | undefined> {
    return this.read("visual_qa", validateVisualQaEvidence);
  }
  async writeRealization(value: RealizationEvidence): Promise<EvidenceRecord> {
    validateRealizationEvidence(value);
    return this.write("realization", value);
  }
  async readRealization(): Promise<StoredEvidence<RealizationEvidence> | undefined> {
    return this.read("realization", validateRealizationEvidence);
  }
  async writeFailure(value: StageFailureEvidence): Promise<EvidenceRecord> {
    validateStageFailureEvidence(value);
    await this.initialize();
    return this.withIndexLock(async () => {
      const timestamp = value.failedAt.replace(/[^0-9TZ]/g, "");
      const relativePath = `failures/${safeStage(value.stage)}-${value.attempt}-${timestamp}.json`;
      const persisted = encodeEvidenceArtifact("failure", value);
      this.atomicJson(join(this.rootDir, relativePath), persisted);
      this.atomicJson(join(this.rootDir, "failures", "active.json"), persisted);
      const record = this.recordFor("failure", relativePath, value, this.now().toISOString());
      const current = await this.readIndex();
      const next = failIndex(current, value.stage, record, this.now().toISOString());
      this.atomicJson(this.indexPath, encodeIndex(next));
      return record;
    });
  }
  async readFailure(): Promise<StoredEvidence<StageFailureEvidence> | undefined> {
    return this.read("failure", validateStageFailureEvidence);
  }

  async requireBuildProof(): Promise<StoredEvidence<BuildProof>> {
    const stored = await this.readBuild();
    if (!stored) throw new Error("build proof evidence is required");
    return stored;
  }
  async requirePublicationEvidence(): Promise<StoredEvidence<PublicationEvidence>> {
    const stored = await this.readPublication();
    if (!stored) throw new Error("publication evidence is required");
    return stored;
  }
  async requireDeploymentEvidence(): Promise<StoredEvidence<DeploymentEvidence>> {
    const stored = await this.readDeployment();
    if (!stored) throw new Error("deployment evidence is required");
    return stored;
  }
  async requireSucceededReleaseReceipt(): Promise<StoredEvidence<ReleaseReceipt>> {
    const stored = await this.readReleaseReceipt();
    if (stored?.value.status !== "succeeded")
      throw new Error("succeeded release receipt evidence is required");
    return stored;
  }

  async writeCheckpoint(value: StageCheckpoint): Promise<string> {
    validateStageCheckpoint(value);
    const path = join(this.rootDir, "checkpoints", `${safeStage(value.stage)}.json`);
    this.atomicJson(path, encodeCheckpoint(value));
    return path;
  }

  async readCheckpoint(stage: string): Promise<StageCheckpoint | undefined> {
    const path = join(this.rootDir, "checkpoints", `${safeStage(stage)}.json`);
    if (!existsSync(path)) return undefined;
    const value = decodeCheckpoint(JSON.parse(readFileSync(path, "utf-8")) as unknown);
    validateStageCheckpoint(value);
    return value;
  }

  async loadValidatedReleaseBundle(
    options: LoadReleaseBundleOptions = {},
  ): Promise<ValidatedReleaseBundle> {
    const index = await this.readIndex();
    const assembly = await this.readAssembly();
    const receipt = await this.readReleaseReceipt();
    if (!assembly || !receipt)
      throw new Error("release bundle requires assembly and receipt evidence");
    const build = await this.readBuild();
    const publication = await this.readPublication();
    const deployment = await this.readDeployment();
    const validation = validateReleaseEvidenceChain({
      mode: index.mode,
      assembly,
      build,
      publication,
      deployment,
      receipt,
      checkedAt: this.now().toISOString(),
    });
    if (!validation.valid)
      throw new Error(`release evidence chain is invalid: ${validation.errors.join("; ")}`);
    if (options.requireStatus && receipt.value.status !== options.requireStatus) {
      throw new Error(
        `release receipt status ${receipt.value.status} does not satisfy ${options.requireStatus}`,
      );
    }
    if (options.requireMode && index.mode !== options.requireMode) {
      throw new Error(`evidence mode ${index.mode} does not satisfy ${options.requireMode}`);
    }
    return {
      index,
      assemblyManifest: assembly.value,
      buildProof: build?.value,
      publicationEvidence: publication?.value,
      deploymentEvidence: deployment?.value,
      releaseReceipt: receipt.value,
      validation,
      references: {
        assembly: assembly.record,
        build: build?.record,
        publication: publication?.record,
        deployment: deployment?.record,
        release: receipt.record,
      },
      assembly,
      build,
      publication,
      deployment,
      receipt,
    };
  }

  private async write(
    kind: Exclude<EvidenceKind, "failure">,
    value: object,
  ): Promise<EvidenceRecord> {
    await this.initialize();
    return this.withIndexLock(async () => {
      const relativePath = FILES[kind];
      this.atomicJson(join(this.rootDir, relativePath), encodeEvidenceArtifact(kind, value));
      const record = this.recordFor(kind, relativePath, value, this.now().toISOString());
      this.snapshotRevision(kind, relativePath, record.sha256);
      const index = await this.readIndex();
      index.artifacts[kind] = record;
      index.revision += 1;
      index.chain_status = derivedChainStatus(index);
      index.updated_at = this.now().toISOString();
      this.atomicJson(this.indexPath, encodeIndex(index));
      return record;
    });
  }

  /**
   * Keep the exact bytes of this record under `revisions/<kind>/<sha256>.json`
   * so a checkpoint that referenced it stays verifiable after a later stage
   * rewrites the kind. Content-addressed and write-once.
   */
  private snapshotRevision(kind: EvidenceKind, relativePath: string, sha256: string): void {
    const target = this.safeResolve(revisionPath(kind, sha256));
    if (existsSync(target) && sha256File(target) === sha256) return;
    mkdirSync(dirname(target), { recursive: true });
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      copyFileSync(this.safeResolve(relativePath), temporary);
      if (sha256File(temporary) !== sha256)
        throw new Error(`${kind} evidence changed while its revision was recorded`);
      renameSync(temporary, target);
      this.fsyncDirectory(dirname(target));
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  private async read<T>(
    kind: EvidenceKind,
    validate: (value: unknown) => asserts value is T,
  ): Promise<StoredEvidence<T> | undefined> {
    const stored = await this.readRaw<T>(kind);
    if (!stored) return undefined;
    validate(stored.value);
    return stored;
  }

  private async readRaw<T>(kind: EvidenceKind): Promise<StoredEvidence<T> | undefined> {
    const index = await this.readIndex();
    const record = index.artifacts[kind];
    if (!record) return undefined;
    const path = this.safeResolve(record.relativePath);
    if (!existsSync(path)) throw new Error(`${kind} evidence file is missing`);
    if (sha256File(path) !== record.sha256) throw new Error(`${kind} evidence hash mismatch`);
    const persisted = JSON.parse(readFileSync(path, "utf-8")) as unknown;
    return { value: decodeEvidenceArtifact<T>(kind, persisted), record };
  }

  private recordFor(
    kind: EvidenceKind,
    relativePath: string,
    value: object,
    writtenAt: string,
  ): EvidenceRecord {
    const path = this.safeResolve(relativePath);
    const rawSchema = (value as Record<string, unknown>).schema;
    const schema = typeof rawSchema === "string" ? rawSchema : SCHEMAS[kind];
    return {
      kind,
      schema,
      logicalId: this.logicalId(kind, value),
      relativePath,
      sha256: sha256File(path),
      writtenAt,
    };
  }

  private logicalId(kind: EvidenceKind, value: object): string {
    const record = value as Record<string, unknown>;
    // Kind-specific IDs first. DeploymentEvidence also carries publicationId; using
    // the generic fallback order made deployment share publication's logical_id and
    // tripped UNIQUE(evidence_artifacts.logical_id).
    if (
      kind === "deployment" &&
      typeof record.deploymentEvidenceId === "string" &&
      record.deploymentEvidenceId
    ) {
      return record.deploymentEvidenceId;
    }
    if (
      kind === "publication" &&
      typeof record.publicationId === "string" &&
      record.publicationId
    ) {
      return record.publicationId;
    }
    if (kind === "build" && typeof record.proofId === "string" && record.proofId) {
      return record.proofId;
    }
    if (kind === "release" && typeof record.receipt_id === "string" && record.receipt_id) {
      return record.receipt_id;
    }
    if (kind === "handoff" && typeof record.contract_id === "string" && record.contract_id) {
      return record.contract_id;
    }
    return String(
      record.proofId ??
        record.publicationId ??
        record.deploymentEvidenceId ??
        record.receipt_id ??
        record.contract_id ??
        `${this.options.buildId}:${kind}`,
    );
  }

  private validateByKind(kind: EvidenceKind, value: unknown): void {
    switch (kind) {
      case "assembly":
        validateAssemblyManifest(value);
        break;
      case "build":
        validateBuildProof(value);
        break;
      case "publication":
        validatePublicationEvidence(value);
        break;
      case "deployment":
        validateDeploymentEvidence(value);
        break;
      case "release":
        validateReleaseReceipt(value);
        break;
      case "handoff":
        assertWebsiteFactoryHandoffV3(value as WebsiteFactoryHandoffV3);
        break;
      case "registration_ack":
        validateSeoBotRegistrationAck(value);
        break;
      case "source_site":
        validateSourceSiteManifest(value);
        break;
      case "image_plan":
        validateImageAssetPlan(value);
        break;
      case "image_assets":
        validateImageAssetManifest(value);
        break;
      case "visual_qa":
        validateVisualQaEvidence(value);
        break;
      case "realization":
        validateRealizationEvidence(value);
        break;
      case "failure":
        validateStageFailureEvidence(value);
        break;
    }
  }

  private assertIdentity(index: EvidenceIndex): void {
    if (
      index.client_id !== this.options.clientId ||
      index.build_id !== this.options.buildId ||
      index.mode !== this.options.mode
    ) {
      throw new Error("evidence root identity does not match current run");
    }
  }

  private safeResolve(relativePath: string): string {
    const path = resolve(this.rootDir, relativePath);
    if (path !== this.rootDir && !path.startsWith(`${this.rootDir}/`))
      throw new Error("evidence path escapes root");
    return path;
  }

  private atomicJson(path: string, value: unknown): void {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    const stable = JSON.parse(canonicalJson(value)) as unknown;
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify(stable, null, 2)}\n`, "utf-8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(temporary, path);
      this.fsyncDirectory(dirname(path));
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  private fsyncDirectory(path: string): void {
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private async withIndexLock<T>(operation: () => Promise<T>): Promise<T> {
    mkdirSync(this.rootDir, { recursive: true });
    const lockPath = join(this.rootDir, LOCK_NAME);
    const deadline = Date.now() + 5000;
    let retried = false;
    for (;;) {
      try {
        takeLock(lockPath);
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Another start took this writer's own file for an abandoned one, because the writer was
        // paused for ORPHAN_LOCK_MS before it linked it (removeAbandonedLockFiles).
        if (code === "ENOENT" && !retried) {
          retried = true;
          continue;
        }
        if (code !== "EEXIST") throw error;
        // A writer that died while holding the lock (a killed run) leaves it
        // behind; without breaking it no resume could ever write evidence.
        if (breakStaleLock(lockPath)) continue;
        if (Date.now() >= deadline) throw new Error("evidence index is locked by another writer");
        await delay(25);
      }
    }
    try {
      return await operation();
    } finally {
      heldLocks.delete(lockPath);
      rmSync(lockPath, { force: true });
    }
  }
}
