// L9_META: layer=test, role=package_client_files, status=active, version=1.0.0
//
// The release package carries the factory, not its clients. 3.1.0 already shipped the client files
// listed in tests/fixtures/package/known-client-files.json. The package may carry no other one:
// keep a new client file out with an exclusion under "files" in package.json. The list only shrinks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const KNOWN = JSON.parse(
  readFileSync("tests/fixtures/package/known-client-files.json", "utf8"),
) as string[];

// A client's files carry its domain (`<name>_com.…`, `<name>_com/…`) or its name. A picture under
// semantic/ is always a client's: the factory's own pictures live in its templates.
const CLIENT_DOMAIN = /(^|\/)[a-z0-9-]+_[a-z]{2,6}(\.|\/)/;
const CLIENT_NAME = /scrapmanagement|quantumaipartners|safehaven|supplementalinsurance/i;
const CLIENT_PICTURE = /^semantic\/.*\.(avif|gif|jpe?g|png|svg|webp)$/i;
const DOMAIN_FOLDERS = /^(semantic|config\/campaigns)\//;

function isClientFile(path: string): boolean {
  return (
    (DOMAIN_FOLDERS.test(path) && CLIENT_DOMAIN.test(path)) ||
    CLIENT_NAME.test(path) ||
    CLIENT_PICTURE.test(path)
  );
}

function packedFiles(): string[] {
  const report = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "ignore"],
  });
  return (JSON.parse(report) as { files: { path: string }[] }[])[0].files.map((file) => file.path);
}

test("the release package carries no client file that 3.1.0 did not carry", () => {
  const packed = packedFiles();
  assert.ok(packed.includes("src/pipeline/BuildContext.ts"), "the package list was read");
  const known = new Set(KNOWN);
  assert.deepEqual(
    packed.filter((path) => isClientFile(path) && !known.has(path)),
    [],
    'client files would be published; exclude them under "files" in package.json',
  );
});

test("the check recognises the client files that are kept out of the package", () => {
  for (const path of [
    "semantic/c16/images/scrapmanagement_com.presentation-hero-640w.webp",
    "semantic/c16/scrapmanagement_com.champion.compile-request.yaml",
    "semantic/foundation-aligned/quantumaipartners_com/site-realization.yaml",
  ]) {
    assert.ok(existsSync(path), `${path} is in the repository`);
    assert.ok(isClientFile(path), path);
    assert.ok(!KNOWN.includes(path), path);
  }
  assert.ok(isClientFile("semantic/c17/some-new-client_com.semantic-spec.yaml"));
  assert.ok(isClientFile("semantic/c17/images/hero.webp"));
  assert.ok(!isClientFile("semantic/site-product/product-topology.yaml"));
});
