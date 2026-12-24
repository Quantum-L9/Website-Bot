// L9_META: layer=test, role=cross_repo_seo_bot_app, status=active, version=1.0.0
//
// SEO-Bot's own listing, registration and dashboard routes, from the checkout this process was
// started in (SEO_BOT_ROOT), on a real Postgres. Only what leaves SEO-Bot is a double: GitHub, from
// SEO-Bot's own test fixture, and the job queue. It writes nothing to the checkout.
//
// Started by improvement-loop.test.ts, which speaks to it over HTTP; the lifecycle sweep, a queue
// job in production, is asked for over the process channel.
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
const { githubFetch } = await own("tests/api/fixtures/website-handoff.ts");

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

process.on("message", async (message) => {
  if (message === "sweep") process.send({ swept: (await sweepApprovedActions()).length });
  if (message === "stop") {
    await app.close();
    await closeDb();
    process.disconnect();
  }
});
process.send({ url });
