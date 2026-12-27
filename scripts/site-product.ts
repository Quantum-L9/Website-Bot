// L9_META: layer=cli, role=site_product_source, status=active, version=1.0.0
//
// Restates a compile request as the canonical product sources of its site
// (src/realization/siteProduct.ts).
//
//   npx tsx scripts/site-product.ts --compile-request <request.yaml> --documents <dir> [--check]
//   npx tsx scripts/site-product.ts --compile-request <request.yaml> --out <new dir>
//
// --documents writes only the four generated documents, the form a specimen is committed in;
// --check fails unless they are current. --out also copies every pinned file, which is the complete
// source root `l9-semantic-compiler package-build --source-root` reads.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readCompileRequest } from "../src/realization/compileRequestSelection.js";
import { type SiteRequest, siteProduct, writeSiteProduct } from "../src/realization/siteProduct.js";

const { values } = parseArgs({
  options: {
    "compile-request": { type: "string" },
    documents: { type: "string" },
    out: { type: "string" },
    check: { type: "boolean" },
  },
});
const request = values["compile-request"];
if (!request || Boolean(values.documents) === Boolean(values.out))
  throw new Error("usage: --compile-request <request> (--documents <dir> [--check] | --out <dir>)");
const root = process.cwd();
const product = siteProduct(readCompileRequest(request, root) as SiteRequest, root);
if (values.out) {
  const out = resolve(values.out);
  if (existsSync(out) && readdirSync(out).length > 0) throw new Error(`${values.out} is not empty`);
  writeSiteProduct(product, root, out);
} else {
  const directory = resolve(values.documents as string);
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of Object.entries(product.documents)) {
    const file = join(directory, name);
    if (!values.check) writeFileSync(file, text, "utf-8");
    else if (!existsSync(file) || readFileSync(file, "utf-8") !== text)
      throw new Error(`${file} is stale; run this command without --check`);
  }
}
console.log(
  JSON.stringify({
    product: product.productRef,
    contract: product.contract,
    routes: product.routes,
  }),
);
