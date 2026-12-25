// L9_META: layer=campaign, role=recorded_calls, status=active, version=1.0.0
/**
 * Replies a campaign has paid for (ADR-0028). A judge's reply is kept under the digest of exactly
 * what it was asked: the instruction, the prompt, the trial with the side the candidate stood on, the
 * two compiled sites it compared and the model that answered.
 * A campaign stopped half way through its trials asks only for the ones it does not have, and a
 * replay asks for none. A failed call is not kept, and neither is a reply that holds no verdict (cut
 * off, not JSON): both are asked for again when the campaign is resumed.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { JudgeDeps } from "../validation/blind-judge.js";

const RECORD_SCHEMA = "website-bot.recorded-judge-reply/v1" as const;

type Judge = Awaited<ReturnType<JudgeDeps["loadJudge"]>>;

interface RecordedReply {
  schema: typeof RECORD_SCHEMA;
  key: string;
  trial: string;
  subjects: readonly string[];
  reply: string;
}

/**
 * `judge`, answering from `dir` what it was asked before. `subjects` are the digests of the two
 * sites compared, candidate first: a changed build is a new question.
 */
export function recordedJudge(
  dir: string,
  judge: Judge,
  subjects: readonly string[],
  holdsVerdict: (reply: string) => boolean = () => true,
  evaluator = "",
): Judge {
  return {
    async judge(instruction, userPrompt, images, trial = "", expectedOutputTokens) {
      const key = createHash("sha256")
        .update(
          JSON.stringify([instruction, userPrompt, trial, subjects, images.length, evaluator]),
        )
        .digest("hex");
      const path = join(dir, `${key}.json`);
      if (existsSync(path)) {
        const record = JSON.parse(readFileSync(path, "utf8")) as RecordedReply;
        if (record.schema !== RECORD_SCHEMA || record.key !== key)
          throw new Error(`${path} is not the recorded reply it is named for`);
        if (holdsVerdict(record.reply)) return record.reply;
      }
      const reply = await judge.judge(instruction, userPrompt, images, trial, expectedOutputTokens);
      if (!holdsVerdict(reply)) return reply;
      mkdirSync(dir, { recursive: true });
      const record: RecordedReply = { schema: RECORD_SCHEMA, key, trial, subjects, reply };
      const partial = `${path}.partial`;
      writeFileSync(partial, `${JSON.stringify(record, null, 2)}\n`, "utf8");
      renameSync(partial, path);
      return reply;
    },
  };
}
