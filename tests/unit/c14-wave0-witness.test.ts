// L9_META: layer=test, role=c14_wave0_compiler_sufficiency_witness, status=active, version=1.0.0
//
// Campaign 14 wave 0: the pinned Semantic Compiler realizes what the visual capabilities need with
// its two existing bindings, so no compiler change is required. A scratch request, derived from the
// committed Replay Plumbing request, adds three outputs:
//   - a component template with a processed <script> (l9.binding/templated-text@1);
//   - a stylesheet template (l9.binding/templated-text@1);
//   - a binary asset (l9.binding/opaque-asset@1);
// and a page that uses all three. The witness proves:
//   1. the compiler realizes the request, and two clean compiles are byte-identical;
//   2. each realized file equals its template or asset (the asset byte for byte);
//   3. Astro builds the realized tree, ships the asset unchanged, and emits the component script
//      as a module file under /_astro/ when the scripts are not inlined by size.
// It needs the compiler; without L9_SEMANTIC_COMPILER_ROOT it is skipped with that reason.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { deflateSync } from "node:zlib";
import { parse, stringify } from "yaml";
import { compilerPipeline } from "../../src/campaigns/compiler-pipeline.js";

const ROOT = process.cwd();
const BASE = "semantic/sce-gdr-02/replay-plumbing.v1.compile-request.yaml";
const COMPILER = process.env.L9_SEMANTIC_COMPILER_ROOT;

type Output = Record<string, unknown> & { id: string; path: string };
type Request = Record<string, unknown> & { outputs: Output[]; output_root: string };

const sha256 = (bytes: Buffer | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function files(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.set(relative(root, path).replaceAll("\\", "/"), readFileSync(path));
    }
  };
  walk(root);
  return out;
}

/** A valid 4x4 RGBA PNG, built here so the asset is deterministic and owned by this test. */
function png(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(4, 0);
  header.writeUInt32BE(4, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.concat(
    Array.from({ length: 4 }, (_, y) =>
      Buffer.concat([
        Buffer.from([0]),
        Buffer.from(Array.from({ length: 16 }, (_, i) => (i * 17 + y * 40) & 0xff)),
      ]),
    ),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// The component's script is deliberately larger than Vite's default 4 KiB inline limit, so this
// witness observes Astro's external-module path; whether a small script is inlined is the shell's
// configuration (gap W0-G1 in docs/campaigns/campaign-14-visual-experience/README.md), not the
// compiler's.
const SCRIPT_BODY = Array.from(
  { length: 160 },
  (_, i) => `  document.documentElement.dataset.witnessStep${i} = String(${i});`,
).join("\n");

const COMPONENT = `---
// Wave 0 witness component: markup, a processed script and nothing client-specific.
---
<div class="witness-capability" data-witness-capability>witness</div>
<script>
${SCRIPT_BODY}
  document.querySelector("[data-witness-capability]")?.setAttribute("data-witness-ran", "true");
</script>
`;
const STYLES = `.witness-capability { display: block; padding: 1rem; }\n`;
const PAGE = `---
import "../styles/witness.css";
import Witness from "../components/Witness.astro";
---
<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>witness</title></head>
<body><main><Witness /><img src="/witness/asset.png" alt="witness asset" width="4" height="4" /></main></body></html>
`;

function scratchRequest(dir: string, outputRoot: string): string {
  const rel = relative(ROOT, dir).replaceAll("\\", "/");
  const write = (name: string, body: Buffer | string) => {
    writeFileSync(join(dir, name), body);
    return { path: `${rel}/${name}`, digest: sha256(body) };
  };
  const base = parse(readFileSync(join(ROOT, BASE), "utf8")) as Request;
  const text = (id: string, template: { path: string; digest: string }): Output => ({
    id,
    path: id,
    binding_chain: ["l9.binding/templated-text@1"],
    target_ir_contract: "l9.target-ir/templated-text@1",
    template,
    values: {},
  });
  const request: Request = {
    ...base,
    output_root: outputRoot,
    outputs: [
      ...base.outputs,
      text("src/components/Witness.astro", write("Witness.astro.template", COMPONENT)),
      text("src/styles/witness.css", write("witness.css.template", STYLES)),
      text("src/pages/witness.astro", write("witness-page.astro.template", PAGE)),
      {
        id: "public/witness/asset.png",
        path: "public/witness/asset.png",
        binding_chain: ["l9.binding/opaque-asset@1"],
        target_ir_contract: "l9.target-ir/opaque-asset@1",
        asset: write("asset.png", png()),
      },
    ],
  };
  const path = join(dir, "request.yaml");
  writeFileSync(path, stringify(request, { lineWidth: 0 }));
  return relative(ROOT, path).replaceAll("\\", "/");
}

test("wave 0: the pinned compiler realizes a scripted component, a stylesheet and a binary asset, byte-stable, and Astro builds them", {
  skip: COMPILER
    ? false
    : "set L9_SEMANTIC_COMPILER_ROOT to the compiler checkout at the qualified pin (the compiler is not a Website-Bot dependency)",
  timeout: 900_000,
}, async () => {
  mkdirSync(join(ROOT, "build"), { recursive: true });
  const scratch = mkdtempSync(join(ROOT, "build", "c14-wave0-"));
  try {
    const pipeline = compilerPipeline({ root: ROOT, config: {} as never });
    const rel = relative(ROOT, scratch).replaceAll("\\", "/");
    const roots = [`${rel}/realized-a`, `${rel}/realized-b`];
    for (const [index, outputRoot] of roots.entries()) {
      const requestPath = scratchRequest(join(scratch), outputRoot);
      const compiled = await pipeline.compile(requestPath);
      assert.equal(compiled.status, "succeeded", `compile ${index}: ${JSON.stringify(compiled)}`);
    }
    const [a, b] = roots.map((root) => files(join(ROOT, root)));
    assert.deepEqual(a, b, "two clean compiles of one request are byte-identical");

    const realized = a as Map<string, Buffer>;
    assert.equal(realized.get("src/components/Witness.astro")?.toString("utf8"), COMPONENT);
    assert.equal(realized.get("src/styles/witness.css")?.toString("utf8"), STYLES);
    assert.ok(
      realized.get("public/witness/asset.png")?.equals(png()),
      "asset realized byte for byte",
    );

    const built = await pipeline.build(join(ROOT, roots[0] as string), join(scratch, "work"));
    assert.ok("dist" in built, `build: ${JSON.stringify(built)}`);
    const dist = (built as { dist: string }).dist;
    assert.ok(
      readFileSync(join(dist, "witness/asset.png")).equals(png()),
      "asset shipped unchanged",
    );
    const html = readFileSync(join(dist, "witness/index.html"), "utf8");
    assert.match(html, /data-witness-capability/);
    const external = [...html.matchAll(/<script type="module" src="(\/_astro\/[^"]+\.js)"/g)].map(
      (m) => m[1] as string,
    );
    assert.equal(external.length, 1, `one external module script: ${html.slice(0, 600)}`);
    assert.ok(existsSync(join(dist, (external[0] as string).slice(1))), "the module file exists");
    assert.match(
      readFileSync(join(dist, (external[0] as string).slice(1)), "utf8"),
      /witnessStep159/,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
