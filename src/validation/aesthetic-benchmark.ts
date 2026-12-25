// L9_META: layer=validation, role=aesthetic_benchmark, status=active, version=1.0.0
//
// What a site is held to when there is no earlier site to beat (ADR-0028). "Better than nothing" is
// no standard, so a new site is judged blind against two kept anchors:
//
//   floor   a compiled site that passes every technical check and is plain. It must be beaten: the
//           same rule as any comparison (Wilson lower bound over 0.5). A page without a defect that
//           nobody would remember does not beat it.
//   bar     a site worth being compared with. It must be held: at least as many trials won as lost,
//           a tie counting half to each, and no critical defect.
//
// The anchors are screenshots pinned by digest, so the standard does not drift as sites change. The
// floor is judged first; a site that does not beat it is not judged against the bar, which saves the
// calls. Missing, blocked or undecided evidence never qualifies a site.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  AESTHETIC_RUBRIC,
  type JudgeDeps,
  type JudgeReport,
  type JudgeSubject,
  pageFileName,
  runJudge,
  type ViewportName,
} from "./blind-judge.js";

export const AESTHETIC_BENCHMARK_SCHEMA = "website-bot.aesthetic-benchmark/v1" as const;
export const BENCHMARK_DIR = resolve(
  import.meta.dirname,
  "..",
  "..",
  "config",
  "aesthetic",
  "benchmark.v1",
);

type AnchorRole = "floor" | "bar";
type AnchorPage = "home" | "inner";

export interface BenchmarkAnchor {
  readonly role: AnchorRole;
  readonly subject: JudgeSubject;
  /** Where the screenshots came from: the site, and the revision or date it was captured at. */
  readonly source: string;
  readonly screenshots: ReadonlyArray<{
    readonly page: AnchorPage;
    readonly viewport: ViewportName;
    readonly file: string;
    readonly sha256: string;
  }>;
}

export interface AestheticBenchmark {
  readonly schema: typeof AESTHETIC_BENCHMARK_SCHEMA;
  readonly version: string;
  readonly anchors: readonly BenchmarkAnchor[];
  /** Digest of the manifest, which pins every screenshot. */
  readonly digest: string;
  readonly dir: string;
}

export function loadAestheticBenchmark(dir: string = BENCHMARK_DIR): AestheticBenchmark {
  const bytes = readFileSync(join(dir, "manifest.json"));
  const manifest = JSON.parse(bytes.toString("utf8")) as Omit<AestheticBenchmark, "digest" | "dir">;
  if (manifest.schema !== AESTHETIC_BENCHMARK_SCHEMA)
    throw new Error(`${dir}/manifest.json is not an aesthetic benchmark`);
  for (const role of ["floor", "bar"] as const)
    if (manifest.anchors.filter((anchor) => anchor.role === role).length !== 1)
      throw new Error(`${dir}/manifest.json must name exactly one ${role}`);
  return { ...manifest, dir, digest: createHash("sha256").update(bytes).digest("hex") };
}

/**
 * The anchor's screenshots under the names the judge looks for: the home page answers for "/", the
 * inner page for every other. Each file is checked against its digest before it is used.
 */
async function stageAnchor(
  benchmark: AestheticBenchmark,
  anchor: BenchmarkAnchor,
  pages: readonly string[],
  viewports: readonly ViewportName[],
  target: string,
): Promise<string> {
  const { default: sharp } = await import("sharp");
  mkdirSync(target, { recursive: true });
  for (const viewport of viewports)
    for (const page of pages) {
      const wanted: AnchorPage = page === "/" ? "home" : "inner";
      const shot = anchor.screenshots.find(
        (entry) => entry.page === wanted && entry.viewport === viewport,
      );
      if (!shot) throw new Error(`the ${anchor.role} anchor has no ${wanted} page at ${viewport}`);
      const bytes = readFileSync(join(benchmark.dir, shot.file));
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== shot.sha256)
        throw new Error(`${shot.file} is not the screenshot the benchmark pins`);
      await sharp(bytes)
        .png()
        .toFile(join(target, `${pageFileName(page)}_${viewport}.png`));
    }
  return target;
}

/** Whether a site holds against the bar: no blocking reason, and it wins at least as often as not. */
export function holdsAgainstBar(report: JudgeReport): boolean {
  if (report.status === "BLOCKED" || report.status === "NOT_RUN") return false;
  if (report.reasons.includes("CANDIDATE_CRITICAL_DEFECT")) return false;
  const usable = report.trials.filter((trial) => trial.candidate_preference !== "INVALID");
  const score = usable.reduce(
    (sum, trial) =>
      sum +
      (trial.candidate_preference === "CANDIDATE"
        ? 1
        : trial.candidate_preference === "TIE"
          ? 0.5
          : 0),
    0,
  );
  return usable.length > 0 && score >= usable.length / 2;
}

export interface BenchmarkVerdict {
  /** False also when evidence is missing: `complete` tells the two apart. */
  readonly qualified: boolean;
  /** Whether every comparison that was needed reached a verdict. */
  readonly complete: boolean;
  readonly reasons: readonly string[];
  readonly benchmark: { readonly version: string; readonly digest: string };
  readonly reports: readonly JudgeReport[];
}

export interface BenchmarkInvocation {
  readonly dist: string;
  readonly subject: JudgeSubject;
  readonly pages: readonly string[];
  readonly viewports?: readonly ViewportName[];
  readonly trials?: number;
  readonly runId: string;
  readonly clientId: string;
  /** Directory of the reports and captures. */
  readonly outDir: string;
  readonly benchmark?: AestheticBenchmark;
}

const describe = (report: JudgeReport): string =>
  `${report.aggregate.candidate_wins} of ${report.aggregate.decisive} decisive trials, Wilson lower bound ${report.aggregate.wilson_lower_bound?.toFixed(3) ?? "none"}${report.reasons.length ? ` (${report.reasons.join(", ")})` : ""}`;

/** Judges a built site against the benchmark. `depsFor` supplies the judge for one comparison. */
export async function judgeAgainstBenchmark(
  invocation: BenchmarkInvocation,
  depsFor: (anchorDigest: string) => JudgeDeps,
  judge: typeof runJudge = runJudge,
): Promise<BenchmarkVerdict> {
  const benchmark = invocation.benchmark ?? loadAestheticBenchmark();
  const viewports = [...(invocation.viewports ?? (["desktop_1440", "iphone_14"] as const))];
  const reports: JudgeReport[] = [];
  const verdict = (reasons: string[], complete: boolean): BenchmarkVerdict => ({
    qualified: complete && reasons.length === 0,
    complete,
    reasons,
    benchmark: { version: benchmark.version, digest: benchmark.digest },
    reports,
  });
  for (const role of ["floor", "bar"] as const) {
    const anchor = benchmark.anchors.find((entry) => entry.role === role) as BenchmarkAnchor;
    const screenshots = await stageAnchor(
      benchmark,
      anchor,
      invocation.pages,
      viewports,
      join(invocation.outDir, `anchor-${role}`),
    );
    const report = await judge(
      {
        candidate: { dist: invocation.dist },
        baseline: { screenshots },
        pages: [...invocation.pages],
        viewports,
        trials: invocation.trials ?? 3,
        runId: `${invocation.runId}-${role}`,
        clientId: invocation.clientId,
        reportPath: join(invocation.outDir, `${role}.json`),
        rubric: AESTHETIC_RUBRIC,
        subjects: { candidate: invocation.subject, baseline: anchor.subject },
      },
      depsFor(`benchmark:${benchmark.digest}:${role}`),
    );
    reports.push(report);
    if (report.status === "BLOCKED" || report.status === "NOT_RUN")
      return verdict(
        [`no verdict against the ${role} (${report.status}): ${describe(report)}`],
        false,
      );
    if (role === "floor" && report.status !== "PASS")
      return verdict([`does not beat the floor: ${describe(report)}`], true);
    if (role === "bar" && !holdsAgainstBar(report))
      return verdict([`does not hold against the bar: ${describe(report)}`], true);
  }
  return verdict([], true);
}
