/**
 * Secret scrubbing and leak counting. A Scrubber holds the values to remove
 * (the six bootstrap values and every value either identity hydrated) in
 * memory, keyed by name, and only ever reports names and counts.
 */

/** Values shorter than this are too generic to scrub without mangling text. */
const MIN_SCRUB_LENGTH = 6;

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

function countOccurrences(text, value) {
  let count = 0;
  let index = text.indexOf(value);
  while (index !== -1) {
    count++;
    index = text.indexOf(value, index + value.length);
  }
  return count;
}

export class Scrubber {
  constructor() {
    /** @type {Array<{source: string, name: string, value: string}>} */
    this.entries = [];
    this.short = new Set();
  }

  /** Register every value of `map` under `source` (e.g. seo-bot-runtime). */
  addMap(source, map) {
    for (const [name, value] of map) this.add(source, name, value);
  }

  add(source, name, value) {
    if (typeof value !== "string" || value.trim() === "") return;
    if (value.length < MIN_SCRUB_LENGTH) {
      this.short.add(`${source}:${name}`);
      return;
    }
    this.entries.push({ source, name, value });
    // Longest first, so a value containing another is replaced whole.
    this.entries.sort((a, b) => b.value.length - a.value.length);
  }

  scrub(text) {
    let result = String(text ?? "");
    for (const { source, name, value } of this.entries) {
      if (result.includes(value)) result = result.split(value).join(`[scrubbed:${source}:${name}]`);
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
    for (const { source, name, value } of this.entries) {
      if (sources && !sources.includes(source)) continue;
      report.checked++;
      const n = countOccurrences(raw, value);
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
