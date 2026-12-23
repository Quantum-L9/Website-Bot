// L9_META: layer=test, role=handoff_improvement_loop_contract, status=active, version=1.0.0
//
// Wave 2 P1, A7.3 and A7.5-6: the real PipelineRunner drives the real HandoffEmitterStage. The
// handoff says about the release only what the evidence holds, names proposals only on a
// production release, and a registration is complete only when SEO-Bot answered for each of them.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { ImprovementResult, WebsiteFactoryHandoffV3 } from "@quantum-l9/bot-interop";
import { compile } from "../../scripts/validate-evidence-schemas.mjs";
import { handoffAnalytics } from "../../src/contracts/HandoffImprovementLoop.js";
import type { BuildContext } from "../../src/pipeline/BuildContext.js";
import { BuildError } from "../../src/pipeline/BuildError.js";
import type { DeploymentEvidence } from "../../src/pipeline/evidence/DeploymentEvidence.js";
import {
  describeImprovementOutcomes,
  IMPROVEMENT_OUTCOMES_FILE,
  type ImprovementOutcomes,
} from "../../src/pipeline/evidence/ImprovementOutcomes.js";
import { PipelineRunner } from "../../src/pipeline/PipelineRunner.js";
import {
  HandoffEmitterStage,
  SEO_BOT_REGISTRATION_STATE_FILE,
  type SeoBotRegistrationPending,
  seoBotRegistrationOutstanding,
} from "../../src/stages/HandoffEmitterStage.js";
import {
  FIRST,
  prepareRelease,
  proposal,
  type ReleaseOptions,
  SECOND,
  SITE,
  snapshotOf,
} from "../helpers/improvementLoopFixture.js";
import { cleanupContext, fixtureContext, withEnv } from "../helpers/siteFactoryFixture.js";

const work = mkdtempSync(join(tmpdir(), "improvement-loop-"));
after(() => rmSync(work, { recursive: true, force: true }));
process.env.BUILD_DB_PATH ??= join(work, "build.db");

type Answer = (handoff: WebsiteFactoryHandoffV3) => Response | Promise<Response>;

const acknowledgement = (handoff: WebsiteFactoryHandoffV3, extra: object = {}) => ({
  schema: "seo-bot.website-factory-registration-ack/v1",
  registered: true,
  maintenance_ready: true,
  client_id: handoff.client.id,
  contract_id: handoff.contract_id,
  contract_digest: handoff.integrity.payload_digest,
  release_receipt_id: handoff.proof.receipt_id,
  verified_repository: handoff.site.repository.full_name,
  verified_branch: handoff.site.repository.branch,
  verified_commit_sha: handoff.site.repository.commit_sha,
  probes: ["repository", "branch", "manifest", "home-page"].map((name) => ({ name, ok: true })),
  acknowledged_at: "2026-07-20T00:00:04.000Z",
  ...extra,
});
const answered =
  (improvements: ImprovementResult[]): Answer =>
  (handoff) =>
    Response.json(acknowledgement(handoff, { improvements }), { status: 201 });
const STAMPED: ImprovementResult[] = [
  { proposal_id: FIRST, outcome: "stamped", detail: "no_baseline" },
  { proposal_id: SECOND, outcome: "page_unchanged" },
];

interface Run {
  ctx: BuildContext;
  posted: WebsiteFactoryHandoffV3[];
  /** Runs the emitter through the runner; resolves to what it threw. */
  emit: (answer?: Answer) => Promise<unknown>;
  resume: (answer?: Answer) => Promise<unknown>;
  handoff: () => Promise<WebsiteFactoryHandoffV3>;
  outcomes: () => ImprovementOutcomes | undefined;
  pending: () => SeoBotRegistrationPending | undefined;
}

async function released(
  options: ReleaseOptions & { snapshot?: BuildContext["improvementSnapshot"] | null },
  body: (run: Run) => Promise<void>,
): Promise<void> {
  const ctx = fixtureContext();
  const { snapshot = snapshotOf(), ...release } = options;
  if (snapshot) ctx.improvementSnapshot = snapshot;
  const posted: WebsiteFactoryHandoffV3[] = [];
  const outputRoot = mkdtempSync(join(work, "out-"));
  const file = <T>(name: string): T | undefined => {
    const path = join(ctx.evidenceStore.rootDir, name);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf-8")) as T) : undefined;
  };
  const emit = async (answer: Answer = answered(STAMPED)): Promise<unknown> => {
    const stage = new HandoffEmitterStage(
      async (_input, init) => {
        const handoff = JSON.parse(String(init?.body)) as WebsiteFactoryHandoffV3;
        posted.push(handoff);
        return answer(handoff);
      },
      join(outputRoot, "handoff.yaml"),
      join(outputRoot, "ack.json"),
      0,
    );
    try {
      await new PipelineRunner([], ["handoff-emitter"]).register(stage).run(ctx);
    } catch (error) {
      return error;
    }
  };
  try {
    await prepareRelease(ctx, release);
    ctx.autoRegisterSeoBot = true;
    await withEnv(
      { SEO_BOT_URL: "https://seo-bot.example.com", SEO_BOT_API_KEY: "loop-test-key" },
      () =>
        body({
          ctx,
          posted,
          emit,
          resume: (answer) => {
            ctx.resume = true;
            ctx.autoRegisterSeoBot = seoBotRegistrationOutstanding(ctx.evidenceStore.rootDir);
            ctx.stageResults = new Map();
            return emit(answer);
          },
          handoff: async () => {
            const handoff = await ctx.evidenceStore.readHandoff();
            assert.ok(handoff);
            return handoff;
          },
          outcomes: () => file<ImprovementOutcomes>(IMPROVEMENT_OUTCOMES_FILE),
          pending: () => file<SeoBotRegistrationPending>(SEO_BOT_REGISTRATION_STATE_FILE),
        }),
    );
  } finally {
    cleanupContext(ctx);
  }
}

test("a production release names its pages and its proposals, and SEO-Bot's answers are kept", async () => {
  await released({}, async (run) => {
    assert.equal(await run.emit(), undefined);
    const handoff = await run.handoff();
    assert.equal(handoff.release?.target, "production");
    assert.equal(handoff.release?.ready_at, "2026-07-20T00:00:03.000Z");
    assert.deepEqual(
      handoff.release?.routes.map((route) => route.path),
      ["/", "/services", "/contact"],
    );
    assert.deepEqual(
      handoff.improvement_refs,
      [FIRST, SECOND].map((id) => ({
        proposal_id: id,
        payload_digest: proposal(id).integrity.payload_digest,
      })),
    );
    assert.equal(handoff.analytics, undefined);

    const stored = await run.ctx.evidenceStore.readRegistrationAck();
    assert.deepEqual(stored?.improvements, STAMPED);
    const schema = compile(
      JSON.parse(readFileSync("schemas/seo-bot-registration-ack.schema.json", "utf-8")),
    );
    assert.deepEqual(schema(stored), { valid: true, error: null });
    const outcomes = run.outcomes();
    assert.deepEqual(outcomes?.sent, [FIRST, SECOND]);
    assert.deepEqual(
      outcomes?.answers.map((answer) => [answer.http_status, answer.improvements]),
      [[201, STAMPED]],
    );
    assert.deepEqual(describeImprovementOutcomes(outcomes as ImprovementOutcomes), [
      `Improvement ${FIRST}: stamped (no_baseline)`,
      `Improvement ${SECOND}: page_unchanged`,
    ]);
    assert.equal(run.pending(), undefined);

    await run.resume();
    assert.equal(run.posted.length, 1, "an answered handoff is not sent again");
  });
});

test("only Vercel's own word makes a release a production one", async () => {
  const cases: Array<[Partial<DeploymentEvidence>, RegExp]> = [
    [{ target: "preview", reportedTarget: null }, /reported a preview; only a production/],
    [{ reportedTarget: null }, /reported a preview, although production was asked for/],
    [{ reportedTarget: "staging" }, /reported target staging, although/],
  ];
  for (const [deployment, reason] of cases)
    await released({ deployment }, async (run) => {
      assert.equal(await run.emit((handoff) => Response.json(acknowledgement(handoff))), undefined);
      const handoff = await run.handoff();
      assert.equal(handoff.release?.target, "preview");
      assert.equal(handoff.improvement_refs, undefined);
      assert.ok(await run.ctx.evidenceStore.readRegistrationAck(), "the site is registered");
      const outcomes = run.outcomes();
      assert.deepEqual(outcomes?.not_sent?.proposals, [FIRST, SECOND]);
      assert.match(outcomes?.not_sent?.reason ?? "", reason);
      assert.match(
        describeImprovementOutcomes(outcomes as ImprovementOutcomes)[0] ?? "",
        /^Improvement proposals not sent to SEO-Bot \(2\): /,
      );
    });
});

test("a release the evidence does not support is left out, with the proposals and the reason", async () => {
  const damaged = (change: (report: Record<string, unknown>) => void) => (ctx: BuildContext) => {
    const path = join(ctx.evidenceStore.rootDir, "rendered-site-validation.json");
    const report = JSON.parse(readFileSync(path, "utf-8"));
    change(report);
    writeFileSync(path, JSON.stringify(report));
  };
  const cases: Array<[ReleaseOptions, RegExp, ((ctx: BuildContext) => void)?]> = [
    [{ deployment: { reportedTarget: undefined } }, /without the target Vercel reported/],
    [{ report: false }, /kept no rendered-site report/],
    [{}, /not of the files that were released/, damaged((report) => (report.dist_digest = "x"))],
    [{}, /not of the files that were released/, damaged((report) => (report.build_id = "x"))],
    [
      {},
      /\/ has no content digest at desktop/,
      damaged((report) => {
        delete (report.routes as Array<{ content_digest?: string }>)[0]?.content_digest;
      }),
    ],
    [
      {},
      /\/a page is not a page path/,
      damaged((report) => {
        for (const route of report.routes as Array<{ route: string }>)
          if (route.route === "/contact") route.route = "/a page";
      }),
    ],
    [
      {},
      /501 pages, and a handoff holds 1 to 500/,
      damaged((report) => {
        report.viewports = [{ name: "desktop" }];
        report.routes = Array.from({ length: 501 }, (_, index) => ({
          route: `/p${index}`,
          viewport: "desktop",
          content_digest: "a".repeat(64),
        }));
      }),
    ],
  ];
  for (const [options, reason, damage] of cases)
    await released(options, async (run) => {
      damage?.(run.ctx);
      const error = await run.emit((handoff) => Response.json(acknowledgement(handoff)));
      assert.equal(error, undefined, `${reason}: the site is released all the same`);
      const handoff = await run.handoff();
      assert.equal(handoff.release, undefined, String(reason));
      assert.equal(handoff.improvement_refs, undefined);
      assert.match(run.outcomes()?.not_sent?.reason ?? "", /^the handoff has no release: /);
      assert.match(run.outcomes()?.not_sent?.reason ?? "", reason);
    });
});

test("a build without proposals sends its release and keeps no outcomes", async () => {
  await released({ snapshot: null }, async (run) => {
    assert.equal(await run.emit((handoff) => Response.json(acknowledgement(handoff))), undefined);
    const handoff = await run.handoff();
    assert.ok(handoff.release);
    assert.equal(handoff.improvement_refs, undefined);
    assert.equal(run.outcomes(), undefined);
  });
});

test("an SEO-Bot that says nothing about the proposals leaves registration pending until it does", async () => {
  await released({}, async (run) => {
    assert.equal(
      await run.emit((handoff) => Response.json(acknowledgement(handoff), { status: 201 })),
      undefined,
    );
    const pending = run.pending();
    assert.equal(pending?.reason.class, "improvements_unanswered");
    assert.equal(pending?.registration, "pending");
    assert.deepEqual(pending?.seo_bot_response, { registered: true, maintenance_ready: true });
    assert.equal(pending?.attempts, 1, "asking again at once would change nothing");
    assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
    assert.deepEqual(describeImprovementOutcomes(run.outcomes() as ImprovementOutcomes), [
      `Improvement ${FIRST}: sent, no answer from SEO-Bot yet`,
      `Improvement ${SECOND}: sent, no answer from SEO-Bot yet`,
    ]);

    // Still the older version, now not ready for maintenance either.
    await run.resume(() =>
      Response.json({ registered: true, maintenance_ready: false, probes: [] }, { status: 202 }),
    );
    assert.equal(run.pending()?.reason.class, "improvements_unanswered");

    assert.equal(await run.resume(), undefined);
    assert.equal(run.pending(), undefined);
    assert.deepEqual((await run.ctx.evidenceStore.readRegistrationAck())?.improvements, STAMPED);
    const [first, ...later] = run.posted;
    assert.equal(later.length, 2);
    for (const again of later) assert.deepEqual(again, first, "the same sealed handoff");
  });
});

test("a resume after SEO-Bot was offline sends the proposals of the first run, from the sealed handoff", async () => {
  await released({}, async (run) => {
    assert.equal(
      await run.emit(() => {
        throw new TypeError("fetch failed");
      }),
      undefined,
    );
    assert.equal(run.pending()?.reason.class, "transport_error");
    // The registration needs nothing but the handoff: neither the snapshot nor the report.
    run.ctx.improvementSnapshot = undefined;
    rmSync(join(run.ctx.evidenceStore.rootDir, "rendered-site-validation.json"));
    assert.equal(await run.resume(), undefined);
    assert.deepEqual(run.posted.at(-1), run.posted[0]);
    assert.equal(run.posted[0]?.improvement_refs?.length, 2);
    assert.deepEqual(run.outcomes()?.answers.at(-1)?.improvements, STAMPED);
  });
});

test("answers with 202 are kept too, and the repeat's `already_stamped` does not hide them", async () => {
  await released({}, async (run) => {
    await run.emit(() =>
      Response.json(
        {
          registered: true,
          maintenance_ready: false,
          clientId: "row-1",
          error: "github_unreachable",
          probes: [],
          improvements: STAMPED,
        },
        { status: 202 },
      ),
    );
    assert.equal(run.pending()?.reason.class, "maintenance_not_ready");
    assert.equal(run.pending()?.registration, "registered");
    assert.deepEqual(run.outcomes()?.answers[0]?.improvements, STAMPED);

    const repeat: ImprovementResult[] = [
      { proposal_id: FIRST, outcome: "already_stamped" },
      { proposal_id: SECOND, outcome: "page_unchanged" },
    ];
    assert.equal(await run.resume(answered(repeat)), undefined);
    assert.deepEqual(
      run.outcomes()?.answers.map((answer) => [answer.http_status, answer.improvements]),
      [
        [202, STAMPED],
        [201, repeat],
      ],
    );
  });
});

test("no outcome of a proposal fails a released site", async () => {
  await released({}, async (run) => {
    const refused: ImprovementResult[] = [
      { proposal_id: FIRST, outcome: "unknown" },
      { proposal_id: SECOND, outcome: "changed_since_import", detail: "x\u001b[2J\ny" },
    ];
    assert.equal(await run.emit(answered(refused)), undefined);
    assert.ok(await run.ctx.evidenceStore.readRegistrationAck());
    assert.deepEqual(describeImprovementOutcomes(run.outcomes() as ImprovementOutcomes), [
      `Improvement ${FIRST}: unknown`,
      `Improvement ${SECOND}: changed_since_import (x[2J y)`,
    ]);
  });
});

test("an answer about other proposals than the ones sent is no acknowledgement", async () => {
  const stamped = STAMPED[0] as ImprovementResult;
  const wrong: Array<[unknown, RegExp]> = [
    [[stamped], new RegExp(`no answer for ${SECOND}`)],
    [[stamped, stamped], /answered twice/],
    [[stamped, { proposal_id: SECOND, outcome: "applied" }], /no known outcome/],
    [{}, /must be a list/],
  ];
  for (const status of [201, 202])
    for (const [improvements, message] of wrong)
      await released({}, async (run) => {
        const error = await run.emit((handoff) =>
          Response.json(
            status === 201
              ? acknowledgement(handoff, { improvements })
              : { registered: true, maintenance_ready: false, improvements },
            { status },
          ),
        );
        assert.ok(error instanceof BuildError, `${status} ${JSON.stringify(improvements)}`);
        assert.equal(error.code, "HANDOFF_ACK_MISMATCH");
        assert.match(error.message, message);
        assert.equal(await run.ctx.evidenceStore.readRegistrationAck(), undefined);
      });
});

test("proposals of another site than the released address are sent, with a warning kept beside them", async () => {
  await released({ deployment: { deploymentUrl: "https://ci-test.vercel.app" } }, async (run) => {
    assert.equal(await run.emit(), undefined);
    const handoff = await run.handoff();
    assert.equal(handoff.client.domain, "ci-test.vercel.app");
    assert.equal(handoff.improvement_refs?.length, 2);
    const [warning] = describeImprovementOutcomes(run.outcomes() as ImprovementOutcomes);
    assert.match(
      warning ?? "",
      new RegExp(`^WARNING: the proposals are for ${SITE}, and .* ci-test\\.vercel\\.app`),
    );
  });
});

test("the handoff names the PostHog project only when the site sends analytics to one", async () => {
  const key = { PUBLIC_POSTHOG_KEY: "phc_publicKey01", POSTHOG_KEY: undefined };
  await withEnv(
    { ...key, PUBLIC_POSTHOG_PROJECT_ID: " 4711 ", POSTHOG_HOST: "https://eu.i.posthog.com/x" },
    () =>
      released({}, async (run) => {
        assert.equal(await run.emit(), undefined);
        const handoff = await run.handoff();
        assert.deepEqual(handoff.analytics, {
          provider: "posthog",
          project_id: "4711",
          ingestion_host: "https://eu.i.posthog.com",
        });
        assert.doesNotMatch(JSON.stringify(handoff), /phc_/);
      }),
  );
  assert.equal(handoffAnalytics({ PUBLIC_POSTHOG_KEY: "phc_publicKey01" }), undefined);
  assert.equal(handoffAnalytics({ PUBLIC_POSTHOG_PROJECT_ID: "4711" }), undefined, "no key");
  for (const value of ["phc_secret", "47a", "-1", "1234567890123"])
    assert.throws(
      () => handoffAnalytics({ PUBLIC_POSTHOG_PROJECT_ID: value }),
      (error: unknown) =>
        /must be the numeric/.test((error as Error).message) &&
        !(error as Error).message.includes(value),
    );
});
