/**
 * Secret scrubbing and leak counting. A Scrubber holds the values to remove
 * (the six bootstrap values and every value either identity hydrated) in
 * memory, keyed by name, and only ever reports names and counts.
 */

/**
 * Values shorter than this are matched only as whole tokens (not inside a
 * longer word), so scrubbing them does not mangle ordinary text. They are
 * never skipped.
 */
const MIN_SUBSTRING_LENGTH = 6;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Global matcher for `value`: substring, or whole token when short. */
function matcher(value) {
  const body = escapeRegExp(value);
  return value.length < MIN_SUBSTRING_LENGTH
    ? new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, "g")
    : new RegExp(body, "g");
}

/**
 * Names whose values are configuration descriptors, not credentials. A match
 * is reported by name as information; it does not fail the leak check.
 */
export const NON_SECRET_NAMES = new Set([
  "DEEPSEEK_MODEL",
  "L9_MEMORY_MODE",
  "L9_MEMORY_URL",
  "POSTGRES_DB",
  "POSTGRES_USER",
  "REDIS_URL",
  "POSTHOG_API_URL",
  "POSTHOG_HOST",
  "POSTHOG_PROJECT_ID",
  "SEO_BOT_URL",
  "SEO_BOT_LOCAL_VALIDATION_REDIS_URL",
  "VERCEL_TEAM_ID",
  "INFISICAL_PROJECT_ID",
  "WEBSITE_BOT_INFISICAL_PROJECT_ID",
  "SEO_BOT_INFISICAL_PROJECT_ID",
]);

function countOccurrences(text, pattern) {
  pattern.lastIndex = 0;
  return [...text.matchAll(pattern)].length;
}

export class Scrubber {
  constructor() {
    /** @type {Array<{source: string, name: string, value: string, pattern: RegExp}>} */
    this.entries = [];
    /** Names whose values are short and so matched as whole tokens only. */
    this.short = new Set();
  }

  /** Register every value of `map` under `source` (e.g. seo-bot-runtime). */
  addMap(source, map) {
    for (const [name, value] of map) this.add(source, name, value);
  }

  add(source, name, value) {
    if (typeof value !== "string" || value.trim() === "") return;
    if (value.length < MIN_SUBSTRING_LENGTH) this.short.add(`${source}:${name}`);
    this.entries.push({ source, name, value, pattern: matcher(value) });
    // Longest first, so a value containing another is replaced whole.
    this.entries.sort((a, b) => b.value.length - a.value.length);
  }

  scrub(text) {
    let result = String(text ?? "");
    for (const { source, name, pattern } of this.entries) {
      pattern.lastIndex = 0;
      result = result.replace(pattern, `[scrubbed:${source}:${name}]`);
    }
    return result;
  }

  /**
   * Count occurrences of each registered value in raw `text`. Returns counts
   * only: { checked, secretHits, nonSecretHits: {name: n}, secretHitNames }.
   */
  leakReport(text, sources) {
    const raw = String(text ?? "");
    const report = { checked: 0, secretHits: 0, secretHitNames: [], nonSecretHits: {} };
    for (const { source, name, pattern } of this.entries) {
      if (sources && !sources.includes(source)) continue;
      report.checked++;
      const n = countOccurrences(raw, pattern);
      if (n === 0) continue;
      if (NON_SECRET_NAMES.has(name)) {
        report.nonSecretHits[`${source}:${name}`] = n;
      } else {
        report.secretHits += n;
        report.secretHitNames.push(`${source}:${name}`);
      }
    }
    return report;
  }
}

/** Keep only lines matching any pattern; scrubbed. */
export function pickLines(scrubber, text, patterns, max = 20) {
  const picked = [];
  for (const line of scrubber.scrub(text).split("\n")) {
    if (patterns.some((pattern) => pattern.test(line))) picked.push(line.trim().slice(0, 400));
    if (picked.length >= max) break;
  }
  return picked;
}
