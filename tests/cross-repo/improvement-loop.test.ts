// L9_META: layer=test, role=cross_repo_improvement_loop, status=active, version=1.1.0
//
// Wave 2 P1, A8: the improvement loop with both real implementations. Website-Bot's own importer
// (the command) and HandoffEmitterStage (through the real runner) talk over HTTP to SEO-Bot's own
// routes on a real Postgres.
//
//   SEO_BOT_ROOT=<SEO-Bot checkout, dependencies installed> \
//   LOOP_DATABASE_URL=postgres://user@127.0.0.1:<port>/postgres \
//     npm run e2e:improvement-loop
//
// Cases 18, 20 and 22 also compile a page, with the pinned compiler that L9_SEMANTIC_COMPILER_ROOT names
// (scripts/c11/install-semantic-compiler.sh). Without it they are skipped, and say so.
//
// Cases 21 to 23 need an SEO-Bot that finds from Google Search and visitor behaviour (its ADR-0028).
//
// Without SEO_BOT_ROOT everything is skipped, and says so. A database of its own is created and dropped.
// The evidence up to the handoff is a fixture; no provider is called. The numbers in the names are
// the cases of the plan; 14 and 16 are partly SEO-Bot's, and its own suite covers that part.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after, before, describe } from "node:test";
import { pathToFileURL } from "node:url";
import type { ImprovementResult, WebsiteFactoryHandoffV3 } from "@quantum-l9/bot-interop";
import pg from "pg";
import { committedContext } from "../../scripts/generate-lead-capture.js";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";
import { extractPage } from "../../src/discoverability/html.js";
import {
  type ImprovementSnapshot,
  readImprovementSnapshot,
} from "../../src/intelligence/improvement-snapshot.js";
import type { BuildContext, DomainSpec } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { ResolvedImageAsset } from "../../src/pipeline/evidence/ImageAssetManifest.js";
import {
  describeImprovementOutcomes,
  readImprovementOutcomes,
} from "../../src/pipeline/evidence/ImprovementOutcomes.js";
import { PipelineRunner } from "../../src/pipeline/PipelineRunner.js";
import { COMPILER_ROOT_ENV } from "../../src/realization/semanticCompiler.js";
import { CompilerRealizationStage } from "../../src/stages/CompilerRealizationStage.js";
import {
  HandoffEmitterStage,
  SEO_BOT_REGISTRATION_STATE_FILE,
  seoBotRegistrationOutstanding,
} from "../../src/stages/HandoffEmitterStage.js";
import { RedesignSchemaSerializerStage } from "../../src/stages/RedesignSchemaSerializerStage.js";
import { qapContext } from "../fixtures/c11-enforcement/compiler.js";
import { realizeCompilerPathFixture, realizedSiteData } from "../helpers/compilerPathFixture.js";
import {
  prepareRelease,
  proposal,
  type ReleaseOptions,
  snapshotOf,
} from "../helpers/improvementLoopFixture.js";
import { cleanupContext, fixtureContext } from "../helpers/siteFactoryFixture.js";

const SEO_BOT_ROOT = process.env.SEO_BOT_ROOT;
const DATABASE_URL = process.env.LOOP_DATABASE_URL;
const REPOSITORY = "example/disposable-site";
/** The commit SEO-Bot's GitHub fixture answers for. */
const COMMIT = "a".repeat(40);
const KEY = "loop-machine-key";
const OPERATOR = "loop-operator-key";
const DAY = 86_400_000;

const skip = SEO_BOT_ROOT
  ? false
  : "SEO_BOT_ROOT is not set: name an SEO-Bot checkout with its dependencies installed";
if (skip) console.log(`cross-repo improvement loop skipped: ${skip}`);

describe("the improvement loop, both bots", { skip }, () => {
  const work = mkdtempSync(join(tmpdir(), "improvement-loop-"));
  const database = `improvement_loop_wb_${process.pid}`;
  const contexts: BuildContext[] = [];
  let admin: pg.Client;
  let db: pg.Pool;
  let seoBot: ChildProcess;
  let url: string;

  const nextMessage = <T>(): Promise<T> =>
    new Promise((done, fail) => {
      const exited = (code: number | null) => fail(new Error(`SEO-Bot stopped (exit ${code})`));
      seoBot.once("exit", exited);
      seoBot.once("message", (message) => {
        seoBot.off("exit", exited);
        done(message as T);
      });
    });

  before(async () => {
    assert.ok(DATABASE_URL, "LOOP_DATABASE_URL must name a Postgres server");
    process.env.BUILD_DB_PATH = join(work, "build.db");
    admin = new pg.Client({ connectionString: DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${database}`);
    const own = new URL(DATABASE_URL);
    own.pathname = `/${database}`;
    // Not this process's environment: no provider key may reach SEO-Bot.
    seoBot = spawn(
      process.execPath,
      ["--import", "tsx", resolve("tests/cross-repo/seo-bot-app.mjs")],
      {
        cwd: SEO_BOT_ROOT,
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        env: {
          PATH: process.env.PATH,
          HOME: work,
          DATABASE_URL: own.toString(),
          REDIS_URL: process.env.LOOP_REDIS_URL ?? "redis://127.0.0.1:1",
          SEO_BOT_API_KEY: KEY,
          OPERATOR_API_KEY: OPERATOR,
          SEO_BOT_SITE_GITHUB_TOKEN: "fixture",
          SITE_CREDENTIAL_ENV_NAMES: "SEO_BOT_SITE_GITHUB_TOKEN",
          L9_MEMORY_MODE: "disabled",
          INTELLIGENCE_BASELINE_DAYS: "14",
          INTELLIGENCE_MEASUREMENT_DAYS: "28",
          INTELLIGENCE_MODE: "recommend",
          LOG_LEVEL: "silent",
          NODE_ENV: "test",
          // SEO-Bot's configuration needs these to load. Placeholders: nothing here calls a vendor,
          // and seo-bot-app.mjs refuses every outgoing request.
          POSTHOG_API_URL: "https://posthog.invalid",
          ...Object.fromEntries(
            [
              "POSTHOG_PERSONAL_API_KEY",
              "DATAFORSEO_LOGIN",
              "DATAFORSEO_PASSWORD",
              "PAGESPEED_API_KEY",
            ].map((name) => [name, "placeholder"]),
          ),
          LOOP_SITE_REPOSITORY: REPOSITORY,
        },
      },
    );
    ({ url } = await nextMessage<{ url: string }>());
    db = new pg.Pool({ connectionString: own.toString(), max: 2 });
  });

  after(async () => {
    for (const ctx of contexts) cleanupContext(ctx);
    if (seoBot?.connected) {
      seoBot.send("stop");
      await new Promise((done) => seoBot.once("exit", done));
    }
    await db?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${database}`);
    await admin?.end();
    rmSync(work, { recursive: true, force: true });
  });

  /* ---------------- SEO-Bot's side ---------------- */

  let clients = 0;
  /** A client of its own per case, as if a first release had registered it. */
  async function client(): Promise<{ id: string; site: string; row: string }> {
    clients += 1;
    const id = `loop-${clients}`;
    const site = `loop-${clients}.example`;
    const { rows } = await db.query(
      `INSERT INTO clients (name, domain, industry, config)
       VALUES ($1, $1, 'roofing', $2) RETURNING id`,
      [site, { canonicalClientId: id }],
    );
    return { id, site, row: rows[0].id };
  }

  /** A proposal an operator accepted a week ago, as SEO-Bot's gap analysis stores it. */
  async function propose(
    row: string,
    options: {
      page?: string;
      keyword?: string;
      description?: string;
      action?: string;
      module?: string;
    } = {},
  ): Promise<string> {
    // SEO-Bot's planner stores a link to add without a keyword and without a value.
    const linkAdd = options.action === "internal_link_add";
    const { rows } = await db.query(
      `INSERT INTO action_log (client_id, module, action, description, rationale, triggered_by,
         risk_level, reversible, status, approved_by, approved_at, created_at, metadata)
       VALUES ($1, $6, $7, $2, 'Rank higher', 'gap-analysis',
         'low', true, 'approved', 'operator-dashboard', $3, $4, $5) RETURNING id`,
      [
        row,
        options.description ?? "Update the title",
        new Date(Date.now() - 7 * DAY).toISOString(),
        new Date(Date.now() - 8 * DAY).toISOString(),
        {
          proposalOnly: true,
          keyword: linkAdd ? null : (options.keyword ?? "roof repair"),
          clientUrl: options.page ?? "/services/",
          ...(linkAdd ? {} : { proposedValue: "Best roofer" }),
        },
        options.module ?? "serp-intelligence",
        options.action ?? "meta_title_update",
      ],
    );
    return rows[0].id;
  }
  const actionOf = async (id: string) =>
    (await db.query("SELECT status, metadata FROM action_log WHERE id = $1", [id])).rows[0];
  const configOf = async (row: string) =>
    (await db.query("SELECT config, posthog_project_id FROM clients WHERE id = $1", [row])).rows[0];
  const windowsOf = async (row: string) =>
    (
      await db.query(
        `SELECT status, measurement_start::text AS start FROM intelligence_experiments
         WHERE client_id = $1 ORDER BY 2`,
        [row],
      )
    ).rows;
  /** SEO-Bot's lifecycle job: it opens the measurement of every recorded release. */
  const sweep = async () => {
    const answer = nextMessage();
    seoBot.send("sweep");
    await answer;
  };
  const press = async (path: string) => {
    const response = await fetch(`${url}/dashboard/${path}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: `Bearer ${OPERATOR}`,
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    assert.equal(response.status, 302, `${path}: ${await response.text()}`);
  };

  /* ---------------- Website-Bot's side ---------------- */

  /** The real command, in a workspace of its own. */
  async function importer(clientId: string, args: string[], seoBotUrl = url) {
    const cwd = mkdtempSync(join(work, "workspace-"));
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href,
        resolve("scripts/import-improvements.ts"),
        `--client=${clientId}`,
        ...args,
      ],
      { cwd, env: { PATH: process.env.PATH, SEO_BOT_URL: seoBotUrl, SEO_BOT_API_KEY: KEY } },
    );
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        output += chunk;
      });
    const code = await new Promise((done) => child.on("close", done));
    const written = (): ImprovementSnapshot => {
      const folder = `semantic/improvements/${clientId}`;
      const [file, ...others] = readdirSync(join(cwd, folder));
      assert.equal(others.length, 0);
      return readImprovementSnapshot(`${folder}/${file}`, cwd);
    };
    return { code, output, written, nothing: () => readdirSync(cwd).length === 0 };
  }
  async function imported(clientId: string, ids: string[]): Promise<ImprovementSnapshot> {
    const run = await importer(clientId, [`--ids=${ids.join(",")}`]);
    assert.equal(run.code, 0, run.output);
    return run.written();
  }

  let callers = 0;
  /** A build that is released and has still to tell SEO-Bot. */
  async function build(
    owner: { id: string; site: string },
    snapshot?: ImprovementSnapshot,
    options: ReleaseOptions = {},
    spec: Partial<DomainSpec> = {},
  ) {
    const ctx = fixtureContext({
      ...spec,
      client_id: owner.id,
      seo_contract: { ...spec.seo_contract, site_url: `https://${owner.site}` },
    });
    contexts.push(ctx);
    ctx.improvementSnapshot = snapshot;
    const readyAt = new Date().toISOString();
    await prepareRelease(ctx, {
      ...options,
      commitSha: COMMIT,
      deployment: { deploymentUrl: `https://${owner.site}`, readyAt, ...options.deployment },
    });
    const out = mkdtempSync(join(work, "out-"));
    /** The real stage through the real runner; resolves to what it threw. */
    const emit = async (to = url): Promise<unknown> => {
      process.env.SEO_BOT_URL = to;
      process.env.SEO_BOT_API_KEY = KEY;
      callers += 1;
      const caller = `10.9.${Math.floor(callers / 250)}.${callers % 250}`;
      const stage = new HandoffEmitterStage(
        (input, init) =>
          fetch(input, {
            ...init,
            headers: { ...(init?.headers as Record<string, string>), "x-forwarded-for": caller },
          }),
        join(out, "handoff.yaml"),
        join(out, "ack.json"),
        0,
      );
      try {
        await new PipelineRunner([], ["handoff-emitter"]).register(stage).run(ctx);
      } catch (error) {
        return error;
      }
    };
    ctx.autoRegisterSeoBot = true;
    const handoff = async () => (await ctx.evidenceStore.readHandoff()) as WebsiteFactoryHandoffV3;
    return {
      ctx,
      readyAt,
      emit,
      handoff,
      resume: (to = url) => {
        ctx.resume = true;
        ctx.autoRegisterSeoBot = seoBotRegistrationOutstanding(ctx.evidenceStore.rootDir);
        ctx.stageResults = new Map();
        return emit(to);
      },
      record: async () => readImprovementOutcomes(ctx.evidenceStore.rootDir, await handoff()),
      pending: () => {
        const path = join(ctx.evidenceStore.rootDir, SEO_BOT_REGISTRATION_STATE_FILE);
        return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : undefined;
      },
    };
  }
  type Build = Awaited<ReturnType<typeof build>>;
  /** What SEO-Bot last answered for the build's proposals. */
  async function outcomes(run: Build): Promise<string[]> {
    const last = (await run.record())?.answers.at(-1);
    return (last?.improvements ?? []).map(({ outcome, detail }: ImprovementResult) =>
      detail ? `${outcome} (${detail})` : outcome,
    );
  }
  const newTitle = (title: string) => ({ pages: { "/services": { title } } });

  /** SEO-Bot behind something that changes its answers: an older or a different version. */
  async function altered(change: (body: Record<string, unknown>) => void) {
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const headers = Object.fromEntries(
        ["authorization", "content-type", "idempotency-key", "x-forwarded-for"].flatMap((name) => {
          const value = request.headers[name];
          return typeof value === "string" ? [[name, value]] : [];
        }),
      );
      const answer = await fetch(`${url}${request.url}`, {
        method: request.method,
        headers,
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
      });
      const body = (await answer.json()) as Record<string, unknown>;
      change(body);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address() as { port: number };
    return {
      url: `http://127.0.0.1:${address.port}`,
      close: () =>
        new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
    };
  }
  /** An address nothing listens on. */
  async function offline(): Promise<string> {
    const server = await altered(() => {});
    await server.close();
    return server.url;
  }

  /* ---------------- the cases ---------------- */

  test("1 and 12: two proposals, first release: both stamped, one window each from the release", async () => {
    const owner = await client();
    const ids = [
      await propose(owner.row),
      await propose(owner.row, { page: `https://${owner.site}/contact/`, keyword: "roofer" }),
    ];
    const listed = await importer(owner.id, ["--list"]);
    assert.equal(listed.code, 0, listed.output);
    for (const id of ids) assert.ok(listed.output.includes(id));

    const run = await build(owner, await imported(owner.id, ids));
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["stamped (no_baseline)", "stamped (no_baseline)"]);
    assert.deepEqual(
      describeImprovementOutcomes((await run.record()) as never, { requested: true }),
      [
        `Improvement ${ids[0]}: stamped (no_baseline)`,
        `Improvement ${ids[1]}: stamped (no_baseline)`,
      ],
    );
    assert.equal(run.pending(), undefined);
    const { contract_id: contractId } = await run.handoff();
    for (const id of ids)
      assert.deepEqual((await actionOf(id)).metadata.release, {
        contractId,
        releasedAt: run.readyAt,
      });

    await sweep();
    const start = run.readyAt.replace("T", " ").replace(/\.?0*Z$/, "");
    assert.deepEqual(await windowsOf(owner.row), [
      { status: "measuring", start },
      { status: "measuring", start },
    ]);
    const empty = await importer(owner.id, ["--list"]);
    assert.match(empty.output, /No accepted proposal of client/);
  });

  test("2: SEO-Bot offline during the import: it fails and writes nothing", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const run = await importer(owner.id, [`--ids=${id}`], await offline());
    assert.equal(run.code, 1);
    assert.match(run.output, /Nothing was written: SEO-Bot could not be reached/);
    assert.ok(run.nothing());
  });

  test("3: SEO-Bot offline during registration: released, pending, stamped on resume", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const run = await build(owner, await imported(owner.id, [id]));
    assert.equal(await run.emit(await offline()), undefined, "the released site stays released");
    assert.equal(run.pending()?.reason.class, "transport_error");
    const sealed = await run.handoff();
    assert.equal(await run.resume(), undefined);
    assert.deepEqual(await run.handoff(), sealed, "the same handoff");
    assert.deepEqual(await outcomes(run), ["stamped (no_baseline)"]);
    assert.equal(run.pending(), undefined);
    assert.equal((await actionOf(id)).metadata.release.releasedAt, run.readyAt);
  });

  test("4: the same handoff twice: already_stamped, and one window", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const run = await build(owner, await imported(owner.id, [id]));
    await run.emit();
    await sweep();
    // As after a crash between SEO-Bot's answer and its record here.
    await run.ctx.evidenceStore.retireRegistrationAck();
    run.ctx.stageResults = new Map();
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["already_stamped"]);
    assert.deepEqual(
      (await run.record())?.answers.map((answer) => answer.improvements[0]?.outcome),
      ["stamped", "already_stamped"],
    );
    await sweep();
    assert.equal((await windowsOf(owner.row)).length, 1);
  });

  test("5: the same id twice: refused by the importer and by the contract", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const twice = await importer(owner.id, [`--ids=${id},${id}`]);
    assert.equal(twice.code, 1);
    assert.match(twice.output, /is named twice/);
    assert.ok(twice.nothing());
    const snapshot = await imported(owner.id, [id]);
    snapshot.proposals.push(snapshot.proposals[0] as ImprovementSnapshot["proposals"][number]);
    const error = await (await build(owner, snapshot)).emit();
    assert.ok(error instanceof BuildError);
    assert.match(error.message, /improvement_refs repeats/);
    assert.equal((await actionOf(id)).metadata.release, undefined);
  });

  test("6: two releases claim one proposal at once: exactly one gets it", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const snapshot = await imported(owner.id, [id]);
    const runs = [await build(owner, snapshot), await build(owner, snapshot, newTitle("New"))];
    const errors = await Promise.all(runs.map((run) => run.emit()));
    const answers = await Promise.all(
      runs.map(async (run, index) => {
        const error = errors[index];
        // The older of the two may arrive last; SEO-Bot then refuses it whole.
        if (error) {
          assert.match((error as Error).message, /\(409\).*superseded/);
          return "superseded";
        }
        // Both sealed in one millisecond: the next test is about that.
        if (run.pending()?.reason.class === "improvements_unanswered") await run.resume();
        return (await outcomes(run))[0]?.split(" ")[0];
      }),
    );
    assert.equal(answers.filter((answer) => answer === "stamped").length, 1, String(answers));
    assert.ok(
      answers.includes("released_elsewhere") || answers.includes("superseded"),
      String(answers),
    );
    // And in order, without the race: the second one hears that the first has it.
    const later = await build(owner, snapshot, newTitle("Newer"));
    assert.equal(await later.emit(), undefined);
    assert.deepEqual(await outcomes(later), ["released_elsewhere"]);
    await sweep();
    assert.equal((await windowsOf(owner.row)).length, 1);
  });

  test("6, sealed in the same instant: no answer for the second one, pending, answered on resume", async (t) => {
    const owner = await client();
    const id = await propose(owner.row);
    const snapshot = await imported(owner.id, [id]);
    const [first, second] = [
      await build(owner, snapshot),
      await build(owner, snapshot, newTitle("New")),
    ];
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    await first.emit();
    assert.equal(await second.emit(), undefined);
    t.mock.timers.reset();
    assert.equal((await first.handoff()).emitted_at, (await second.handoff()).emitted_at);
    assert.deepEqual(await outcomes(first), ["stamped (no_baseline)"]);
    assert.deepEqual(await outcomes(second), []);
    assert.equal(second.pending()?.reason.class, "improvements_unanswered");
    assert.equal(await second.resume(), undefined);
    assert.deepEqual(await outcomes(second), ["released_elsewhere"]);
    assert.equal(second.pending(), undefined);
  });

  test("7: the acceptance is taken back after the import: not_approved", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const snapshot = await imported(owner.id, [id]);
    await press(`withdraw-acceptance/${id}`);
    await press(`reject/${id}`);
    const run = await build(owner, snapshot);
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["not_approved"]);
    assert.equal(run.pending(), undefined, "the site is registered all the same");
    const again = await importer(owner.id, [`--ids=${id}`]);
    assert.equal(again.code, 1);
    assert.match(again.output, /no accepted proposal/);
  });

  test("8: the proposal is edited after the import: changed_since_import, the good one stamped", async () => {
    const owner = await client();
    const [edited, good] = [await propose(owner.row), await propose(owner.row, { keyword: "x" })];
    const snapshot = await imported(owner.id, [edited, good]);
    await db.query("UPDATE action_log SET rationale = 'Another reason' WHERE id = $1", [edited]);
    const run = await build(owner, snapshot);
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["changed_since_import", "stamped (no_baseline)"]);
  });

  test("9: another client's proposal: not importable, and `unknown` when named anyway", async () => {
    const [owner, other] = [await client(), await client()];
    const foreign = await propose(other.row);
    const refused = await importer(owner.id, [`--ids=${foreign}`]);
    assert.equal(refused.code, 1);
    assert.match(refused.output, /lists no accepted proposal/);
    assert.ok(refused.nothing());
    const forged = snapshotOf([proposal(foreign, { client_id: owner.id, site: owner.site })]);
    const run = await build(owner, forged);
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["unknown"]);
    assert.equal((await actionOf(foreign)).metadata.release, undefined);
  });

  test("10: a preview names no proposal and leaves the last production release alone", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const snapshot = await imported(owner.id, [id]);
    const first = await build(owner);
    await first.emit();
    const before = (await configOf(owner.row)).config.last_production_release;
    assert.equal(before.contractId, (await first.handoff()).contract_id);

    const preview = await build(owner, snapshot, {
      ...newTitle("Preview"),
      deployment: { target: "preview", reportedTarget: null, readyAt: new Date().toISOString() },
    });
    assert.equal(await preview.emit(), undefined);
    assert.equal((await preview.handoff()).release?.target, "preview");
    assert.equal((await preview.handoff()).improvement_refs, undefined);
    assert.match((await preview.record())?.not_sent?.reason ?? "", /a preview/);
    assert.deepEqual((await configOf(owner.row)).config.last_production_release, before);
    assert.equal((await actionOf(id)).metadata.release, undefined);
  });

  test("11: an identical page: page_unchanged; a changed one: stamped without a label", async () => {
    const owner = await client();
    await (await build(owner)).emit();
    const ids = [await propose(owner.row), await propose(owner.row, { page: "/contact" })];
    const run = await build(owner, await imported(owner.id, ids), {
      pages: { "/contact": { title: "Talk to a roofer" } },
    });
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), [
      "page_unchanged (/services is identical to the last production release)",
      "stamped",
    ]);
  });

  test("a speed repair: it ships though no word of the page changed, and its measurement opens", async () => {
    const owner = await client();
    await (await build(owner)).emit();
    const description =
      "Repair the load time of /services/: LCP is 3900 ms at the 75th percentile on phones";
    const id = await propose(owner.row, {
      action: "page_speed_optimization",
      module: "web-vitals",
      description,
    });
    const snapshot = await imported(owner.id, [id]);
    assert.equal(snapshot.proposals[0]?.action, "page_speed_optimization");
    assert.equal(snapshot.proposals[0]?.untrusted_text.description, description);
    const run = await build(owner, snapshot);
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["stamped (operator_declared)"]);
    const { contract_id: contractId } = await run.handoff();
    assert.deepEqual((await actionOf(id)).metadata.release, {
      contractId,
      releasedAt: run.readyAt,
    });
    await sweep();
    assert.deepEqual(
      (await windowsOf(owner.row)).map(({ status }) => status),
      ["measuring"],
    );
  });

  test("13: an SEO-Bot from before the loop: pending until a newer one answers", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const older = await altered((body) => {
      delete body.improvements;
    });
    try {
      const run = await build(owner, await imported(owner.id, [id]));
      assert.equal(await run.emit(older.url), undefined);
      assert.equal(run.pending()?.reason.class, "improvements_unanswered");
      assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
      await run.resume(older.url);
      assert.equal(run.pending()?.reason.class, "improvements_unanswered");
      assert.equal(await run.resume(), undefined);
      assert.equal(run.pending(), undefined);
      // The double only hid the answer: SEO-Bot itself had stamped at the first call.
      assert.deepEqual(await outcomes(run), ["already_stamped"]);
    } finally {
      await older.close();
    }
  });

  test("14: contract versions differ: the import is refused with the reason", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const other = await altered((body) => {
      body.contract_digest = "d".repeat(64);
    });
    try {
      const run = await importer(owner.id, [`--ids=${id}`], other.url);
      assert.equal(run.code, 1);
      assert.match(run.output, /under bot-interop contract d{64}.*from the same contract/);
      assert.ok(run.nothing());
    } finally {
      await other.close();
    }
  });

  test("15: markup, commands and terminal codes in a proposal stay text", async () => {
    const owner = await client();
    const id = await propose(owner.row, {
      description:
        "<script>alert(1)</script> $(reboot) \u001b[2J\u202Egnp\nImprovement forged: stamped",
    });
    const listed = await importer(owner.id, ["--list"]);
    const text = "      | <script>alert(1)</script> $(reboot) [2Jgnp";
    assert.ok(listed.output.split("\n").includes(text), listed.output);
    assert.ok(listed.output.split("\n").includes("      | Improvement forged: stamped"));
    assert.equal(
      [...listed.output].some((character) => "\u001b\u202E".includes(character)),
      false,
    );
    const snapshot = await imported(owner.id, [id]);
    const run = await build(owner, snapshot);
    assert.equal(await run.emit(), undefined);
    assert.doesNotMatch(JSON.stringify(await run.handoff()), /script|reboot/, "only ids are sent");
    assert.deepEqual(await outcomes(run), ["stamped (no_baseline)"]);
  });

  test("a link the live site lacks: imported with its page, stamped by the release, measured from it", async () => {
    // As SEO-Bot's planner stores one: no keyword and no value, the edit is in the description.
    const owner = await client();
    const description = "On /services, add a link in the page's content to /contact.";
    const id = await propose(owner.row, {
      module: "web-vitals",
      action: "internal_link_add",
      description,
    });
    const snapshot = await imported(owner.id, [id]);
    const [found] = snapshot.proposals;
    assert.equal(found?.action, "internal_link_add");
    assert.deepEqual(found?.target, { page: "/services" });
    assert.equal(found?.untrusted_text.description, description);

    const run = await build(owner, snapshot);
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["stamped (no_baseline)"]);
    const { contract_id: contractId } = await run.handoff();
    assert.deepEqual((await actionOf(id)).metadata.release, {
      contractId,
      releasedAt: run.readyAt,
    });
    await sweep();
    assert.deepEqual(
      (await windowsOf(owner.row)).map((window) => window.status),
      ["measuring"],
    );
  });

  test("16: two clients on one PostHog project are each mapped to it, by number alone", async () => {
    const owners = [await client(), await client()];
    process.env.PUBLIC_POSTHOG_KEY = "phc_loopPublicKey";
    process.env.PUBLIC_POSTHOG_PROJECT_ID = "4711";
    try {
      for (const owner of owners) {
        const run = await build(owner);
        assert.equal(await run.emit(), undefined);
        assert.equal((await run.handoff()).analytics?.project_id, "4711");
        const stored = await configOf(owner.row);
        assert.equal(stored.posthog_project_id, "4711");
        assert.equal(stored.config.analytics_mapping.status, "stored");
        assert.doesNotMatch(JSON.stringify(stored), /phc_/);
      }
    } finally {
      delete process.env.PUBLIC_POSTHOG_KEY;
      delete process.env.PUBLIC_POSTHOG_PROJECT_ID;
    }
  });

  test("17: the release is withdrawn: the window closes, and the proposal can ship again", async () => {
    const owner = await client();
    const id = await propose(owner.row);
    const first = await build(owner, await imported(owner.id, [id]));
    await first.emit();
    await sweep();
    await press(`withdraw-release/${id}`);
    assert.deepEqual(
      (await windowsOf(owner.row)).map((window) => window.status),
      ["inconclusive"],
    );
    const again = await build(owner, await imported(owner.id, [id]));
    assert.equal(await again.emit(), undefined);
    assert.deepEqual(await outcomes(again), ["stamped (no_baseline)"]);
    await sweep();
    assert.deepEqual(
      (await windowsOf(owner.row)).map((window) => window.status),
      ["inconclusive", "measuring"],
    );
  });

  /* ---------------- geography ---------------- */

  const ask = async <T>(message: object): Promise<T> => {
    const answer = nextMessage<T & { error?: string }>();
    seoBot.send(message);
    const result = await answer;
    assert.equal(result.error, undefined, result.error);
    return result;
  };
  const organic = (domain: string, rank: number, path = "/") => ({
    type: "organic",
    rank_absolute: rank,
    url: `https://${domain}${path}`,
    title: domain,
    description: "",
  });
  /** Three ranking jobs, 15 days apart. Returns the places DataForSEO was asked about. */
  async function rankForAMonth(row: string, results: Record<string, object[]>) {
    const places: string[][] = [];
    for (let check = 0; check < 3; check += 1) {
      for (const table of ["serp_rankings", "competitor_snapshots", "local_visibility"])
        await db.query(
          `UPDATE ${table} SET checked_at = checked_at - interval '15 days' WHERE client_id = $1`,
          [row],
        );
      const { asked } = await ask<{ asked: Array<{ url: string; location_name: string }> }>({
        rank: { client: row, results },
      });
      assert.ok(asked.every((request) => request.url.endsWith("/organic/live/advanced")));
      places.push(asked.map((request) => request.location_name));
    }
    return places;
  }
  const KEYWORD = "supplemental insurance";
  const OTHER_KEYWORD = "accident insurance";
  const locatedSpec = (model: string, geography: DomainSpec["geography"]) => ({
    geography,
    business_facts: { service_area_model: model },
    seo_contract: {
      target_keywords: [KEYWORD, OTHER_KEYWORD],
      route_targets: [
        {
          target_page: "/services",
          keywords: [KEYWORD, OTHER_KEYWORD],
          cluster_name: "Supplemental insurance",
          intent: "commercial",
        },
      ],
    } as DomainSpec["seo_contract"],
  });

  test("18: a declared state where nobody finds the client reaches its compiled page", {
    skip: process.env[COMPILER_ROOT_ENV]
      ? false
      : `${COMPILER_ROOT_ENV} is not set: name the pinned compiler checkout`,
  }, async () => {
    const owner = await client();
    const spec = locatedSpec("state_based", { states: ["TN", "KY"], primary_state: "TN" });
    /** The site compiled with this copy on /services, as the release reads its pages. */
    const compiledWith = async (copy: string) => {
      const ctx = fixtureContext({
        ...spec,
        client_id: owner.id,
        seo_contract: { ...spec.seo_contract, site_url: `https://${owner.site}` },
      });
      contexts.push(ctx);
      ctx.generatedContent.set("/services:service-list", copy);
      await realizeCompilerPathFixture(ctx);
      return Object.fromEntries(
        realizedSiteData(ctx.outputDir).content.map((page) => [
          page.path,
          { text: JSON.stringify(page.sections) },
        ]),
      );
    };

    // 1. The declared geography arrives, without an office nobody declared.
    const before = await compiledWith("We sell supplemental plans.");
    const first = await build(owner, undefined, { pages: before }, spec);
    assert.equal(await first.emit(), undefined);
    const { config } = await configOf(owner.row);
    assert.equal(config.geography.service_area_model, "state_based");
    assert.deepEqual(config.geography.states_served, ["TN", "KY"]);
    assert.deepEqual(config.geography.physical_locations, []);
    assert.equal(config.targetKeywords[0].targetPage, "/services");

    // 2. Two keywords, two searches a run: one state each, and never the whole country.
    const places = await rankForAMonth(owner.row, {
      "Tennessee,United States": [organic(owner.site, 3, "/services")],
      "Kentucky,United States": [organic("rival.example", 1)],
    });
    assert.deepEqual(
      places.map((run) => run.sort()),
      Array(3).fill(["Kentucky,United States", "Tennessee,United States"]),
    );

    // 3. One proposal, about Kentucky, for the page that exists. It waits for the operator.
    await ask({ triage: owner.row });
    const { rows } = await db.query(
      "SELECT id, action, status, description, metadata FROM action_log WHERE client_id = $1",
      [owner.row],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, "content_rewrite");
    assert.equal(rows[0].status, "pending_approval");
    assert.equal(rows[0].metadata.clientUrl, "/services");
    assert.match(rows[0].description, /Places: Kentucky\. Listed there instead: rival\.example/);
    assert.doesNotMatch(rows[0].description, /Tennessee/);
    assert.match((await importer(owner.id, ["--list"])).output, /No accepted proposal/);

    // 4. Approved, imported, and answered by a compiled page.
    await press(`approve/${rows[0].id}`);
    const listed = await importer(owner.id, ["--list"]);
    assert.match(listed.output.replace(/\n\s*\|?\s*/g, " "), /Places: Kentucky/);
    const answered = "Licensed in Kentucky and Tennessee. We sell supplemental plans in both.";
    const after = await compiledWith(answered);
    assert.ok(after["/services"]?.text.includes(answered), "the compiled page carries the copy");
    assert.deepEqual(Object.keys(after), Object.keys(before), "no page was added for Kentucky");
    const snapshot = await imported(owner.id, [rows[0].id]);
    const second = await build(owner, snapshot, { pages: after }, spec);

    // 5. SEO-Bot finds the page changed, stamps the proposal and opens its measurement.
    assert.equal(await second.emit(), undefined);
    assert.deepEqual(await outcomes(second), ["stamped"]);
    await sweep();
    const measured = await db.query(
      `SELECT e.status, e.target_metric, o.evidence #>> '{signals,0,evidence,place}' AS place
         FROM intelligence_experiments e
         JOIN intelligence_decisions d ON d.id = e.decision_id
         JOIN intelligence_opportunities o ON o.id = d.opportunity_id
         WHERE e.client_id = $1`,
      [owner.row],
    );
    assert.deepEqual(measured.rows, [
      { status: "measuring", target_metric: "serp_position", place: "Kentucky" },
    ]);
  });

  test("19: a remote-first client is measured in the whole country and gets no local finding", async () => {
    const owner = await client();
    const spec = locatedSpec("remote_first", { states: ["TN"], primary_state: "TN" });
    assert.equal(await (await build(owner, undefined, {}, spec)).emit(), undefined);
    const places = await rankForAMonth(owner.row, {
      "United States": [organic("rival.example", 1)],
    });
    assert.deepEqual(places, Array(3).fill(["United States", "United States"]));
    await ask({ triage: owner.row });
    const { rows } = await db.query("SELECT id FROM action_log WHERE client_id = $1", [owner.row]);
    assert.deepEqual(rows, []);
  });

  test("20: a question an answer engine does not cite the site for: proposed, accepted, built into the page, released", {
    skip: process.env.L9_SEMANTIC_COMPILER_ROOT
      ? false
      : "L9_SEMANTIC_COMPILER_ROOT is not set: install the pinned semantic compiler",
  }, async () => {
    const id = "quantumaipartners_com";
    const site = "www.quantumaipartners.com";
    const page = "/revops";
    const { rows } = await db.query(
      `INSERT INTO clients (name, domain, industry, config)
       VALUES ($1, $1, 'consulting', $2) RETURNING id`,
      // As registration stores a domain: without www.
      [site.replace("www.", ""), { canonicalClientId: id }],
    );
    const owner = { id, site, row: rows[0].id as string };

    // SEO-Bot's evidence: a recorded run, one question cited and one not.
    const cited = "What is revenue operations?";
    const uncited = "Who sets up revenue operations?";
    await db.query(
      `INSERT INTO job_executions (client_id, job_name, status, started_at)
       VALUES ($1, 'aeo:check-citations:evidence', 'completed', now() - interval '3 days')`,
      [owner.row],
    );
    for (const query of [cited, uncited])
      await db.query(
        `INSERT INTO aeo_citations (client_id, query, platform, cited, checked_at)
         VALUES ($1, $2, 'perplexity', $3, now() - interval '2 days')`,
        [owner.row, query, query === cited],
      );
    const draft = { question: uncited, answer: "Quantum AI Partners sets up revenue operations." };
    const answer = nextMessage<{ id: string }>();
    seoBot.send({
      faq: {
        clientId: owner.row,
        routeId: "revops",
        pageUrl: `https://${site}${page}`,
        platform: "perplexity",
        drafts: [draft],
      },
    });
    const { id: proposalId } = await answer;

    // Nothing leaves SEO-Bot before the operator accepts it.
    const early = await importer(owner.id, [`--ids=${proposalId}`]);
    assert.equal(early.code, 1, early.output);
    assert.ok(early.nothing());
    await press(`approve/${proposalId}`);
    const snapshot = await imported(owner.id, [proposalId]);
    const [accepted, ...others] = snapshot.proposals;
    assert.ok(accepted);
    assert.equal(others.length, 0);
    assert.equal(accepted.action, "faq_content_add");
    assert.equal(accepted.target.page, page);
    assert.equal(
      accepted.evidence_refs.filter((ref) => ref.kind === "answer_engine_observation").length,
      1,
      "the un-cited question is its evidence, the cited one is not",
    );

    // The person's edit: the accepted text, word for word, in the page's own content.
    const [, question, reply] =
      /^Q: (.+)\nA: (.+)$/.exec(accepted.untrusted_text.proposed_value ?? "") ?? [];
    assert.deepEqual({ question, answer: reply }, draft);
    const ctx = qapContext();
    contexts.push(ctx);
    ctx.buildIntent = "REDESIGN_IMPROVE";
    // The client's own spec, and the lead evidence its committed request pins.
    const committed = await committedContext("semantic/quantumaipartners_com.semantic-spec.yaml");
    ctx.domainSpec = committed.domainSpec;
    ctx.leadCaptureVerification = committed.leadCaptureVerification;
    ctx.contactActionVerification = committed.contactActionVerification;
    const routes = ctx.structuredContentPackage?.payload.routes ?? [];
    const edited = routes.find((route) => route.path === page);
    assert.ok(edited);
    edited.faqs.push(draft);
    ctx.websiteBlueprint = {
      payload: {
        routes: routes.map(({ route_id, faqs }) => ({
          route_id,
          sections: faqs.length > 0 ? [{ component_class: "faq" }] : [],
        })),
      },
    } as unknown as BuildContext["websiteBlueprint"];
    const logo = "locked-quantum-logo.jpg";
    const logoPath = resolve("realized/sce-gdr-02/quantumaipartners_com.v1/public/images", logo);
    const bytes = readFileSync(logoPath);
    ctx.resolvedImages = new Map([
      [
        "global:logo",
        {
          slotId: "locked-quantum-logo",
          placement: "global:logo",
          source: "provided",
          absolutePath: logoPath,
          outputFileName: logo,
          altText: "Quantum AI Partners official logo",
          mimeType: "image/jpeg",
          width: 1254,
          height: 1254,
          byteLength: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          disposition: "approved-client-owned",
        } as ResolvedImageAsset,
      ],
    ]);
    await new RedesignSchemaSerializerStage().run(ctx);
    // The committed redirect map covers this client's old addresses; no crawl is replayed here.
    ctx.buildIntent = "COPY";
    await new CompilerRealizationStage({
      requestPath: "semantic/sce-gdr-02/quantumaipartners_com.v1.compile-request.yaml",
    }).run(ctx);
    const built = await compilerPipeline({ root: process.cwd(), config: {} as never }).build(
      ctx.outputDir,
      mkdtempSync(join(work, "site-")),
    );
    assert.ok("dist" in built, JSON.stringify(built));
    const { dist } = built as { dist: string };
    const pageAt = (path: string) =>
      extractPage(readFileSync(join(dist, path, "index.html"), "utf8"));
    const asked = (path: string) =>
      pageAt(path)
        .jsonLd.map((block) => JSON.parse(block) as Record<string, unknown>)
        .filter((entry) => entry["@type"] === "FAQPage")
        .flatMap((entry) => entry.mainEntity as { name: string }[])
        .map(({ name }) => name);
    assert.deepEqual(
      asked(page),
      edited.faqs.map((faq) => faq.question),
    );
    // The page without its scripts: after each opening, only what follows the closing tag.
    const [before, ...scripts] = readFileSync(join(dist, page, "index.html"), "utf8").split(
      /<script\b/i,
    );
    const html = [
      before,
      ...scripts.map((part) =>
        part
          .split(/<\/script\b/i)
          .slice(1)
          .join(""),
      ),
    ].join("");
    for (const text of [draft.question, draft.answer]) assert.ok(html.includes(text), text);
    for (const route of routes)
      if (route.path !== page) assert.ok(!asked(route.path).includes(draft.question), route.path);

    // The release that ships the page stamps the proposal, and only that.
    const run = await build(
      owner,
      snapshot,
      {},
      {
        routes: [
          { slug: "/", title: "Home", components: ["hero"] },
          { slug: page, title: "RevOps", components: ["faq"] },
        ],
      },
    );
    assert.equal(await run.emit(), undefined);
    assert.deepEqual(await outcomes(run), ["stamped (no_baseline)"]);
    assert.equal((await actionOf(proposalId)).metadata.release.releasedAt, run.readyAt);
  });

  /* ---------------- search and behaviour, followed to a verdict ---------------- */

  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  type SearchPage = [path: string, clicks: number, impressions: number, position: number];
  /** Google Search Console days as SEO-Bot stores them. Fixtures: no Google is asked. */
  async function searchDays(
    owner: { row: string; site: string },
    from: number,
    to: number,
    pages: SearchPage[],
  ) {
    for (let offset = from; offset <= to; offset += 1) {
      const rows = [
        ["total", "", 0, 0, 5],
        ...pages.map(([path, ...figures]) => ["page", `https://${owner.site}${path}`, ...figures]),
      ];
      for (const [dimension, key, clicks, impressions, position] of rows)
        await db.query(
          `INSERT INTO search_console_daily (client_id, property, date, dimension, key, key_hash,
             clicks, impressions, ctr, position, fetched_at)
           VALUES ($1, $2, $3, $4, $5::text, md5($5::text), $6, $7, 0, $8, now())`,
          [
            owner.row,
            `sc-domain:${owner.site}`,
            day(offset),
            dimension,
            key,
            dimension === "total" ? pages.reduce((sum, page) => sum + page[1], 0) : clicks,
            dimension === "total" ? pages.reduce((sum, page) => sum + page[2], 0) : impressions,
            position,
          ],
        );
    }
  }
  const proposalsOf = async (row: string) =>
    (
      await db.query(
        "SELECT id, action, status, description, metadata FROM action_log WHERE client_id = $1",
        [row],
      )
    ).rows;
  /**
   * SEO-Bot's attribution job as it runs `days` from now, and what it said of this client. The
   * job judges everyone's experiments, those the other cases left open included.
   */
  async function judge(row: string, days: number) {
    const { measured } = await ask<{
      measured: Array<{
        experimentId: string;
        verdict: string;
        learnings: string;
        opportunityStatus: string;
      }>;
    }>({ measure: new Date(Date.now() + days * DAY).toISOString() });
    const { rows } = await db.query(
      "SELECT id FROM intelligence_experiments WHERE client_id = $1",
      [row],
    );
    const own = new Set(rows.map(({ id }) => id));
    return measured.filter(({ experimentId }) => own.has(experimentId));
  }
  const metricsOf = async (row: string) =>
    (
      await db.query(
        `SELECT target_metric AS metric, entity_id AS entity, status
         FROM intelligence_experiments WHERE client_id = $1`,
        [row],
      )
    ).rows;

  test("21: a page people see in Google and do not click: proposed, released with a new title, judged by its clicks", async () => {
    const owner = await client();
    const first = await build(owner);
    assert.equal(await first.emit(), undefined);
    const peers: SearchPage[] = ["/a", "/b", "/c"].map((path) => [path, 10, 100, 3]);
    await searchDays(owner, -30, -3, [...peers, ["/services", 1, 100, 3]]);

    // One proposal, however often the finding is made, and nothing to import before a person accepts it.
    await ask({ triage: owner.row });
    await ask({ triage: owner.row });
    const [found, ...others] = await proposalsOf(owner.row);
    assert.equal(others.length, 0);
    assert.equal(found.action, "meta_title_update");
    assert.equal(found.status, "pending_approval");
    assert.match(found.description, /1\.0% of people who saw it in Google clicked it/);
    assert.match((await importer(owner.id, ["--list"])).output, /No accepted proposal/);
    await press(`approve/${found.id}`);
    const snapshot = await imported(owner.id, [found.id]);
    assert.deepEqual(snapshot.proposals[0]?.target, { page: "/services" });

    const second = await build(owner, snapshot, newTitle("Roof repair prices, explained"));
    assert.equal(await second.emit(), undefined);
    assert.deepEqual(await outcomes(second), ["stamped"]);
    await sweep();
    assert.deepEqual(await metricsOf(owner.row), [
      { metric: "page_search_ctr", entity: "/services", status: "measuring" },
    ]);

    // Google is days behind: with the window closed and its last days missing, no verdict yet.
    await searchDays(owner, -2, 20, [...peers, ["/services", 6, 100, 3]]);
    assert.deepEqual(await judge(owner.row, 29), []);
    await searchDays(owner, 21, 30, [...peers, ["/services", 6, 100, 3]]);
    const measured = await judge(owner.row, 33);
    assert.deepEqual(
      measured.map(({ verdict, opportunityStatus }) => ({ verdict, opportunityStatus })),
      [{ verdict: "improved", opportunityStatus: "resolved" }],
    );
    assert.match(measured[0]?.learnings ?? "", /page_search_ctr on \/services improved/);
    assert.deepEqual(await judge(owner.row, 34), [], "a verdict is given once");
  });

  test("22: visitors from Google who do nothing: a new next step in the compiled page, judged by what they did", {
    skip: process.env[COMPILER_ROOT_ENV]
      ? false
      : `${COMPILER_ROOT_ENV} is not set: name the pinned compiler checkout`,
  }, async () => {
    const owner = await client();
    const landings = async (from: number, to: number, acted: number) => {
      for (let offset = from; offset <= to; offset += 1)
        for (const [path, actions] of [
          ["/services", acted],
          ["/contact", 6],
        ] as const)
          await db.query(
            `INSERT INTO page_engagement (client_id, page_path, period, measured_on, landings)
             VALUES ($1, $2, $3::text, $3::date, $4)`,
            [
              owner.row,
              path,
              day(offset),
              JSON.stringify([
                { channel: "Organic Search", device: "Mobile", sessions: 40, acted: actions },
              ]),
            ],
          );
    };
    const compiledWith = async (copy: string) => {
      const ctx = fixtureContext({
        client_id: owner.id,
        seo_contract: { site_url: `https://${owner.site}` } as DomainSpec["seo_contract"],
      });
      contexts.push(ctx);
      ctx.generatedContent.set("/services:service-list", copy);
      await realizeCompilerPathFixture(ctx);
      return Object.fromEntries(
        realizedSiteData(ctx.outputDir).content.map((page) => [
          page.path,
          { text: JSON.stringify(page.sections) },
        ]),
      );
    };
    const before = await compiledWith("We repair roofs.");
    assert.equal(await (await build(owner, undefined, { pages: before })).emit(), undefined);
    await landings(-14, -1, 0);
    await ask({ triage: owner.row });
    const [found, ...others] = await proposalsOf(owner.row);
    assert.equal(others.length, 0);
    assert.equal(found.action, "cta_copy_rewrite");
    assert.match(found.description, /0 of 560 visits that started here from Google/);

    // It is this client's: another one has nothing to import.
    const other = await client();
    assert.match((await importer(other.id, ["--list"])).output, /No accepted proposal/);
    await press(`approve/${found.id}`);
    const snapshot = await imported(owner.id, [found.id]);
    const step = "Tell us the roof's age and we will say what a repair involves.";
    const after = await compiledWith(`We repair roofs. ${step}`);
    assert.ok(after["/services"]?.text.includes(step), "the compiled page carries the next step");
    assert.deepEqual(Object.keys(after), Object.keys(before));
    const release = await build(owner, snapshot, { pages: after });
    assert.equal(await release.emit(), undefined);
    assert.deepEqual(await outcomes(release), ["stamped"]);
    await sweep();
    await landings(0, 28, 8);
    const measured = await judge(owner.row, 30);
    assert.deepEqual(
      measured.map(({ verdict }) => verdict),
      ["improved"],
    );
    assert.deepEqual(await metricsOf(owner.row), [
      { metric: "landing_action_rate", entity: "/services", status: "measured" },
    ]);
  });

  test("23: a proposal turned down is never importable, and is not proposed again while its finding is fresh", async () => {
    const owner = await client();
    const peers: SearchPage[] = ["/a", "/b", "/c"].map((path) => [path, 10, 100, 3]);
    await searchDays(owner, -30, -3, [...peers, ["/services", 1, 100, 3]]);
    await ask({ triage: owner.row });
    const [found] = await proposalsOf(owner.row);
    await press(`reject/${found.id}`);
    const run = await importer(owner.id, [`--ids=${found.id}`]);
    assert.equal(run.code, 1, run.output);
    assert.ok(run.nothing());
    await ask({ triage: owner.row });
    assert.equal((await proposalsOf(owner.row)).length, 1);
  });
});
