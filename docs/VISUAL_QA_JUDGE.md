# Visual QA judge — verdicts and their reasons

The visual judge (pre-deploy `PreDeployVisualQAStage`, post-deploy `VisualQAStage`,
both through `scripts/verify-visual-qa.mjs`) asks DeepSeek's vision model
(`src/services/llm.ts` `validateLayout`) for one strict JSON verdict per screenshot
(route × viewport). Enforcement and what the verdicts decide are ADR-0021; this page
says how each reply becomes a verdict and how the reason is recorded.

## What counts (unchanged)

- **pass**: a well-formed `"pass"` reply whose every defect is well formed and none is
  critical or major, on a captured screenshot. The run passes only when every
  screenshot is captured and passes.
- **fail**: a `"fail"` reply naming a critical defect (`critical`), or a `"pass"` or
  `"fail"` reply naming a major one (`major`).
- **inconclusive**: anything else. It can never approve a screenshot.

One rule was made explicit by Campaign 9 VQA-1: a stated critical or major defect
counts even when another defect in the same reply is malformed (no severity, an
unknown severity, no description). Before, one malformed defect discarded the whole
reply, so live replies that named major defects ended inconclusive. A malformed
defect still blocks an approval; it never erases a defect.

## Every non-pass evaluation says why

Each evaluation in the verifier report carries `reason: {code, detail}`, and the
report adds `evaluation_reasons`, the count per code. The section 10a critique puts
the reason in each trial's `detail` and in `received[].error`; the shared judge report
(JudgeReportV1) carries it in `not_assessed[].reason` for that trial.

| Code | Verdict | When |
| --- | --- | --- |
| `TRUNCATED` | inconclusive | the provider cut the reply off at the output cap (`finish_reason=length`); detail names the output tokens used and the cap |
| `EMPTY_REPLY` | inconclusive | no text (also when the adapter rejects an empty answer) |
| `NOT_JSON` | inconclusive | the reply does not parse (detail: length and parser error) |
| `DUPLICATE_KEYS` | inconclusive | an object repeats a key |
| `NOT_OBJECT` | inconclusive | the reply is not a JSON object |
| `NO_VERDICT` | inconclusive | no `verdict` field |
| `UNKNOWN_VERDICT` | inconclusive | `verdict` is not `pass`, `fail` or `blocked` |
| `DEFECTS_NOT_LIST` | inconclusive | no `defects` list |
| `DEFECT_UNUSABLE` | inconclusive | no stated critical or major defect, and a defect has no severity, an unknown severity (named), or no description; detail lists each, e.g. `defects[1] states no severity` |
| `BLOCKED` | inconclusive | the evaluator answered `blocked` |
| `CONTRADICTORY_VERDICT` | inconclusive | a `pass` naming a critical defect, or a `fail` naming no critical or major one |
| `PROVIDER_REJECTED` | error | another non-`stop` finish reason (e.g. `content_filter`) |
| `PROVIDER_TIMEOUT` | error | the call timed out (`LLM_PROVIDER_TIMEOUT_MS`, default 60 s) |
| `PROVIDER_UNREACHABLE` | error | the request failed before an answer (network) |
| `PROVIDER_HTTP` | error | the provider answered 4xx/5xx/429 (detail: status and its message; an oversized screenshot surfaces here) |
| `PROVIDER_BAD_RESPONSE` | error | the provider's answer was not JSON or carried no usage |
| `BUDGET_REFUSED` | error | the build's cap refused the call before dispatch (see below) |
| `EVALUATOR_ERROR` | error | any other failure of the call |

Severity is never guessed: an unstated or unrecognised severity is recorded as given.
In the shared judge report a finding with no usable severity is still recorded as
`info` with the stand-in named ("the judge stated no severity").

Aggregate reasons: `EVALUATION_INCONCLUSIVE` for any inconclusive evaluation
(truncation and empty replies included), `EVALUATION_FAILED` only for an
evaluation error.

A screenshot that was never judged (capture failed, an empty or missing file, an
HTTP error, a redirect or an authentication wall) is a `not_run` trial whose
reason names the capture status and its error.

## What can and cannot stop the run (Campaign 9 VQA-2)

- **A verdict never stops an advisory run.** Every outcome above is recorded and
  the run continues; the release receipt and terminal convergence do not
  depend on the verdict (the integrity receipt records it under advisory).
- **A reply's own fields cannot break the critique.** An empty or non-string
  `criterion` is recorded as `unspecified` (it once made the shared report
  invalid, failing the mandatory stage under advisory enforcement).
- **The build's budget cap stops the run.** When the cap refuses a vision call
  mid-stage, the evaluations already made are written to the critique first
  (`run_stopped`), then the typed `BUDGET_EXCEEDED` failure is raised.
- **Configuration and code faults fail loudly**: the verifier cannot load, the
  local build cannot be served, an invalid profile.
- **Resume**: the stage is not checkpointed; a resumed build judges the
  candidate again and replaces the critique.
- **Known gap**: the release receipt records an advisory judge that reached no
  verdict as `qa.visual_qa: "failed"`; its enum has no `inconclusive`. The
  critique holds the exact outcome.

## Evidence: visual-qa-report.json (Campaign 9 VQA-3)

Every visual QA run, pre-deploy and post-deploy, writes `visual-qa-report.json`
(schema `website-bot.visual-qa-evidence/v1`, `src/pipeline/evidence/VisualQaEvidence.ts`)
into the build's evidence directory and registers it in the evidence index as kind
`visual_qa`. It is written before the verdict settles, so a run that a blocking
verdict or the budget cap stops still leaves it. One entry per requested route x
viewport, none dropped:

- `verdict` and `reasons` (capture cause, reason code with detail, evaluator error);
- `defects` (severity and description as the judge gave them, `unstated` when absent);
- `inconclusive_cause` (`{code, detail}` for an inconclusive or error verdict);
- `reply` (SHA-256 and length of the raw reply; `null` when there was none);
- `screenshot` (digest, bytes, and PNG width and height; `null` fields when unknown).

The record also carries `verdicts` and `evaluation_reasons` counts. The raw replies
stay in the verifier report it names (`verifier_report`). The post-deploy stage writes
over the pre-deploy record; both versions stay provable through the index's revision
snapshots.

## Reply bound, output cap and temperature

- **Prompt** (`visual-qa-findings/v2`, `FINDINGS_REQUEST`): at most 8 defects, most
  severe first, each with `severity` exactly `critical`, `major` or `minor`;
  observations that are not defects go to `passes` (at most 4); `description`,
  `observed` and `why` under 25 words, `quoted_text` under 15.
- **Output cap**: the `layout_validation` profile's `max_output_tokens` in
  `src/services/llm-profiles.json` (it replaces the call's own figure). Before
  VQA-1: **800 tokens**, hard-coded in `validateLayout`. Now: **4,000 tokens**.
  Justification: a reply at the prompt's bound (8 defects with every field at its
  word limit, 4 passes, a summary) measures about 8,000 characters, about 2,000
  tokens at roughly 4 characters per token (`tests/unit/vqa-1-visual-judge-verdicts.test.ts`
  builds one), so 4,000 leaves twice that. At `deepseek-flash`'s $1.20 per million
  output tokens the cap reserves at most $0.0048 per screenshot ($0.12 for 25); a
  reply is billed for what it uses.
- **Temperature**: pinned at `0` in the same profile (sent only in non-thinking
  mode; vision calls do not think). The critique reports the effective temperature
  and cap; the provider does not guarantee determinism even at 0.
