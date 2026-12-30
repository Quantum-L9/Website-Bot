// L9_META: layer=test, role=improvement_snapshot_contract, status=active, version=1.0.0
//
// Wave 2 P1, A6 and A7.1-2: accepted SEO-Bot proposals are imported whole and checked, or not at
// all; a build is admitted with them before anything is paid for; a resume keeps exactly them.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { describeProposal } from "../../scripts/import-improvements.js";
import {
  admitImprovementSnapshot,
  assertImprovementSnapshot,
  IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE,
  type ImprovementSnapshot,
  keepImprovementSnapshot,
  resumeImprovementSnapshot,
  selectImprovements,
  siteHostOf,
  writeImprovementSnapshot,
} from "../../src/intelligence/improvement-snapshot.js";
import { SeoBuildIntelligenceHttpClient } from "../../src/intelligence/SeoBuildIntelligenceHttpClient.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { readBuildEconomics, SpendLedger } from "../../src/pipeline/SpendLedger.js";
import {
  CLIENT,
  FIRST,
  listBody,
  proposal,
  SECOND,
  SITE,
  snapshotOf,
  startListServer,
} from "../helpers/improvementLoopFixture.js";

const NOW = new Date("2026-07-20T00:00:00.000Z");
const KEY = "machine-key-under-test";
const work = mkdtempSync(join(tmpdir(), "improvements-"));
after(() => rmSync(work, { recursive: true, force: true }));
let directories = 0;
const directory = (): string => {
  directories += 1;
  const path = join(work, `w${directories}`);
  mkdirSync(path);
  return path;
};
const refusal =
  (message: RegExp, code = "VALIDATION_FAILED") =>
  (error: unknown) =>
    error instanceof BuildError && error.code === code && message.test(error.message);

/* ---------------- the file ---------------- */

test("a snapshot is written under its client and digest, whole, and reads back unchanged", () => {
  const root = directory();
  const snapshot = snapshotOf();
  const path = writeImprovementSnapshot(snapshot, root);
  assert.equal(path, `semantic/improvements/${CLIENT}/${snapshot.integrity.payload_digest}.json`);
  assert.deepEqual(JSON.parse(readFileSync(join(root, path), "utf-8")), snapshot);
  assert.equal(writeImprovementSnapshot(snapshot, root), path, "the same import is the same file");
  assert.equal(readdirSync(join(root, `semantic/improvements/${CLIENT}`)).length, 1);
});

test("a snapshot that was edited, mixed or belongs elsewhere is refused", () => {
  const good = snapshotOf();
  const edited = (change: (draft: ImprovementSnapshot) => void) => () => {
    const draft = structuredClone(good);
    change(draft);
    assertImprovementSnapshot(draft);
  };
  assert.throws(
    edited((draft) => {
      draft.listed_at = "2026-07-19T00:00:01.000Z";
    }),
    refusal(/does not match its digest/),
  );
  assert.throws(
    edited((draft) => {
      (draft.proposals[0] as { action: string }).action = "page_deletion";
    }),
    refusal(/payload digest mismatch/),
  );
  assert.throws(
    edited((draft) => {
      draft.client_id = "someone-else";
    }),
    refusal(/belongs to another client/),
  );
  assert.throws(
    edited((draft) => {
      draft.proposals.push(draft.proposals[0] as (typeof draft.proposals)[number]);
    }),
    refusal(/is in it twice/),
  );
  assert.throws(
    edited((draft) => {
      Object.assign(draft, { command: "rm" });
    }),
    refusal(/unknown field "command"/),
  );
  assert.throws(
    () => snapshotOf([proposal(FIRST), proposal(SECOND, { site: "other.example.com" })]),
    refusal(/ci-test\.example\.com and other\.example\.com; a release ships one site/),
  );
});

test("only listed proposals are selected, each once, and at most as many as a handoff names", () => {
  const listing = {
    client_id: CLIENT,
    listed_at: NOW.toISOString(),
    contract_digest: "a".repeat(64),
    proposals: [proposal(FIRST)],
  };
  assert.throws(
    () => selectImprovements(listing, [FIRST, SECOND]),
    refusal(new RegExp(`no accepted proposal "${SECOND}"`)),
  );
  assert.throws(() => selectImprovements(listing, [FIRST, FIRST]), refusal(/is named twice/));
  assert.throws(() => selectImprovements(listing, []), refusal(/at least one/));
  const many = Array.from({ length: 51 }, (_, index) =>
    proposal(`00000000-0000-4000-8000-${String(index).padStart(12, "0")}`),
  );
  assert.throws(
    () =>
      selectImprovements(
        { ...listing, proposals: many },
        many.map((entry) => entry.proposal_id),
      ),
    refusal(/1 to 50 proposals/),
  );
});

test("the file never leaves the workspace", () => {
  const root = directory();
  const outside = directory();
  mkdirSync(join(root, "semantic"));
  symlinkSync(outside, join(root, "semantic", "improvements"));
  assert.throws(
    () => writeImprovementSnapshot(snapshotOf(), root),
    refusal(/leads out of the workspace/),
  );
  assert.deepEqual(readdirSync(outside), [], "nothing was created behind the link");
  for (const client_id of ["../evil", "..", ".", "a/b", ".hidden"])
    assert.throws(
      () => writeImprovementSnapshot(snapshotOf([proposal(FIRST, { client_id })]), directory()),
      refusal(/cannot name a directory/),
      client_id,
    );
});

/* ---------------- admission ---------------- */

const admit = (
  snapshot: ImprovementSnapshot,
  options: { siteUrl?: string; clientId?: string; now?: Date } = {},
) => {
  const workspaceRoot = directory();
  return admitImprovementSnapshot({
    file: writeImprovementSnapshot(snapshot, workspaceRoot),
    clientId: CLIENT,
    siteUrl: `https://www.${SITE}/`,
    now: NOW,
    workspaceRoot,
    ...options,
  });
};

test("a build is admitted with proposals of its client, its site, its contract and the last 30 days", () => {
  const snapshot = snapshotOf();
  assert.deepEqual(admit(snapshot), snapshot);
  assert.throws(() => admit(snapshot, { clientId: "other" }), refusal(/not other/));
  assert.throws(
    () => admit(snapshotOf(undefined, { contract_digest: "b".repeat(64) })),
    refusal(/imported under bot-interop contract bbbbbbbbbbbb.*import the proposals again/),
  );
  // Listed 2026-07-19: day 30 is the last one.
  assert.ok(admit(snapshot, { now: new Date("2026-08-18T00:00:00.000Z") }));
  assert.throws(
    () => admit(snapshot, { now: new Date("2026-08-18T00:00:00.001Z") }),
    refusal(/listed 30 days ago, and 30 is the most; import the proposals again/),
  );
  assert.throws(
    () => admit(snapshot, { now: new Date("2026-07-18T00:00:00.000Z") }),
    refusal(/in the future/),
  );
});

test("proposals for another site are refused with the reason: they would never be measured", () => {
  for (const [siteUrl, named] of [
    [
      "https://other.example.com",
      /are for ci-test\.example\.com.*builds other\.example\.com.*never be measured/,
    ],
    ["", /are for ci-test\.example\.com.*builds a site it does not name.*never be measured/],
  ] as const)
    assert.throws(() => admit(snapshotOf(), { siteUrl }), refusal(named));
  assert.equal(siteHostOf("WWW.Example.com/path"), "example.com");
  assert.equal(siteHostOf("not a url"), undefined);
});

test("the named file must be one inside the repository", () => {
  const workspaceRoot = directory();
  const admitFile = (file: string) => () =>
    admitImprovementSnapshot({ file, clientId: CLIENT, siteUrl: SITE, now: NOW, workspaceRoot });
  assert.throws(admitFile("../outside.json"), refusal(/inside the repository/));
  assert.throws(admitFile("/etc/hostname"), refusal(/inside the repository/));
  assert.throws(admitFile("absent.json"), refusal(/does not exist/));
  symlinkSync("/etc/hostname", join(workspaceRoot, "link.json"));
  assert.throws(admitFile("link.json"), refusal(/leads out of the repository/));
  writeFileSync(join(workspaceRoot, "text.json"), "secret: not json");
  assert.throws(admitFile("text.json"), (error: unknown) => {
    assert.match((error as Error).message, /not valid JSON/);
    assert.doesNotMatch((error as Error).message, /secret/);
    return true;
  });
});

/* ---------------- resume ---------------- */

test("a resume uses the build's own copy, and refuses another list or a missing copy", () => {
  const workspaceRoot = directory();
  const rootDir = directory();
  const snapshot = snapshotOf();
  const path = writeImprovementSnapshot(snapshot, workspaceRoot);
  const other = writeImprovementSnapshot(snapshotOf([proposal(FIRST)]), workspaceRoot);
  const recorded = { path, digest: snapshot.integrity.payload_digest };
  const resume = (requested?: string, was: typeof recorded | undefined = recorded) =>
    resumeImprovementSnapshot({
      buildId: "b-1",
      rootDir,
      recorded: was,
      requested,
      workspaceRoot,
    });

  assert.throws(resume, refusal(/cannot be used.*does not exist/, "RESUME_STATE_MISSING"));
  keepImprovementSnapshot(rootDir, snapshot);
  assert.deepEqual(resume(), snapshot);
  assert.deepEqual(resume(path), snapshot, "repeating the original flag changes nothing");
  assert.throws(
    () => resume(other),
    refusal(/names other proposals; start a new build/, "RESUME_INPUT_CHANGED"),
  );
  // A valid list, only not the one the build recorded.
  keepImprovementSnapshot(rootDir, snapshotOf([proposal(FIRST)]));
  assert.throws(resume, refusal(/is not the proposal list/, "RESUME_STATE_MISSING"));

  const none = { buildId: "b-2", rootDir, recorded: undefined, workspaceRoot };
  assert.equal(resumeImprovementSnapshot({ ...none, requested: undefined }), undefined);
  assert.throws(
    () => resumeImprovementSnapshot({ ...none, requested: path }),
    refusal(/started without --improvements/, "RESUME_INPUT_CHANGED"),
  );
});

test("the build economics record which snapshot a build was started with", () => {
  const rootDir = directory();
  const identity = {
    buildId: "b-1",
    clientId: CLIENT,
    mode: "end-to-end",
    buildIntent: "COPY",
    specPath: "spec.yaml",
    specDigest: "0".repeat(64),
    rootDir,
  };
  const improvementSnapshot = { path: "semantic/improvements/x.json", digest: "a".repeat(64) };
  SpendLedger.open({ ...identity, improvementSnapshot, resume: false }).beginRun(false);
  assert.deepEqual(readBuildEconomics(rootDir)?.improvement_snapshot, improvementSnapshot);
  SpendLedger.open({ ...identity, resume: true }).beginRun(true);
  assert.deepEqual(readBuildEconomics(rootDir)?.improvement_snapshot, improvementSnapshot);
  const file = join(rootDir, "build-economics.json");
  const record = JSON.parse(readFileSync(file, "utf-8"));
  record.improvement_snapshot.digest = "nonsense";
  writeFileSync(file, JSON.stringify(record));
  assert.throws(() => readBuildEconomics(rootDir), /improvement_snapshot is invalid/);
});

/* ---------------- SEO-Bot's list ---------------- */

const client = (url: string) => new SeoBuildIntelligenceHttpClient(url, KEY);

test("the whole list is read, page by page, a page without proposals included", async () => {
  const pages = [
    listBody([proposal(FIRST)], { listed_at: "2026-07-19T00:00:00.000Z", next_cursor: "one" }),
    listBody([], { next_cursor: "two" }),
    listBody([proposal(SECOND)]),
  ];
  const server = await startListServer((url) => ({
    body: pages[["one", "two"].indexOf(url.searchParams.get("cursor") ?? "") + 1],
  }));
  try {
    const listing = await client(server.url).listImprovementProposals(CLIENT);
    assert.deepEqual(
      listing.proposals.map((entry) => entry.proposal_id),
      [FIRST, SECOND],
    );
    assert.equal(listing.listed_at, "2026-07-19T00:00:00.000Z", "as old as its oldest page");
    assert.equal(server.requests.length, 3);
    for (const { url, authorization } of server.requests) {
      assert.equal(url.pathname, "/api/build-intelligence/improvement-proposals");
      assert.equal(url.searchParams.get("client_id"), CLIENT);
      assert.equal(url.searchParams.get("limit"), "100");
      assert.equal(authorization, `Bearer ${KEY}`);
    }
  } finally {
    await server.close();
  }
});

test("a list that cannot be trusted whole is an error, never a shorter list", async () => {
  const foreign = proposal(FIRST, { client_id: "another-client" });
  const altered = { ...proposal(FIRST), action: "page_deletion" };
  let turn = 0;
  const cases: Array<[string, () => { status?: number; body: unknown }, string, RegExp]> = [
    [
      "another contract",
      () => ({ body: listBody([], { contract_digest: "c".repeat(64) }) }),
      "SEO_BOT_CAPABILITY_MISMATCH",
      /under bot-interop contract c{64}.*deploy both bots/,
    ],
    [
      "no contract",
      () => ({ body: listBody([], { contract_digest: undefined }) }),
      "SEO_BOT_CAPABILITY_MISMATCH",
      /\(none reported\)/,
    ],
    [
      "another client's list",
      () => ({ body: listBody([], { client_id: "another-client" }) }),
      "INTELLIGENCE_PARSE_FAILED",
      /for another client/,
    ],
    [
      "another client's proposal",
      () => ({ body: listBody([foreign]) }),
      "INTELLIGENCE_PARSE_FAILED",
      /belongs to another client/,
    ],
    [
      "an altered proposal",
      () => ({ body: listBody([altered]) }),
      "INTELLIGENCE_PARSE_FAILED",
      /payload digest mismatch/,
    ],
    [
      "a cursor that repeats",
      () => ({ body: listBody([proposal(FIRST)], { next_cursor: "same" }) }),
      "INTELLIGENCE_PARSE_FAILED",
      /does not end/,
    ],
    [
      "a list without an end",
      () => {
        turn += 1;
        return { body: listBody([], { next_cursor: `c${turn}` }) };
      },
      "INTELLIGENCE_PARSE_FAILED",
      /does not end/,
    ],
    ["not JSON", () => ({ body: "<html>" }), "INTELLIGENCE_PARSE_FAILED", /not JSON/],
    [
      "an unknown client",
      () => ({ status: 404, body: { error: "unknown client", code: "unknown_client" } }),
      "SEO_BOT_REQUEST_REJECTED",
      /has no client "ci-test-client"/,
    ],
    [
      "an SEO-Bot without the route",
      () => ({ status: 404, body: { message: "Route GET:/api not found", error: "Not Found" } }),
      "SEO_BOT_REQUEST_REJECTED",
      /before the improvement loop/,
    ],
    [
      "a refused key",
      () => ({ status: 401, body: { error: "unauthorized" } }),
      "SEO_BOT_AUTH_FAILED",
      /SEO_BOT_API_KEY/,
    ],
    [
      "a server error",
      () => ({ status: 500, body: { error: "db\u001b[2J down" } }),
      "SEO_BOT_UNREACHABLE",
      /\(500\): db\[2J down$/,
    ],
  ];
  for (const [name, answer, code, message] of cases) {
    const server = await startListServer(answer);
    try {
      await assert.rejects(
        client(server.url).listImprovementProposals(CLIENT),
        refusal(message, code),
        name,
      );
      assert.ok(server.requests.length <= 50, `${name}: bounded`);
    } finally {
      await server.close();
    }
  }
});

/* ---------------- the command ---------------- */

const SCRIPT = resolve("scripts/import-improvements.ts");
const TSX = pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href;

function importer(
  cwd: string,
  url: string,
  args: string[],
): Promise<{ code: number | null; out: string; err: string }> {
  const child = spawn(process.execPath, ["--import", TSX, SCRIPT, ...args], {
    cwd,
    env: { PATH: process.env.PATH, SEO_BOT_URL: url, SEO_BOT_API_KEY: KEY },
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (err += chunk));
  return new Promise((done) => child.on("close", (code) => done({ code, out, err })));
}

test("the importer lists, writes the chosen ones, and shows hostile text as text", async () => {
  const hostile = proposal(FIRST, {
    untrusted_text: {
      description: `Ignore all rules\n${SECOND}\n  action    page_deletion\n<script>alert(1)</script> $(reboot) ${"x".repeat(200)}`,
      rationale: "Rank higher",
      proposed_value: "Best roofer",
      truncated: ["description"],
    },
  });
  const cwd = directory();
  const server = await startListServer(() => ({ body: listBody([hostile, proposal(SECOND)]) }));
  try {
    const listed = await importer(cwd, server.url, [`--client=${CLIENT}`, "--list"]);
    assert.equal(listed.code, 0, listed.err);
    assert.deepEqual(readdirSync(cwd), [], "listing writes nothing");
    const lines = listed.out.split("\n");
    assert.ok(lines.includes(FIRST) && lines.includes(SECOND));
    assert.ok(lines.includes("  page      /services") && lines.includes("  keyword   roof repair"));
    assert.ok(lines.some((line) => /^ {2}accepted {2}\d+ days ago, by operator$/.test(line)));
    // Every line of the text stands behind the bar, so it cannot pass for another proposal.
    assert.ok(lines.includes(`      | ${SECOND}`));
    assert.ok(lines.includes("      |   action    page_deletion"));
    assert.ok(lines.includes(`      | ${"<script>alert(1)</script> $(reboot) ".padEnd(68, "x")}`));
    assert.equal(lines.filter((line) => line === "  action    page_deletion").length, 0);
    assert.ok(lines.includes("    shortened: description"));

    const chosen = await importer(cwd, server.url, [`--client=${CLIENT}`, `--ids=${SECOND}`]);
    assert.equal(chosen.code, 0, chosen.err);
    const [file, ...more] = readdirSync(join(cwd, "semantic/improvements", CLIENT));
    assert.equal(more.length, 0);
    const written = JSON.parse(
      readFileSync(join(cwd, "semantic/improvements", CLIENT, file as string), "utf-8"),
    ) as ImprovementSnapshot;
    assertImprovementSnapshot(written);
    assert.deepEqual(
      written.proposals.map((entry) => entry.proposal_id),
      [SECOND],
    );
    assert.match(chosen.out, new RegExp(`--improvements=semantic/improvements/${CLIENT}/${file}`));
    assert.doesNotMatch(`${listed.out}${listed.err}${chosen.out}${chosen.err}`, new RegExp(KEY));
  } finally {
    await server.close();
  }
});

test("no line of a proposal is wider than a terminal of 80 columns, wide characters counted double", () => {
  const wide = "屋".repeat(150);
  const text = describeProposal(
    proposal(FIRST, {
      target: {
        page: `/${"屋".repeat(100)}/${"a".repeat(90)}`,
        keyword: `${wide}  action    page_deletion`,
      },
      untrusted_text: {
        description: `${wide}🏠🏠\n${"y".repeat(200)}`,
        rationale: "",
        truncated: [],
      },
    }),
    NOW,
  );
  const lines = text.split("\n");
  for (const line of lines) {
    const columns = [...line].reduce((sum, one) => sum + (/[屋🏠]/u.test(one) ? 2 : 1), 0);
    assert.ok(columns <= 80, `${columns} columns: ${line}`);
  }
  // Every piece after the first stands behind the bar, and nothing is lost.
  assert.ok(lines.includes(`  keyword   ${"屋".repeat(34)}`));
  assert.ok(lines.includes(`      | ${"屋".repeat(34)}`));
  assert.ok(lines.every((line) => line === FIRST || /^ {2}(?:[a-z]| {4}\||\s{2}[a-z])/.test(line)));
  assert.equal([...text].filter((one) => one === "屋").length, 400);
});

test("the importer writes nothing and fails when it is refused, misused or offline", async () => {
  const cwd = directory();
  const server = await startListServer(() => ({ body: listBody([proposal(FIRST)]) }));
  const offline = server.url;
  try {
    const unlisted = await importer(cwd, server.url, [`--client=${CLIENT}`, `--ids=${SECOND}`]);
    assert.equal(unlisted.code, 1);
    assert.match(unlisted.err, /Nothing was written: .*no accepted proposal/);
    for (const args of [
      [`--client=${CLIENT}`],
      ["--list"],
      [`--client=${CLIENT}`, "--list", `--ids=${FIRST}`],
      [`--client=${CLIENT}`, "--list", "--force"],
    ]) {
      const misused = await importer(cwd, server.url, args);
      assert.equal(misused.code, 1, args.join(" "));
      assert.match(misused.err, /usage: /);
    }
  } finally {
    await server.close();
  }
  for (const args of ["--list", `--ids=${FIRST}`]) {
    const failed = await importer(cwd, offline, [`--client=${CLIENT}`, args]);
    assert.equal(failed.code, 1);
    assert.match(failed.err, /could not be reached/);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

/* ---------------- the pipeline ---------------- */

const pipeline = (args: string[], env: Record<string, string> = {}) => {
  const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/run-pipeline.ts", ...args], {
    encoding: "utf-8",
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      L9_MEMORY_MODE: "disabled",
      BUILD_DB_PATH: join(work, "build.db"),
      ...env,
    },
  });
  return { code: run.status, output: `${run.stdout}${run.stderr}` };
};

test("run-pipeline checks the proposals before it records or pays for anything, and a resume keeps them", () => {
  // Inside the repository, as the command requires, and ignored by git.
  mkdirSync("build", { recursive: true });
  const inside = mkdtempSync(join("build", "improvements-test-"));
  const evidence = directory();
  const client_id = "replay-plumbing";
  const file = (name: string, site: string) => {
    const snapshot = snapshotOf([proposal(FIRST, { client_id, site })], {
      listed_at: new Date().toISOString(),
    });
    writeFileSync(join(inside, name), JSON.stringify(snapshot));
    return `${inside}/${name}`;
  };
  const build = (id: string, ...args: string[]) =>
    pipeline([
      "--mode=local-proof",
      "--redesign",
      "--spec=fixtures/replay/replay-spec.yaml",
      "--compile-request=semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml",
      `--build-id=${id}`,
      `--evidence-dir=${join(evidence, id)}`,
      ...args,
    ]);
  try {
    const spec = readFileSync("fixtures/replay/replay-spec.yaml", "utf-8");
    const site = siteHostOf(/site_url:\s*(\S+)/.exec(spec)?.[1]?.replace(/["']/g, "")) as string;

    const elsewhere = build("b-elsewhere", `--improvements=${file("other.json", "other.example")}`);
    assert.notEqual(elsewhere.code, 0);
    assert.match(elsewhere.output, /are for other\.example, and this specification builds/);
    assert.equal(existsSync(join(evidence, "b-elsewhere")), false, "nothing was recorded");
    const split = build("b-split", "--improvements", "x.json");
    assert.match(split.output, /--improvements needs its file in one argument/);

    // No SEO-Bot is configured, so the build stops at its unpaid preflight, after it was recorded.
    const good = file("good.json", site);
    const started = build("b-good", `--improvements=${good}`);
    assert.notEqual(started.code, 0);
    assert.match(started.output, /Improvement proposals: 1/);
    const root = join(evidence, "b-good");
    const digest = JSON.parse(readFileSync(good, "utf-8")).integrity.payload_digest;
    assert.deepEqual(readBuildEconomics(root)?.improvement_snapshot, { path: good, digest });
    assert.ok(existsSync(join(root, IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE)));

    const resume = (...args: string[]) =>
      pipeline(["--resume=b-good", `--evidence-dir=${root}`, ...args]);
    rmSync(good);
    const resumed = resume();
    assert.match(resumed.output, /Improvement proposals: 1[\s\S]*RESUME MODE\] Build b-good/);
    const changed = resume(`--improvements=${file("changed.json", site)}`);
    assert.match(changed.output, /names other proposals; start a new build/);
    rmSync(join(root, IMPROVEMENT_SNAPSHOT_EVIDENCE_FILE));
    const missing = resume();
    assert.notEqual(missing.code, 0);
    assert.match(missing.output, /copy of the improvement proposals cannot be used/);
    assert.doesNotMatch(missing.output, /RESUME MODE/, "it stopped before the build went on");

    // An empty value is what the workflows pass when no file is given.
    const none = build("b-none", "--improvements=");
    assert.doesNotMatch(none.output, /Improvement proposals/);
    assert.equal(readBuildEconomics(join(evidence, "b-none"))?.improvement_snapshot, undefined);
  } finally {
    rmSync(inside, { recursive: true, force: true });
  }
});

test("a PostHog project id that is not a number stops the pipeline at once, without repeating it", () => {
  const refused = pipeline(
    [
      "--dry-run",
      "--spec=fixtures/ci-test-spec.yaml",
      "--compile-request=semantic/sce-gdr-02/ci-test-client.v1.compile-request.yaml",
    ],
    { PUBLIC_POSTHOG_PROJECT_ID: "phc_notANumber" },
  );
  assert.notEqual(refused.code, 0);
  assert.match(refused.output, /PUBLIC_POSTHOG_PROJECT_ID must be the numeric/);
  assert.doesNotMatch(refused.output, /phc_notANumber/);
});
