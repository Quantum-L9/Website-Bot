// L9_META: layer=test, role=judge_enforcement, status=active, version=1.0.0
//
// ADR-0021: one setting, two values. advisory is the default; the deprecated
// blind-judge waiver maps to advisory and records its reason; an invalid or
// contradicting configuration is an error, never a silent default.

import assert from "node:assert/strict";
import test from "node:test";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  DEPRECATED_BLIND_JUDGE_WAIVER_ENV,
  JUDGE_ENFORCEMENT_ENV,
  judgeEnforcement,
} from "../../src/validation/judge-enforcement.js";

test("advisory is the default", () => {
  assert.deepEqual(judgeEnforcement({}), {
    mode: "advisory",
    source: "default",
    env_name: JUDGE_ENFORCEMENT_ENV,
  });
});

test("each value is read as written", () => {
  for (const mode of ["advisory", "blocking"] as const)
    assert.equal(judgeEnforcement({ [JUDGE_ENFORCEMENT_ENV]: ` ${mode} ` }).mode, mode);
});

test("the deprecated waiver maps to advisory and records its reason and deprecation", () => {
  const value = judgeEnforcement({ [DEPRECATED_BLIND_JUDGE_WAIVER_ENV]: "pilot launch" });
  assert.equal(value.mode, "advisory");
  assert.equal(value.source, "deprecated_waiver");
  assert.equal(value.reason, "pilot launch");
  assert.match(value.deprecation ?? "", /deprecated; set WEBSITE_BOT_JUDGE_ENFORCEMENT=advisory/);
});

test("an invalid value and a contradicting pair are configuration errors", () => {
  for (const env of [
    { [JUDGE_ENFORCEMENT_ENV]: "warn" },
    { [JUDGE_ENFORCEMENT_ENV]: "blocking", [DEPRECATED_BLIND_JUDGE_WAIVER_ENV]: "x" },
    { [JUDGE_ENFORCEMENT_ENV]: "advisory", [DEPRECATED_BLIND_JUDGE_WAIVER_ENV]: "x" },
  ])
    assert.throws(
      () => judgeEnforcement(env),
      (error: unknown) => error instanceof BuildError && error.code === "VALIDATION_FAILED",
    );
});
