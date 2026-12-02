/** Types for scrub.mjs (the TypeScript live harness imports it). */
export const NON_SECRET_NAMES: Set<string>;
export interface LeakReport {
  checked: number;
  secretHits: number;
  secretHitNames: string[];
  nonSecretHits: Record<string, number>;
}
export class Scrubber {
  short: Set<string>;
  addMap(source: string, map: Map<string, string>): void;
  add(source: string, name: string, value: string | undefined): void;
  scrub(text: unknown): string;
  leakReport(text: unknown, sources?: string[]): LeakReport;
}
export function pickLines(
  scrubber: Scrubber,
  text: string,
  patterns: RegExp[],
  max?: number,
): string[];
