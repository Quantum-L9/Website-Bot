// L9_META: layer=script, role=isolated_preview_harness, status=active, version=1.0.0
//
// Campaign 10 P-4: isolated-preview acceptance run.
//
//   npx tsx scripts/acceptance/isolated-preview/run.ts --spec=<path> \
//     [--mode=publish-proof|end-to-end] [--work-root=build/isolated-preview] \
//     [--build-id-prefix=c10-preview] [--execute]
//
// Without --execute (the default) it writes the derived spec into a new run
// directory and runs the front door with --preflight-only: preflight names
// exactly what is missing, and nothing is built, provisioned or deployed.
// --execute starts the same front door without --preflight-only; it is for the
// authorized acceptance build only. See README.md.

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stringify } from "yaml";
import {
  type IsolatedPreviewMode,
  type IsolatedPreviewPlan,
  IsolatedPreviewRefusal,
  planIsolatedPreview,
} from "./plan.js";

export interface RunDeps {
  /** Runs the front door with these arguments and environment; returns its exit code. */
  spawn: (args: string[], env: Record<string, string | undefined>) => number;
  log: (line: string) => void;
}

const MODES: readonly IsolatedPreviewMode[] = ["publish-proof", "end-to-end"];

function argValue(args: readonly string[], name: string): string | undefined {
  return args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}

export async function runIsolatedPreview(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  deps: RunDeps,
): Promise<{ exitCode: number; plan: IsolatedPreviewPlan }> {
  const specPath = argValue(argv, "spec");
  if (!specPath) throw new IsolatedPreviewRefusal(["missing: --spec=<path>"]);
  const mode = (argValue(argv, "mode") ?? "publish-proof") as IsolatedPreviewMode;
  if (!MODES.includes(mode))
    throw new IsolatedPreviewRefusal([`--mode must be one of ${MODES.join(", ")}`]);
  const plan = planIsolatedPreview({
    specText: readFileSync(specPath, "utf-8"),
    specPath,
    mode,
    workRoot: resolve(argValue(argv, "work-root") ?? "build/isolated-preview"),
    buildIdPrefix: argValue(argv, "build-id-prefix") ?? "c10-preview",
    now: new Date(),
    random: randomBytes(3).toString("hex"),
    env,
  });
  if (existsSync(plan.runDir))
    throw new IsolatedPreviewRefusal([
      `run directory ${plan.runDir} exists; a run is never reused`,
    ]);
  mkdirSync(plan.runDir, { recursive: true });
  writeFileSync(plan.specOut, stringify(plan.spec), "utf-8");
  const execute = argv.includes("--execute");
  deps.log(
    `build ${plan.buildId} (${mode}${execute ? ", execute" : ", dry run"}) in ${plan.runDir}`,
  );
  for (const change of plan.changes) deps.log(`changed: ${change}`);
  for (const kept of plan.kept) deps.log(`kept: ${kept}`);
  const args = execute ? plan.args : [...plan.args, "--preflight-only"];
  const exitCode = deps.spawn(args, { ...env, ...plan.env });
  return { exitCode, plan };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { exitCode } = await runIsolatedPreview(process.argv.slice(2), process.env, {
      spawn: (args, env) =>
        spawnSync(process.execPath, ["--import", "tsx", "scripts/preflight-website.ts", ...args], {
          stdio: "inherit",
          env,
        }).status ?? 1,
      log: (line) => console.log(`isolated-preview: ${line}`),
    });
    process.exit(exitCode);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
}
