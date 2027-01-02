// L9_META: layer=test, role=site_qualification, status=active, version=1.0.0
//
// The record Core reads in a published site repository (l9.site-qualification/v1).

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import type { RealizationEvidence } from "../../src/pipeline/evidence/RealizationEvidence.js";
import {
  SITE_QUALIFICATION_PATH,
  siteQualification,
} from "../../src/pipeline/evidence/SiteQualification.js";
import {
  digestDirectory,
  isPublicationExcluded,
  isSourceDigestExcluded,
} from "../../src/services/hashing.js";
import { ClientSourcePublishStage } from "../../src/stages/ClientSourcePublishStage.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import {
  cleanupContext,
  fixtureContext,
  persistFixtureBuildProof,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

const HEX = (character: string) => character.repeat(64);
const PROOF = { sourceDigest: HEX("a"), distDigest: HEX("b"), nodeVersion: "22.23.5" };

function realized(change: Record<string, unknown> = {}) {
  return {
    compiler: { repository: "r", sha: "s", version: "0.27.0", executable_digest: "d" },
    product_build: {
      artifact_manifest_sha256: `sha256:${HEX("c")}`,
      authority_revision: "d".repeat(40),
      ...change,
    },
  } as unknown as RealizationEvidence;
}

void test("the record has exactly the agreed fields, in the agreed forms", () => {
  assert.deepEqual(siteQualification(PROOF, realized()), {
    schema: "l9.site-qualification/v1",
    source_digest: HEX("a"),
    dist_digest: `sha256:${HEX("b")}`,
    artifact_manifest_sha256: HEX("c"),
    compiler_version: "0.27.0",
    authority_revision: "d".repeat(40),
    node_version: "22.23.5",
  });
});

void test("without a canonical product or a Node version there is no record", () => {
  assert.equal(siteQualification(PROOF, undefined), undefined);
  assert.equal(
    siteQualification(PROOF, { ...realized(), product_build: undefined } as RealizationEvidence),
    undefined,
  );
  assert.equal(siteQualification({ ...PROOF, nodeVersion: undefined }, realized()), undefined);
});

void test("a value in another form is refused by name, never written", () => {
  assert.throws(
    () => siteQualification(PROOF, realized({ authority_revision: "main" })),
    /authority_revision/,
  );
  assert.throws(
    () => siteQualification({ ...PROOF, nodeVersion: "v22" }, realized()),
    /node_version/,
  );
});

void test("the record is published and stays outside the source digest", () => {
  assert.equal(isPublicationExcluded(SITE_QUALIFICATION_PATH), false);
  assert.equal(isSourceDigestExcluded(SITE_QUALIFICATION_PATH), true);
});

/** Publishes the fixture site to a GitHub without the branch; the paths it submitted. */
async function publish(ctx: ReturnType<typeof fixtureContext>): Promise<string[]> {
  let submitted: string[] = [];
  const sha = (character: string) => character.repeat(40);
  const fakeFetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = String(input);
    if ((init.method ?? "GET") === "GET") return new Response("", { status: 404 });
    if (url.endsWith("/git/trees")) {
      const body = JSON.parse(String(init.body)) as { tree: { path: string }[] };
      submitted = body.tree.map((entry) => entry.path);
      return Response.json({ sha: sha("d") });
    }
    if (url.endsWith("/git/refs"))
      return Response.json({ ref: "refs/heads/main", object: { sha: sha("e") } });
    return Response.json({ sha: url.endsWith("/git/commits") ? sha("e") : sha("c") });
  };
  await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
    await new ClientSourcePublishStage(
      fakeFetch,
      () => new Date("2026-07-20T00:00:02.000Z"),
      async () => {},
    ).run(ctx);
  });
  return submitted;
}

for (const canonical of [true, false])
  void test(`publishing ${canonical ? "writes the record of a canonical build" : "removes the record of an earlier build"}`, async () => {
    const ctx = fixtureContext({
      deploy: { github_repo: "example/disposable-site", source_branch: "main" },
    });
    try {
      await realizeCompilerPathFixture(ctx);
      const digest = digestDirectory(ctx.outputDir, { exclude: isSourceDigestExcluded }).digest;
      await persistFixtureBuildProof(ctx, digest);
      const build = await ctx.evidenceStore.readBuild();
      assert.ok(build);
      const file = join(ctx.outputDir, SITE_QUALIFICATION_PATH);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "stale");
      await ctx.evidenceStore.writeBuild({ ...build.value, nodeVersion: "22.23.5" });
      assert.equal((await ctx.evidenceStore.readBuild())?.value.nodeVersion, "22.23.5");
      const stored = await ctx.evidenceStore.readRealization();
      if (canonical)
        ctx.evidenceStore.readRealization = async () =>
          ({ ...stored, value: realized() }) as unknown as typeof stored;

      const submitted = await publish(ctx);
      assert.equal(submitted.includes(SITE_QUALIFICATION_PATH), canonical);
      assert.equal(existsSync(file), canonical);
      if (!canonical) return;
      const record = JSON.parse(readFileSync(file, "utf-8")) as Record<string, string>;
      const manifest = JSON.parse(
        readFileSync(join(ctx.outputDir, ".l9/generated-manifest.json"), "utf-8"),
      ) as { sourceDigest: string; paths: string[] };
      assert.equal(record.source_digest, manifest.sourceDigest);
      assert.equal(record.dist_digest, `sha256:${build.value.distDigest}`);
      assert.ok(manifest.paths.includes(SITE_QUALIFICATION_PATH));
    } finally {
      cleanupContext(ctx);
    }
  });
