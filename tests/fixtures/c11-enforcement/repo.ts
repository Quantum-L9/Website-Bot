// L9_META: layer=test, role=c11_enforcement_fixture, status=active, version=1.0.0
//
// Campaign 11 L7: a disposable copy of the repository slice the compiler-only
// guards read (semantic inputs, templates, realized output and its evidence,
// the pinned assets and SEO-Bot content, and the campaign pin). Negative
// witnesses mutate the copy one attack at a time; the real tree is never touched.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse, stringify } from "yaml";

export const ROOT = process.cwd();

/** The slice of the repository the compiler-only guards read. */
export const SLICE = [
  "semantic",
  "templates",
  "realized",
  "inputs/quantum_ai_partners/assets",
  "fixtures/replay-qap/seo-bot",
  "docs/campaigns/campaign-11-sce-gdr-02/CAMPAIGN.yaml",
] as const;

export const QAP = "realized/sce-gdr-01/quantumaipartners_com";
export const QAP_RESULT = `${QAP}.compile-result.yaml`;
export const QAP_REQUEST = "semantic/sce-gdr-01/quantumaipartners_com.compile-request.yaml";

export interface RepoCopy {
  root: string;
  path(rel: string): string;
  read(rel: string): string;
  write(rel: string, text: string | Buffer): void;
  editYaml(rel: string, edit: (doc: Record<string, unknown>) => void): void;
  dispose(): void;
}

/** A disposable copy of the guarded slice, plus `extra` files written into it. */
export function repoCopy(extra: Record<string, string> = {}): RepoCopy {
  const root = mkdtempSync(join(tmpdir(), "c11-enforcement-"));
  for (const rel of SLICE) {
    const from = join(ROOT, rel);
    if (!existsSync(from)) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    cpSync(from, join(root, rel), { recursive: true });
  }
  const copy: RepoCopy = {
    root,
    path: (rel) => join(root, rel),
    read: (rel) => readFileSync(join(root, rel), "utf8"),
    write: (rel, text) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    },
    editYaml: (rel, edit) => {
      const doc = parse(readFileSync(join(root, rel), "utf8")) as Record<string, unknown>;
      edit(doc);
      writeFileSync(join(root, rel), stringify(doc));
    },
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
  for (const [rel, text] of Object.entries(extra)) copy.write(rel, text);
  return copy;
}

/** Run `check` on a fresh copy after `mutate`, and always dispose of the copy. */
export function withCopy<T>(mutate: (copy: RepoCopy) => void, check: (copy: RepoCopy) => T): T {
  const copy = repoCopy();
  try {
    mutate(copy);
    return check(copy);
  } finally {
    copy.dispose();
  }
}

/** Whether L6 6c's compiler realization stage exists yet (seam-design.md sections 7-9). */
export const COMPILER_STAGE = "src/stages/CompilerRealizationStage.ts";
export const compilerStagePresent = (): boolean => existsSync(join(ROOT, COMPILER_STAGE));

/**
 * Options for a witness that needs L6 6c's stage. Until the stage exists the
 * witness is reported NOT_RUN with its contract (never a silent skip). Once the
 * stage exists the option is empty, the witness runs, and its body fails until
 * it is pointed at the real stage.
 */
export function needsCompilerStage(contract: string): { skip?: string } {
  return compilerStagePresent()
    ? {}
    : { skip: `NOT_RUN: awaiting L6 6c ${COMPILER_STAGE} (contract: ${contract})` };
}

/** The body of a 6c witness once the stage exists: it must be pointed at the stage. */
export function pointAtCompilerStage(obligation: string): never {
  throw new Error(
    `${obligation}: ${COMPILER_STAGE} now exists; point this witness at the real stage (L7 rule: tests written against the contract are rebound when 6c lands)`,
  );
}
