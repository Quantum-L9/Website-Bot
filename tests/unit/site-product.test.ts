// L9_META: layer=test, role=site_product, status=active, version=1.0.0
//
// One deriver states any client's site as canonical product sources (src/realization/siteProduct.ts).
// Two clients that share nothing but it are its witnesses; their committed documents must be current.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { BuildError } from "../../src/pipeline/BuildError.js";
import { readCompileRequest } from "../../src/realization/compileRequestSelection.js";
import { FORM_STYLE_OUTPUT, withFormStyleOutput } from "../../src/realization/formStyle.js";
import {
  type SiteRequest,
  servedPath,
  siteProduct,
  writeSiteProduct,
} from "../../src/realization/siteProduct.js";
import { sha256File, sha256Text } from "../../src/services/hashing.js";

const ROOT = process.cwd();
const WITNESSES = {
  quantumaipartners_com: "semantic/sce-gdr-02/quantumaipartners_com.v3.compile-request.yaml",
  scrapmanagement_com: "semantic/c16/scrapmanagement_com.champion.compile-request.yaml",
};
const PLAIN = "semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml";
const load = (path: string) => readCompileRequest(path, ROOT) as SiteRequest;
const refused = (message: RegExp) => (error: unknown) =>
  error instanceof BuildError &&
  error.code === "COMPILER_REALIZATION_FAILED" &&
  message.test(error.message);

for (const [client, path] of Object.entries(WITNESSES)) {
  test(`${client}: the committed product sources are what the deriver writes, twice`, () => {
    const first = siteProduct(load(path), ROOT);
    assert.deepEqual(siteProduct(load(path), ROOT), first);
    for (const [name, text] of Object.entries(first.documents))
      assert.equal(
        readFileSync(join("semantic/foundation-aligned", client, name), "utf-8"),
        text,
        `${client}/${name} is stale: npm run site:product -- --compile-request ${path} --documents semantic/foundation-aligned/${client}`,
      );
  });

  test(`${client}: every document binds the exact site contract, and nothing required is empty`, () => {
    const { documents, contract, productRef } = siteProduct(load(path), ROOT);
    const doc = (name: string) => parse(documents[`${name}.yaml`] as string);
    assert.equal(contract.digest, `sha256:${sha256Text(documents["site-realization.yaml"] ?? "")}`);
    const topology = doc("product-topology");
    assert.equal(topology.product.id, productRef);
    assert.ok(topology.product.name && topology.purpose.statement);
    assert.equal(doc("repository-spec").product_binding.product_ref, productRef);
    assert.equal(
      doc("repository-spec").source_surfaces.authoritative.domain[0].digest,
      contract.digest,
    );
    assert.equal(
      doc("workflow-spec").inputs.required.site_realization_contract.digest,
      contract.digest,
    );
    // An input another product owns stays that product's.
    for (const input of load(path).semantic_inputs ?? [])
      assert.equal(
        topology.boundary.does_not_own.some((line: string) => line.startsWith(`${input.ref}, `)),
        input.semantic_owner !== "Quantum-L9/Website-Bot",
        input.ref,
      );
  });

  test(`${client}: a complete source root holds every pinned file at its digest`, () => {
    const dir = mkdtempSync(join(tmpdir(), "site-product-"));
    try {
      const product = siteProduct(load(path), ROOT);
      writeSiteProduct(product, ROOT, dir);
      for (const pin of product.pinned)
        assert.equal(`sha256:${sha256File(join(dir, pin.path))}`, pin.digest, pin.path);
      for (const name of Object.keys(product.documents)) assert.ok(existsSync(join(dir, name)));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("the two clients share no client fact", () => {
  const scrap = JSON.stringify(siteProduct(load(WITNESSES.scrapmanagement_com), ROOT).documents);
  assert.doesNotMatch(scrap, /quantum ?ai|quantumaipartners/i);
});

test("a DomainSpec that states no offer gets the plain purpose of its site, not an invented one", () => {
  const plain = siteProduct(load(PLAIN), ROOT).documents["product-topology.yaml"] ?? "";
  assert.match(parse(plain).purpose.statement, /^Present .+ on the public routes of https:\/\//);
});

test("a stale pin, a missing page, an unowned input and a foreign path are refused", () => {
  const request = () => load(WITNESSES.quantumaipartners_com);
  const stale = request();
  stale.semantic_spec.digest = `sha256:${"0".repeat(64)}`;
  assert.throws(() => siteProduct(stale, ROOT), refused(/not the DomainSpec the request pins/));

  const pageless = request();
  pageless.outputs = pageless.outputs.filter((o) => !o.path.startsWith("src/pages/contact"));
  assert.throws(() => siteProduct(pageless, ROOT), refused(/declares \/contact without a page/));

  const unowned = request();
  delete unowned.semantic_inputs?.[0]?.semantic_owner;
  assert.throws(() => siteProduct(unowned, ROOT), refused(/no revision or no semantic owner/));

  const dir = mkdtempSync(join(tmpdir(), "site-product-"));
  try {
    for (const [pin, message] of [
      [{ path: "../x", digest: "sha256:0" }, /outside the workspace/],
      [{ path: "package.json", digest: "sha256:0" }, /not the file the request pins/],
    ] as const)
      assert.throws(
        () => writeSiteProduct({ ...siteProduct(request(), ROOT), pinned: [pin] }, ROOT, dir),
        refused(message),
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a page is named by the path Astro serves it at", () => {
  assert.deepEqual(
    [
      "src/pages/index.astro",
      "src/pages/a/index.astro",
      "src/pages/a.astro",
      "src/pages/robots.txt.ts",
      "src/pages/_part.astro",
      "src/pages/a/data.json",
      "src/layouts/Base.astro",
    ].map(servedPath),
    ["/", "/a", "/a", "/robots.txt", undefined, undefined, undefined],
  );
});

test("the form style address is declared exactly when its file is served: with the setting and without", () => {
  const declared = (match_site_style?: true) => {
    const request = load(PLAIN);
    const outputs = withFormStyleOutput(
      request.outputs,
      { match_site_style },
      (path) => `sha256:${sha256File(path)}`,
    );
    return siteProduct({ ...request, outputs }, ROOT).routes;
  };
  const style = { path: "/form-style.js", output: FORM_STYLE_OUTPUT };
  const [asked, plain] = [declared(true), declared()];
  assert.deepEqual(
    asked.filter((route) => route.path === style.path),
    [style],
  );
  assert.deepEqual(
    plain,
    asked.filter((route) => route.path !== style.path),
  );
  // As committed: no client asks today, so no committed site declares it.
  for (const path of [PLAIN, ...Object.values(WITNESSES)])
    assert.ok(!siteProduct(load(path), ROOT).routes.some((route) => route.path === style.path));
});
