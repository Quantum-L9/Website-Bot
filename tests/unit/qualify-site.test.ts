// L9_META: layer=test, role=site_qualification, status=active, version=1.0.0
//
// scripts/quality/qualify-site.ts judges only the site its artifact manifest records. The checks it
// runs have their own tests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stringify } from "yaml";
import { sha256File, sha256Text } from "../../src/services/hashing.js";

const SPEC = "semantic/c16/scrapmanagement_com.champion.compile-request.yaml";

function judge(site: { file?: string; input?: { ref: string; path: string; digest: string } }) {
  const dir = mkdtempSync(join(tmpdir(), "qualify-"));
  try {
    const tree = join(dir, "package");
    const built = join(dir, "site");
    mkdirSync(join(tree, "evidence"), { recursive: true });
    mkdirSync(built);
    writeFileSync(join(tree, "package.json"), "{}");
    writeFileSync(join(built, "package.json"), site.file ?? "{}");
    writeFileSync(
      join(tree, "evidence/artifact-manifest.yaml"),
      stringify({
        emission: {
          artifacts: [{ path: "package.json", digest: `sha256:${sha256Text("{}")}` }],
          semantic_inputs: site.input ? [site.input] : [],
        },
      }),
    );
    const out = join(dir, "out");
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/quality/qualify-site.ts",
        "--package",
        tree,
        "--site",
        built,
        "--out",
        out,
      ],
      { encoding: "utf-8" },
    );
    return { status: run.status, stderr: run.stderr, judged: existsSync(out) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const REFUSALS: [string, Parameters<typeof judge>[0], RegExp][] = [
  ["an edited site file", { file: "{ }" }, /is not the file the artifact manifest records/],
  ["a site without a DomainSpec", {}, /names no website-bot\.domain-spec/],
  [
    "a DomainSpec under another digest",
    { input: { ref: "website-bot.domain-spec/x", path: SPEC, digest: `sha256:${"0".repeat(64)}` } },
    /is not the website-bot\.domain-spec the site was made from/,
  ],
];
for (const [label, site, message] of REFUSALS)
  test(`not judged: ${label}`, () => {
    const { status, stderr, judged } = judge(site);
    assert.equal(status, 2, stderr);
    assert.match(stderr, message);
    assert.equal(judged, false);
  });

test("the pinned digest is read from the file itself", () => {
  const { status, stderr } = judge({
    input: { ref: "website-bot.domain-spec/x", path: SPEC, digest: `sha256:${sha256File(SPEC)}` },
  });
  // Past the DomainSpec: the next input this site does not name is what stops it.
  assert.equal(status, 2, stderr);
  assert.match(stderr, /names no website-bot\.shell-policy/);
});
