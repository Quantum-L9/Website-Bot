// L9_META: layer=pipeline, role=improvement_outcomes_evidence, status=active, version=1.0.0
//
// What became of the accepted proposals a build was started with: which the handoff named, why the
// others were not, and every answer SEO-Bot gave. Written beside the handoff evidence, for the
// operator to read. It decides nothing.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  boundedUntrustedText,
  type ImprovementResult,
  type WebsiteFactoryHandoffV3,
} from "@quantum-l9/bot-interop";

export const IMPROVEMENT_OUTCOMES_FILE = "seo-bot-improvements.json";
const SCHEMA = "website-bot.seo-bot-improvements/v1";

export interface ImprovementOutcomes {
  schema: typeof SCHEMA;
  client_id: string;
  contract_id: string;
  contract_digest: string;
  /** Proposals the handoff names. */
  sent: string[];
  /** Proposals the build was given and the handoff does not name. */
  not_sent?: { proposals: string[]; reason: string };
  warnings: string[];
  /**
   * SEO-Bot's answers to this handoff, oldest first. A repeat answers `already_stamped`, so the
   * first one says how a proposal was recorded.
   */
  answers: Array<{ answered_at: string; http_status: number; improvements: ImprovementResult[] }>;
}

const pathIn = (rootDir: string) => join(rootDir, IMPROVEMENT_OUTCOMES_FILE);

/** The record of exactly this handoff; a damaged one, or another handoff's, is no record. */
export function readImprovementOutcomes(
  rootDir: string,
  handoff: WebsiteFactoryHandoffV3,
): ImprovementOutcomes | undefined {
  if (!existsSync(pathIn(rootDir))) return undefined;
  try {
    const record = JSON.parse(readFileSync(pathIn(rootDir), "utf-8")) as ImprovementOutcomes;
    return record.schema === SCHEMA &&
      record.contract_digest === handoff.integrity.payload_digest &&
      Array.isArray(record.answers)
      ? record
      : undefined;
  } catch {
    return undefined;
  }
}

/** Creates or completes the record of this handoff, keeping the answers it already holds. */
export function writeImprovementOutcomes(
  rootDir: string,
  handoff: WebsiteFactoryHandoffV3,
  update: Partial<Pick<ImprovementOutcomes, "not_sent" | "warnings">> & {
    answer?: ImprovementOutcomes["answers"][number];
  },
): void {
  const { answer, ...known } = update;
  const existing = readImprovementOutcomes(rootDir, handoff);
  const record: ImprovementOutcomes = {
    schema: SCHEMA,
    client_id: handoff.client.id,
    contract_id: handoff.contract_id,
    contract_digest: handoff.integrity.payload_digest,
    sent: (handoff.improvement_refs ?? []).map((ref) => ref.proposal_id),
    warnings: [],
    ...(existing?.not_sent ? { not_sent: existing.not_sent } : {}),
    ...(existing?.warnings ? { warnings: existing.warnings } : {}),
    ...known,
    answers: [...(existing?.answers ?? []), ...(answer ? [answer] : [])],
  };
  const path = pathIn(rootDir);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf-8");
  renameSync(temporary, path);
}

/** SEO-Bot's words are another program's: one line, and nothing that drives a terminal. */
const oneLine = (text: string) => boundedUntrustedText(text, 300).text.replace(/\s+/g, " ").trim();

/** What the handoff's registration came to, as far as the closing lines need it. */
export interface RegistrationSummary {
  /** The run asked for registration (`--auto-register-seo-bot`). */
  requested: boolean;
  /** The recorded pending reason, when registration did not complete. */
  pending?: { class: string; http_status?: number };
}

/** What became of a proposal SEO-Bot has said nothing about. */
function withoutAnswer({ requested, pending }: RegistrationSummary): string {
  const reason = pending
    ? `${pending.class}${pending.http_status ? `, HTTP ${pending.http_status}` : ""}`
    : "";
  if (!requested)
    return "not sent: this run did not ask for SEO-Bot registration (--auto-register-seo-bot)";
  switch (pending?.class) {
    case "registration_env_missing":
      return "not sent: SEO-Bot's address or API key is not configured (registration_env_missing)";
    case "transport_error":
      return `not sent: SEO-Bot could not be reached (${reason})`;
    case "timeout":
      return `sent, but SEO-Bot did not answer in time (${reason})`;
    case "unauthorized":
    case "rate_limited":
      return `not recorded: SEO-Bot refused the registration (${reason})`;
    case "server_error":
      return `not recorded: SEO-Bot failed (${reason})`;
    case "refused":
      return `not recorded: SEO-Bot refused the handoff (${reason})`;
    case "answer_invalid":
      return `sent, but SEO-Bot's answer cannot be used (${reason})`;
    case undefined:
      return "no outcome: the registration did not complete, see the error of this run";
    default:
      return `sent, but SEO-Bot's answer does not mention it (${reason})`;
  }
}

/** The record as the command line's closing lines. */
export function describeImprovementOutcomes(
  record: ImprovementOutcomes,
  registration: RegistrationSummary,
): string[] {
  const lines = record.warnings.map((warning) => `WARNING: ${warning}`);
  if (record.not_sent)
    lines.push(
      `Improvement proposals not sent to SEO-Bot (${record.not_sent.proposals.length}): ${record.not_sent.reason}`,
    );
  const last = record.answers.at(-1);
  for (const id of record.sent) {
    const result = last?.improvements.find((answer) => answer.proposal_id === id);
    const outcome = result
      ? `${result.outcome}${result.detail ? ` (${oneLine(result.detail)})` : ""}`
      : withoutAnswer(registration);
    lines.push(`Improvement ${id}: ${outcome}`);
  }
  return lines;
}
