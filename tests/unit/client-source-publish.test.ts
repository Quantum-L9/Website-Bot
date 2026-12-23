// L9_META: layer=source, role=tracked_file, status=active, version=1.1.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import test from "node:test";
import { BuildError } from "../../src/pipeline/BuildError.js";
import {
  canonicalJson,
  collectRegularFiles,
  digestDirectory,
  gitBlobSha,
  isPublicationExcluded,
  isSourceDigestExcluded,
  normalizeRelativePath,
  sha256Text,
} from "../../src/services/hashing.js";
import {
  ClientSourcePublishStage,
  isBuildAffectingPath,
  ownershipCheck,
} from "../../src/stages/ClientSourcePublishStage.js";
import { normalizeManagedPath } from "../../src/validation/validate-generated-site.js";
import { realizeCompilerPathFixture } from "../helpers/compilerPathFixture.js";
import {
  cleanupContext,
  fixtureContext,
  persistFixtureBuildProof,
  withEnv,
} from "../helpers/siteFactoryFixture.js";

const gitSha = (character: string) => character.repeat(40);
const MANIFEST_PATH = ".l9/generated-manifest.json";

async function prepareContext() {
  const ctx = fixtureContext({
    deploy: { github_repo: "example/disposable-site", source_branch: "main" },
  });
  await realizeCompilerPathFixture(ctx);
  const source = digestDirectory(ctx.outputDir, { exclude: isSourceDigestExcluded });
  await persistFixtureBuildProof(ctx, source.digest);
  return ctx;
}

void test("publishes one fast-forward commit and persists authoritative publication evidence", async () => {
  const ctx = await prepareContext();
  try {
    const calls: Array<{ url: string; method: string }> = [];
    let refReads = 0;
    const fakeFetch = async (
      input: string | URL | Request,
      init: RequestInit = {},
    ): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      calls.push({ url, method });
      if (url.includes("/git/ref/heads/")) {
        refReads++;
        return Response.json({ object: { sha: gitSha("a") } });
      }
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({ sha: gitSha("b"), truncated: false, tree: [] });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return new Response("", { status: 404 });
      if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
      if (url.endsWith("/git/trees")) return Response.json({ sha: gitSha("d") });
      if (url.endsWith("/git/commits")) return Response.json({ sha: gitSha("e") });
      if (url.includes("/git/refs/heads/") && method === "PATCH")
        return Response.json({ object: { sha: gitSha("e") } });
      throw new Error(`Unexpected GitHub request ${method} ${url}`);
    };

    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await new ClientSourcePublishStage(
        fakeFetch,
        () => new Date("2026-07-20T00:00:02.000Z"),
        async () => {},
      ).run(ctx);
    });

    const stored = await ctx.evidenceStore.readPublication();
    assert.ok(stored);
    assert.equal(refReads, 2);
    assert.equal(stored.value.commitSha, gitSha("e"));
    assert.equal(stored.value.verifiedBranchHeadSha, gitSha("e"));
    assert.equal(stored.value.noOp, false);
    assert.ok(stored.value.changedPaths.length > 5);
    assert.equal(calls.at(-1)?.method, "PATCH");
  } finally {
    cleanupContext(ctx);
  }
});

void test("updates the branch ref non-forcibly to the new commit (force: false)", async () => {
  const ctx = await prepareContext();
  try {
    let patchBody: { sha?: string; force?: unknown } | undefined;
    const fakeFetch = async (
      input: string | URL | Request,
      init: RequestInit = {},
    ): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      if (url.includes("/git/refs/heads/") && method === "PATCH") {
        patchBody = JSON.parse(String(init.body)) as { sha?: string; force?: unknown };
        return Response.json({ object: { sha: gitSha("e") } });
      }
      if (url.includes("/git/ref/heads/")) return Response.json({ object: { sha: gitSha("a") } });
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({ sha: gitSha("b"), truncated: false, tree: [] });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return new Response("", { status: 404 });
      if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
      if (url.endsWith("/git/trees")) return Response.json({ sha: gitSha("d") });
      if (url.endsWith("/git/commits")) return Response.json({ sha: gitSha("e") });
      throw new Error(`Unexpected GitHub request ${method} ${url}`);
    };

    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await new ClientSourcePublishStage(
        fakeFetch,
        () => new Date("2026-07-20T00:00:02.000Z"),
        async () => {},
      ).run(ctx);
    });

    assert.ok(patchBody, "branch ref PATCH must be issued");
    assert.equal(patchBody?.sha, gitSha("e"));
    assert.equal(patchBody?.force, false);
  } finally {
    cleanupContext(ctx);
  }
});

void test("bootstraps a missing branch with a root commit (golden run #57)", async () => {
  const ctx = fixtureContext({
    deploy: {
      github_repo: "example/disposable-site",
      source_branch: "golden-safehaven-2026-08-24",
    },
  });
  await realizeCompilerPathFixture(ctx);
  const source = digestDirectory(ctx.outputDir, { exclude: isSourceDigestExcluded });
  await persistFixtureBuildProof(ctx, source.digest);
  try {
    let commitBody: { parents?: unknown[]; tree?: unknown } | undefined;
    let createBody: { ref?: string; sha?: string } | undefined;
    const fakeFetch = async (
      input: string | URL | Request,
      init: RequestInit = {},
    ): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      if (url.includes("/git/ref/heads/")) return new Response("", { status: 404 });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return new Response("", { status: 404 });
      if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
      if (url.endsWith("/git/trees")) return Response.json({ sha: gitSha("d") });
      if (url.endsWith("/git/commits")) {
        commitBody = JSON.parse(String(init.body)) as { parents?: unknown[]; tree?: unknown };
        return Response.json({ sha: gitSha("e") });
      }
      if (url.endsWith("/git/refs") && method === "POST") {
        createBody = JSON.parse(String(init.body)) as { ref?: string; sha?: string };
        return Response.json({
          ref: "refs/heads/golden-safehaven-2026-08-24",
          object: { sha: gitSha("e") },
        });
      }
      throw new Error(`Unexpected GitHub request ${method} ${url}`);
    };

    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await new ClientSourcePublishStage(
        fakeFetch,
        () => new Date("2026-07-20T00:00:02.000Z"),
        async () => {},
      ).run(ctx);
    });

    // A root commit has no parents; the branch is created, not updated.
    assert.deepEqual(commitBody?.parents, []);
    assert.equal(createBody?.ref, "refs/heads/golden-safehaven-2026-08-24");
    assert.equal(createBody?.sha, gitSha("e"));
    const stored = await ctx.evidenceStore.readPublication();
    assert.ok(stored);
    assert.equal(stored.value.commitSha, gitSha("e"));
    assert.equal(stored.value.previousHeadSha, null);
    assert.equal(stored.value.noOp, false);
  } finally {
    cleanupContext(ctx);
  }
});

void test("refuses publication when source changed after persisted build proof", async () => {
  const ctx = await prepareContext();
  try {
    const page = resolve(ctx.outputDir, "src/pages/index.astro");
    const content = readFileSync(page, "utf-8");
    await import("node:fs").then(({ writeFileSync }) =>
      writeFileSync(page, `${content}\n<!-- drift -->\n`, "utf-8"),
    );
    await assert.rejects(
      () => new ClientSourcePublishStage().run(ctx),
      /changed after local proof .*start a new build without --resume/,
    );
    assert.equal(await ctx.evidenceStore.readPublication(), undefined);
  } finally {
    cleanupContext(ctx);
  }
});

void test("refuses to overwrite a repository manifest owned by another client", async () => {
  const ctx = await prepareContext();
  try {
    const previousManifest = Buffer.from(
      JSON.stringify({
        schema: "website-bot.generated-manifest/v1",
        clientId: "different-client",
        sourceDigest: "0".repeat(64),
        paths: ["src/pages/index.astro"],
      }),
      "utf-8",
    ).toString("base64");
    const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.includes("/git/ref/heads/")) return Response.json({ object: { sha: gitSha("a") } });
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({ sha: gitSha("b"), truncated: false, tree: [] });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return Response.json({ encoding: "base64", content: previousManifest });
      throw new Error(`Unexpected GitHub request ${url}`);
    };
    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await assert.rejects(
        () => new ClientSourcePublishStage(fakeFetch).run(ctx),
        /refusing cross-client overwrite/,
      );
    });
  } finally {
    cleanupContext(ctx);
  }
});

void test("refuses non-fast-forward publication when branch head moves before update", async () => {
  const ctx = await prepareContext();
  try {
    let refReads = 0;
    let patchAttempted = false;
    const fakeFetch = async (
      input: string | URL | Request,
      init: RequestInit = {},
    ): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      if (url.includes("/git/ref/heads/")) {
        refReads += 1;
        return Response.json({ object: { sha: refReads === 1 ? gitSha("a") : gitSha("f") } });
      }
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({ sha: gitSha("b"), truncated: false, tree: [] });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return new Response("", { status: 404 });
      if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
      if (url.endsWith("/git/trees")) return Response.json({ sha: gitSha("d") });
      if (url.endsWith("/git/commits")) return Response.json({ sha: gitSha("e") });
      if (url.includes("/git/refs/heads/") && method === "PATCH") {
        patchAttempted = true;
        return Response.json({});
      }
      throw new Error(`Unexpected GitHub request ${method} ${url}`);
    };
    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await assert.rejects(
        () =>
          new ClientSourcePublishStage(
            fakeFetch,
            () => new Date(),
            async () => {},
          ).run(ctx),
        /Target branch changed during publication/,
      );
    });
    assert.equal(patchAttempted, false);
    assert.equal(await ctx.evidenceStore.readPublication(), undefined);
  } finally {
    cleanupContext(ctx);
  }
});

void test("records a no-op when the generated repository tree already matches", async () => {
  const ctx = await prepareContext();
  try {
    const source = digestDirectory(ctx.outputDir, { exclude: isSourceDigestExcluded });
    const files = collectRegularFiles(ctx.outputDir, { exclude: isPublicationExcluded });
    const paths = files
      .map((path) => normalizeManagedPath(normalizeRelativePath(relative(ctx.outputDir, path))))
      .filter((path) => path !== MANIFEST_PATH)
      .sort();
    paths.push(MANIFEST_PATH);
    paths.sort();
    const manifest = {
      schema: "website-bot.generated-manifest/v1",
      clientId: ctx.clientId,
      sourceDigest: source.digest,
      paths,
    };
    const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
    const tree = files.map((path) => ({
      path: normalizeManagedPath(normalizeRelativePath(relative(ctx.outputDir, path))),
      type: "blob",
      mode: "100644",
      sha: gitBlobSha(readFileSync(path)),
    }));
    tree.push({
      path: MANIFEST_PATH,
      type: "blob",
      mode: "100644",
      sha: gitBlobSha(Buffer.from(manifestText, "utf-8")),
    });
    const previousManifest = Buffer.from(manifestText, "utf-8").toString("base64");
    const fakeFetch = async (input: string | URL | Request): Promise<Response> => {
      const url = String(input);
      if (url.includes("/git/ref/heads/")) return Response.json({ object: { sha: gitSha("a") } });
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({ sha: gitSha("b"), truncated: false, tree });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return Response.json({ encoding: "base64", content: previousManifest });
      throw new Error(`Unexpected GitHub request ${url}`);
    };
    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await new ClientSourcePublishStage(fakeFetch, () => new Date("2026-07-20T00:00:02.000Z")).run(
        ctx,
      );
    });
    const stored = await ctx.evidenceStore.readPublication();
    assert.ok(stored);
    assert.equal(stored.value.noOp, true);
    assert.equal(stored.value.commitSha, gitSha("a"));
    assert.equal(stored.value.sourceDigest, source.digest);
    assert.equal(stored.value.managedManifestDigest, sha256Text(canonicalJson(manifest)));
  } finally {
    cleanupContext(ctx);
  }
});

void test("deletes only stale generated paths and preserves human-owned files", async () => {
  const ctx = await prepareContext();
  try {
    const stalePath = "src/pages/obsolete/index.astro";
    const humanPath = "HUMAN_NOTES.md";
    const previousManifest = Buffer.from(
      JSON.stringify({
        schema: "website-bot.generated-manifest/v1",
        clientId: ctx.clientId,
        sourceDigest: "0".repeat(64),
        paths: [stalePath, MANIFEST_PATH],
      }),
      "utf-8",
    ).toString("base64");
    let submittedTree: Array<{ path: string; sha: string | null }> = [];
    let refReads = 0;
    const fakeFetch = async (
      input: string | URL | Request,
      init: RequestInit = {},
    ): Promise<Response> => {
      const url = String(input);
      const method = init.method ?? "GET";
      if (url.includes("/git/ref/heads/")) {
        refReads += 1;
        return Response.json({ object: { sha: gitSha("a") } });
      }
      if (url.includes(`/git/commits/${gitSha("a")}`))
        return Response.json({ tree: { sha: gitSha("b") } });
      if (url.includes(`/git/trees/${gitSha("b")}?recursive=1`))
        return Response.json({
          sha: gitSha("b"),
          truncated: false,
          tree: [
            { path: stalePath, type: "blob", mode: "100644", sha: gitSha("8") },
            { path: humanPath, type: "blob", mode: "100644", sha: gitSha("9") },
          ],
        });
      if (url.includes("/contents/.l9/generated-manifest.json"))
        return Response.json({ encoding: "base64", content: previousManifest });
      if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
      if (url.endsWith("/git/trees")) {
        submittedTree = (
          JSON.parse(String(init.body)) as { tree: Array<{ path: string; sha: string | null }> }
        ).tree;
        return Response.json({ sha: gitSha("d") });
      }
      if (url.endsWith("/git/commits")) return Response.json({ sha: gitSha("e") });
      if (url.includes("/git/refs/heads/") && method === "PATCH")
        return Response.json({ object: { sha: gitSha("e") } });
      throw new Error(`Unexpected GitHub request ${method} ${url}`);
    };
    await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
      await new ClientSourcePublishStage(
        fakeFetch,
        () => new Date("2026-07-20T00:00:02.000Z"),
        async () => {},
      ).run(ctx);
    });
    assert.equal(refReads, 2);
    assert.ok(submittedTree.some((entry) => entry.path === stalePath && entry.sha === null));
    assert.ok(!submittedTree.some((entry) => entry.path === humanPath));
    const stored = await ctx.evidenceStore.readPublication();
    assert.deepEqual(stored?.value.deletedPaths, [stalePath]);
  } finally {
    cleanupContext(ctx);
  }
});

interface RemoteEntry {
  path: string;
  type?: "blob" | "commit";
  mode?: string;
  sha?: string;
  /** What the repository's blob holds; its sha is derived. */
  content?: string;
}

/** Publish onto a branch holding `tree`, last generated as `manifestPaths` (undefined: never). */
async function publishOnto(
  ctx: Awaited<ReturnType<typeof prepareContext>>,
  tree: RemoteEntry[],
  manifestPaths?: string[],
) {
  const writes: string[] = [];
  let submitted: Array<{ path: string; sha: string | null }> = [];
  const manifest = {
    schema: "website-bot.generated-manifest/v1",
    clientId: ctx.clientId,
    sourceDigest: "0".repeat(64),
    paths: manifestPaths,
  };
  const fakeFetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? "GET";
    if (method !== "GET") writes.push(`${method} ${url}`);
    if (url.includes("/git/ref/heads/")) return Response.json({ object: { sha: gitSha("a") } });
    if (url.includes(`/git/commits/${gitSha("a")}`))
      return Response.json({ tree: { sha: gitSha("b") } });
    if (url.includes("?recursive=1"))
      return Response.json({
        sha: gitSha("b"),
        truncated: false,
        tree: tree.map(({ content, ...entry }) => ({
          type: "blob",
          mode: "100644",
          sha: content === undefined ? gitSha("9") : gitBlobSha(Buffer.from(content)),
          ...entry,
        })),
      });
    const read = tree.find(
      ({ content }) =>
        content !== undefined && url.endsWith(`/git/blobs/${gitBlobSha(Buffer.from(content))}`),
    );
    if (read)
      return Response.json({
        encoding: "base64",
        content: Buffer.from(read.content ?? "").toString("base64"),
      });
    if (url.includes(`/contents/${MANIFEST_PATH}`))
      return manifestPaths
        ? Response.json({
            encoding: "base64",
            content: Buffer.from(JSON.stringify(manifest), "utf-8").toString("base64"),
          })
        : new Response("", { status: 404 });
    if (url.endsWith("/git/blobs")) return Response.json({ sha: gitSha("c") });
    if (url.endsWith("/git/trees")) {
      submitted = (JSON.parse(String(init.body)) as { tree: typeof submitted }).tree;
      return Response.json({ sha: gitSha("d") });
    }
    if (url.endsWith("/git/commits")) return Response.json({ sha: gitSha("e") });
    if (method === "PATCH") return Response.json({ object: { sha: gitSha("e") } });
    throw new Error(`Unexpected GitHub request ${method} ${url}`);
  };
  let error: unknown;
  await withEnv({ GITHUB_SITE_TOKEN: "test-token" }, async () => {
    await new ClientSourcePublishStage(
      fakeFetch,
      () => new Date("2026-07-20T00:00:02.000Z"),
      async () => {},
    )
      .run(ctx)
      .catch((caught: unknown) => {
        error = caught;
      });
  });
  return { writes, submitted, error };
}

void test("refuses to publish beside build-affecting files Website-Bot did not generate, naming them", async () => {
  const ctx = await prepareContext();
  try {
    const { writes, error } = await publishOnto(
      ctx,
      [
        { path: "src/pages/promo.astro" },
        { path: "public/old/index.html" },
        { path: "vercel.ts" },
        { path: "node_modules/left/index.js" },
        { path: "src/vendor", type: "commit" },
        { path: "README.md" },
        { path: ".github/workflows/notes.yml" },
        // The manifest lists it, so it is Website-Bot's and not foreign.
        { path: "src/pages/obsolete/index.astro" },
      ],
      ["src/pages/obsolete/index.astro", MANIFEST_PATH],
    );
    assert.ok(error instanceof BuildError);
    assert.equal(error.code, "SOURCE_PUBLISH_CONFLICT");
    assert.match(
      error.message,
      /example\/disposable-site@main holds files .*: node_modules\/left\/index\.js, public\/old\/index\.html, src\/pages\/promo\.astro, src\/vendor, vercel\.ts\. Nothing was published/,
    );
    assert.doesNotMatch(error.message, /README|obsolete|notes\.yml/);
    assert.deepEqual(writes, [], "nothing was written to the repository");
    assert.equal(await ctx.evidenceStore.readPublication(), undefined);
  } finally {
    cleanupContext(ctx);
  }
});

void test("a first publication onto an existing site is refused with what to do; a fresh repository is not", async () => {
  const ctx = await prepareContext();
  try {
    const existing = await publishOnto(ctx, [
      { path: "README.md" },
      { path: "package.json" },
      { path: "src/pages/index.astro" },
    ]);
    assert.ok(existing.error instanceof BuildError);
    assert.match(
      existing.error.message,
      /already holds a site Website-Bot did not generate \(no \.l9\/generated-manifest\.json\): package\.json, src\/pages\/index\.astro\..*Publish to an empty repository or a new branch \(deploy\.source_branch\)/,
    );
    assert.deepEqual(existing.writes, []);

    // What repository provisioning leaves, and a build file already holding the generated bytes.
    const page = readFileSync(resolve(ctx.outputDir, "src/pages/index.astro"));
    const fresh = await publishOnto(ctx, [
      { path: "README.md" },
      { path: "LICENSE" },
      { path: "src/pages/index.astro", sha: gitBlobSha(page) },
    ]);
    assert.equal(fresh.error, undefined);
    assert.ok(!fresh.submitted.some((entry) => entry.sha === null), "nothing is deleted");
  } finally {
    cleanupContext(ctx);
  }
});

void test("build-affecting paths are the ones the client's build or host reads", () => {
  for (const path of [
    "src/content/blog/post.md",
    "public/robots.txt",
    "api/hello.ts",
    "node_modules/astro/package.json",
    ".vercel/output/config.json",
    "vercel.json",
    "astro.config.ts",
    "middleware.ts",
    "tsconfig.base.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    ".env.production",
  ])
    assert.equal(isBuildAffectingPath(path), true, path);
  for (const path of [
    "README.md",
    "LICENSE",
    ".gitignore",
    ".env.example",
    ".github/workflows/ci.yml",
    "docs/src/notes.md",
    "docs/vercel.json",
  ])
    assert.equal(isBuildAffectingPath(path), false, path);
});

const GOOGLE = "google0123456789abcdef.html";
const INDEXNOW_KEY = "5f0c1e2d3b4a4f6e8d7c6b5a49382716";
void test("site-ownership files are kept beside the generated site", async () => {
  const ctx = await prepareContext();
  try {
    const { error, submitted } = await publishOnto(
      ctx,
      [
        { path: `public/${GOOGLE}`, content: `google-site-verification: ${GOOGLE}` },
        { path: `public/${INDEXNOW_KEY}.txt`, content: `${INDEXNOW_KEY}\n` },
        { path: "public/.well-known/security.txt", content: "Contact: mailto:a@example.com" },
      ],
      [MANIFEST_PATH],
    );
    assert.equal(error, undefined);
    assert.ok(!submitted.some((entry) => /google|well-known/.test(entry.path)));
    assert.deepEqual((await ctx.evidenceStore.readPublication())?.value.deletedPaths, []);
  } finally {
    cleanupContext(ctx);
  }
});

void test("a page, a script or a link under a verification name is refused", async () => {
  const ctx = await prepareContext();
  try {
    const proof = `google-site-verification: ${GOOGLE}`;
    for (const entry of [
      { path: `public/${GOOGLE}`, content: `${proof}<script src="/x.js"></script>` },
      {
        path: `public/${GOOGLE}`,
        content: "google-site-verification: googleffffffffffffffff.html",
      },
      { path: `public/${GOOGLE}`, content: proof, mode: "120000" },
      // Microsoft documents no format for it, so nothing can prove its content.
      { path: "public/BingSiteAuth.xml", content: "<users><user>0123456789ABCDEF</user></users>" },
      { path: `public/${INDEXNOW_KEY}.txt`, content: "another-key" },
      { path: "public/llms-full.txt", content: "# Everything about us" },
      { path: "public/.well-known/page.html", content: proof },
    ]) {
      const { error, writes } = await publishOnto(ctx, [entry], [MANIFEST_PATH]);
      assert.ok(error instanceof BuildError, entry.path);
      assert.equal(error.code, "SOURCE_PUBLISH_CONFLICT");
      assert.ok(error.message.includes(entry.path));
      assert.deepEqual(writes, []);
    }
  } finally {
    cleanupContext(ctx);
  }
});

void test("only exact verification names are considered", () => {
  for (const path of [
    `public/verify/${GOOGLE}`,
    "public/google.html",
    "public/googleanalytics.html",
    "public/BingSiteAuth.xml",
    "public/.well-known/nested/file.txt",
    "public/.well-known/app.js",
    "public/.well-known/.hidden",
    "public/short.txt",
    `src/pages/${GOOGLE}`,
  ])
    assert.equal(ownershipCheck(path), undefined, path);
  assert.ok(ownershipCheck("public/.well-known/apple-app-site-association"));
});
