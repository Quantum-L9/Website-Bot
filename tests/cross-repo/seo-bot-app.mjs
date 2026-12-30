// L9_META: layer=test, role=cross_repo_seo_bot_app, status=active, version=1.0.0
//
// SEO-Bot's own listing, registration and dashboard routes, from the checkout this process was
// started in (SEO_BOT_ROOT), on a real Postgres. Only what leaves SEO-Bot is a double: GitHub, from
// SEO-Bot's own test fixture, DataForSEO, and the job queue. It writes nothing to the checkout.
//
// Started by improvement-loop.test.ts, which speaks to it over HTTP; what the queue starts in
// production (the lifecycle sweep, a ranking check, a triage run, an FAQ proposal) is asked for over
// the process channel.
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const require = createRequire(join(root, "package.json"));
const own = (path) => import(pathToFileURL(join(root, path)).href);
const dependency = (name) => import(pathToFileURL(require.resolve(name)).href);

globalThis.fetch = async (input) => {
  throw new Error(`the cross-repo test allows no request to ${input?.url ?? input}`);
};

const { default: Fastify } = await dependency("fastify");
const { default: formBody } = await dependency("@fastify/formbody");
const { migrate } = await dependency("drizzle-orm/node-postgres/migrator");
const { closeDb, getDb } = await own("src/core/database/index.ts");
const { registerApiSecurity } = await own("src/api/security.ts");
const { registerDashboard } = await own("src/api/dashboard.ts");
const { registerImprovementProposalRoutes } = await own("src/api/improvement-proposals.ts");
const { registerClientRoutes } = await own("src/api/clients/register.ts");
const { sweepApprovedActions } = await own("src/intelligence/lifecycle.ts");
const { measureDueExperiments } = await own("src/intelligence/outcome-attributor.ts");
const { runClientTriage } = await own("src/intelligence/runner.ts");
const { registerSerpHandlers } = await own("src/modules/serp-intelligence/index.ts");
const { githubFetch } = await own("tests/api/fixtures/website-handoff.ts");
const { default: axios } = await own("node_modules/axios/index.js");

await migrate(getDb(), { migrationsFolder: join(root, "drizzle") });

// trustProxy: the test gives each release a caller of its own, as hosted builds have.
const app = Fastify({ trustProxy: true });
await app.register(formBody);
registerApiSecurity(app);
await registerDashboard(app);
await registerImprovementProposalRoutes(app);
await registerClientRoutes(app, {
  fetchImpl: githubFetch(process.env.LOOP_SITE_REPOSITORY),
  enqueueJob: async () => undefined,
});
const url = await app.listen({ host: "127.0.0.1", port: 0 });

const jobs = new Map();
registerSerpHandlers({
  registerHandler: (name, handler) => jobs.set(name, handler),
  registerDefinition: () => undefined,
});
// The spend ledger is a file below the working directory: not in the checkout.
process.chdir(process.env.HOME);

/** SEO-Bot's ranking job for one client. `results` holds DataForSEO's items for each place. */
async function checkRankings({ client, results }) {
  const asked = [];
  axios.post = async (url, [body]) => {
    asked.push({ url, ...body });
    const items = results[body.location_name];
    if (!items) throw new Error(`the test has no results for ${body.location_name}`);
    const result = [{ item_types: [...new Set(items.map((item) => item.type))], items }];
    const task = { status_code: 20000, status_message: "Ok.", cost: 0.002, result };
    return { data: { status_code: 20000, status_message: "Ok.", cost: 0.002, tasks: [task] } };
  };
  const { rows } = await getDb().$client.query("SELECT domain, config FROM clients WHERE id = $1", [
    client,
  ]);
  const { domain: clientDomain, config: clientConfig } = rows[0];
  await jobs.get("serp:check-rankings")({ data: { clientId: client, clientDomain, clientConfig } });
  return asked;
}

process.on("message", async (message) => {
  try {
    if (message?.rank) process.send({ asked: await checkRankings(message.rank) });
    // The attribution job, at the instant the test names: its windows are weeks long.
    if (message?.measure)
      process.send({ measured: await measureDueExperiments(new Date(message.measure)) });
    if (message?.triage) process.send(await runClientTriage(message.triage, "manual"));
  } catch (error) {
    process.send({ error: error instanceof Error ? error.message : String(error) });
  }
  if (message === "sweep") process.send({ swept: (await sweepApprovedActions()).length });
  if (message.faq) {
    const { FAQ_EVIDENCE_MAX_AGE_DAYS, latestObservations, recordFaqProposal } = await own(
      "src/modules/aeo-geo/faq-proposal.ts",
    );
    const { clientId, platform } = message.faq;
    const latest = await latestObservations(clientId, platform, new Date());
    const observations = latest.filter(({ cited }) => !cited);
    const id = await recordFaqProposal({ ...message.faq, observations });
    process.send({ id, days: FAQ_EVIDENCE_MAX_AGE_DAYS });
  }
  if (message === "stop") {
    await app.close();
    await closeDb();
    process.disconnect();
  }
});
process.send({ url });
