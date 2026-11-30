// L9_META: layer=test_support, role=e2e_replay_qap_fixture_hygiene, status=active, version=1.0.0
//
// Keeps token-shaped strings out of the QAP replay fixtures (fixtures/replay-qap).
// A secret scanner reads a string as a credential when a property name looks
// like a credential name and its value looks like a token. The recorded
// requests carry spec fact names in `key` properties (such as the stage-3 fact) that match
// that shape without being secrets. One predicate serves the recorder
// (scripts/quality/record-replay-qap.ts) and the replay test, so a re-recording
// cannot bring such a value back:
//
//   - the recorder writes Website-Bot's request records through
//     `redactTokenShaped`, which replaces each such value with REDACTED.
//     Those records are documentation of what was asked; nothing serves them.
//   - the recorder refuses to write a served recording (seo-bot/, faults/)
//     that contains one. Redacting there would change SEO-Bot's own output.
//   - the replay test fails on any committed fixture that contains one.
//
// The predicate deliberately over-matches the scanner's generic-api-key rule
// (it ignores entropy): a false hit here costs a REDACTED, and a miss costs a
// red security check.

export const REDACTED = "REDACTED";

/** A property name a scanner reads as a credential name. */
const CREDENTIAL_NAME = /access|auth|api|credential|creds|key|passw(?:or)?d|secret|token/i;
/** A value a scanner reads as a token: one unbroken run of word characters. */
const TOKEN_VALUE = /^[\w.=-]{10,150}$/;

export interface TokenShapedValue {
  path: string;
  name: string;
}

function isTokenShaped(name: string, value: unknown): value is string {
  return (
    typeof value === "string" &&
    value !== REDACTED &&
    CREDENTIAL_NAME.test(name) &&
    TOKEN_VALUE.test(value)
  );
}

/** Every token-shaped value in a JSON value, by path. */
export function tokenShapedValues(value: unknown, path = "$"): TokenShapedValue[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => tokenShapedValues(item, `${path}[${index}]`));
  }
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, child]) => [
    ...(isTokenShaped(name, child) ? [{ path: `${path}.${name}`, name }] : []),
    ...tokenShapedValues(child, `${path}.${name}`),
  ]);
}

/** A copy of a JSON value with every token-shaped value replaced by REDACTED. */
export function redactTokenShaped(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactTokenShaped(item));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, child]) => [
      name,
      isTokenShaped(name, child) ? REDACTED : redactTokenShaped(child),
    ]),
  );
}
