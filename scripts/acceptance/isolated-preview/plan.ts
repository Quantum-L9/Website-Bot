// L9_META: layer=script, role=isolated_preview_plan, status=active, version=1.0.0
//
// Campaign 10 P-4: the plan for one isolated-preview acceptance run. Pure: no
// I/O. run.ts writes the derived spec and starts the front door with it.
//
// A fresh spec enters publish-proof or end-to-end with research as written,
// against a preview target supplied by the spec's deploy or provision block
// and the environment, never a production project, alias or domain:
//   - VERCEL_TARGET is preview, and production is not allowed;
//   - a Vercel project named in WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS (the
//     operator's production projects, by id or name) is refused, from the
//     spec or from CLIENT_VERCEL_PROJECT_ID; no project id is hard-coded here;
//   - a deploy hook is refused, because it cannot prove the build is a preview;
//   - source-site ingestion is disabled, so the live site is not crawled;
//   - a provision block never writes its deploy block back to the spec;
//   - every run gets a new build id and its own directories.

import { join } from "node:path";
import { parse } from "yaml";
import { buildProvisioningRequest } from "../../../src/provisioning/request.js";

export type IsolatedPreviewMode = "publish-proof" | "end-to-end";

export interface IsolatedPreviewInput {
  specText: string;
  specPath: string;
  mode: IsolatedPreviewMode;
  /** Parent of every run directory; a run directory is never reused. */
  workRoot: string;
  buildIdPrefix: string;
  now: Date;
  /** A random suffix, so two runs in the same second never share a build id. */
  random: string;
  env: Record<string, string | undefined>;
}

export interface IsolatedPreviewPlan {
  buildId: string;
  runDir: string;
  specOut: string;
  outputDir: string;
  evidenceDir: string;
  /** The derived spec, written to specOut. */
  spec: Record<string, unknown>;
  /** Environment overrides for the run. */
  env: { VERCEL_TARGET: "preview"; WEBSITE_BOT_ALLOW_PRODUCTION: "false" };
  /** Front-door arguments, without --preflight-only. */
  args: string[];
  /** What the harness changed in the spec, for the run record. */
  changes: string[];
  /** What the harness kept as written, for the run record. */
  kept: string[];
}

export class IsolatedPreviewRefusal extends Error {
  constructor(readonly reasons: string[]) {
    super(`isolated preview refused:\n- ${reasons.join("\n- ")}`);
    this.name = "IsolatedPreviewRefusal";
  }
}

type Record_ = Record<string, unknown>;

function record(value: unknown): Record_ | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record_)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

function protectedProjects(env: IsolatedPreviewInput["env"]): Set<string> {
  return new Set(
    (env.WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

/**
 * The Vercel project provisioning will create or reuse, resolved with the
 * provisioner's own defaults (buildProvisioningRequest): provision.vercel.project,
 * else the repository, else `<client_id slug>-site`. Checking only the declared
 * field would let a default name reach a protected project.
 */
function effectiveProvisionProject(spec: Record_): string | undefined {
  const provision = record(spec.provision);
  if (!provision || provision.enabled === false || !text(record(provision.github)?.owner))
    return text(record(provision?.vercel)?.project);
  // The provisioner reads provision.vercel unconditionally; an absent block means defaults.
  const withDefaults = {
    ...spec,
    provision: { ...provision, vercel: record(provision.vercel) ?? {} },
  };
  try {
    return buildProvisioningRequest(
      withDefaults as unknown as Parameters<typeof buildProvisioningRequest>[0],
      "isolated-preview",
      { planOnly: true },
    ).vercel.project;
  } catch {
    return text(record(provision.vercel)?.project);
  }
}

/** Refusals from the environment: production settings and the missing protected list. */
function environmentRefusals(env: IsolatedPreviewInput["env"]): string[] {
  const reasons: string[] = [];
  if (protectedProjects(env).size === 0)
    reasons.push(
      "missing: WEBSITE_BOT_PROTECTED_VERCEL_PROJECTS (the production Vercel project ids and names this run must never target)",
    );
  if (env.VERCEL_TARGET !== undefined && env.VERCEL_TARGET !== "preview")
    reasons.push(
      `VERCEL_TARGET=${env.VERCEL_TARGET}: an isolated preview run deploys to preview only`,
    );
  if (env.WEBSITE_BOT_ALLOW_PRODUCTION === "true")
    reasons.push("WEBSITE_BOT_ALLOW_PRODUCTION=true: production is never allowed in this run");
  return reasons;
}

/** Refusals for the target itself: protected projects, deploy hooks, missing target fields. */
function targetSpecRefusals(spec: Record_, env: IsolatedPreviewInput["env"]): string[] {
  const reasons: string[] = [];
  const protectedSet = protectedProjects(env);
  const deploy = record(spec.deploy);
  const projects = [
    text(deploy?.vercel_project_id),
    deploy ? undefined : effectiveProvisionProject(spec),
    text(env.CLIENT_VERCEL_PROJECT_ID),
  ].filter((value): value is string => value !== undefined);
  for (const project of projects.filter((name) => protectedSet.has(name)))
    reasons.push(`protected Vercel project ${project} is never a target`);
  if (text(deploy?.vercel_deploy_hook) || text(env.CLIENT_VERCEL_DEPLOY_HOOK))
    reasons.push(
      "a deploy hook cannot prove a preview target; use a project id or a provision block",
    );
  const missing = missingTarget(spec);
  if (missing) reasons.push(missing);
  return reasons;
}

/** What the spec lacks to name a publish target, or undefined when it names one. */
function missingTarget(spec: Record_): string | undefined {
  const deploy = record(spec.deploy);
  const provision = record(spec.provision);
  if (deploy) return text(deploy.github_repo) ? undefined : "missing: deploy.github_repo";
  if (!provision || provision.enabled === false)
    return "missing: deploy.github_repo (no deploy block) and provision.github.owner (no enabled provision block)";
  return text(record(provision.github)?.owner) ? undefined : "missing: provision.github.owner";
}

function targetRefusals(spec: Record_, env: IsolatedPreviewInput["env"]): string[] {
  return [...environmentRefusals(env), ...targetSpecRefusals(spec, env)];
}

export function planIsolatedPreview(input: IsolatedPreviewInput): IsolatedPreviewPlan {
  const parsed = record(parse(input.specText));
  if (!parsed) throw new IsolatedPreviewRefusal([`${input.specPath} is not a YAML mapping`]);
  const spec = structuredClone(parsed);
  const reasons = targetRefusals(spec, input.env);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(input.buildIdPrefix))
    reasons.push(
      `build id prefix ${input.buildIdPrefix} must be lower-case letters, digits and dashes`,
    );
  if (reasons.length) throw new IsolatedPreviewRefusal(reasons);

  const changes: string[] = [];
  const kept: string[] = [];
  const assets = record(spec.assets) ?? {};
  const sourceSite = record(assets.sourceSite);
  if (sourceSite) {
    if (sourceSite.enabled !== false)
      changes.push("assets.sourceSite.enabled set to false (no live-site ingestion)");
    sourceSite.enabled = false;
    spec.assets = assets;
  }
  const provision = record(spec.provision);
  if (provision && !spec.deploy) {
    if (provision.persist_deploy_block !== false)
      changes.push("provision.persist_deploy_block set to false (the spec is never rewritten)");
    provision.persist_deploy_block = false;
  }
  kept.push(`market_research: ${String(spec.market_research ?? "absent")} (as written)`);

  const buildId = `${input.buildIdPrefix}-${stamp(input.now)}-${input.random}`;
  const runDir = join(input.workRoot, buildId);
  const plan: IsolatedPreviewPlan = {
    buildId,
    runDir,
    specOut: join(runDir, "spec.yaml"),
    outputDir: join(runDir, "site"),
    evidenceDir: join(runDir, "evidence"),
    spec,
    env: { VERCEL_TARGET: "preview", WEBSITE_BOT_ALLOW_PRODUCTION: "false" },
    args: [],
    changes,
    kept,
  };
  plan.args = [
    `--spec=${plan.specOut}`,
    `--mode=${input.mode}`,
    `--build-id=${buildId}`,
    `--output-dir=${plan.outputDir}`,
    `--evidence-dir=${plan.evidenceDir}`,
    ...(spec.build_intent === "REDESIGN_IMPROVE" ? ["--redesign"] : []),
    ...(provision && !spec.deploy ? ["--provision", "--no-persist-provision"] : []),
  ];
  return plan;
}
