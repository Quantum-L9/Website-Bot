// L9_META: layer=test, role=c15_hosting_headers, status=active, version=1.0.0
//
// Campaign 15 L1: every compiled site's hosting configuration carries the security response
// headers and the hashed-asset cache rule that src/build-sandbox/shell-policy.ts owns. The values
// reach a compiled vercel.json only through the website-bot.shell-policy input, the legacy
// assembler writes the same rules through vercelHeaderRules, and the post-build validator refuses
// a project whose vercel.json lacks any of them or changes a value.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { hostingHeaderFindings } from "../../src/build-sandbox/postvalidate.js";
import {
  HASHED_ASSET_CACHE_CONTROL,
  HASHED_ASSET_SOURCE,
  SECURITY_RESPONSE_HEADERS,
  shellPolicy,
  vercelHeaderRules,
} from "../../src/build-sandbox/shell-policy.js";
import { responseHeaderValues } from "../../src/realization/shellPolicyInput.js";

const ROOT = process.cwd();
const REQUESTS = "semantic/sce-gdr-02";
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");

type Request = { output_root: string; semantic_inputs: { ref: string; path: string }[] };
const requests = (): [string, Request][] =>
  readdirSync(join(ROOT, REQUESTS))
    .filter((name) => name.endsWith(".compile-request.yaml"))
    .map((name) => [name, parse(read(`${REQUESTS}/${name}`)) as Request]);

function project(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "c15-hosting-"));
  if (config !== undefined)
    writeFileSync(
      join(dir, "vercel.json"),
      typeof config === "string" ? config : JSON.stringify(config),
    );
  return dir;
}

function withProject(config: unknown, check: (dir: string) => void): void {
  const dir = project(config);
  try {
    check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const legacyConfig = () => ({ headers: vercelHeaderRules(shellPolicy()) });

test("the rules carry the CSP, every security header, and the immutable hashed-asset cache", () => {
  const [pages, assets] = vercelHeaderRules(shellPolicy());
  assert.equal(pages?.source, "/(.*)");
  assert.deepEqual(
    pages?.headers.map((h) => h.key),
    ["Content-Security-Policy", ...Object.values(SECURITY_RESPONSE_HEADERS).map((h) => h.key)],
  );
  assert.deepEqual(assets, {
    source: HASHED_ASSET_SOURCE,
    headers: [{ key: "Cache-Control", value: HASHED_ASSET_CACHE_CONTROL }],
  });
  assert.match(SECURITY_RESPONSE_HEADERS.strict_transport_security.value, /^max-age=\d+$/);
  assert.ok(
    Number(SECURITY_RESPONSE_HEADERS.strict_transport_security.value.slice(8)) >= 31_536_000,
  );
});

test("the shell-policy input publishes exactly the values shell-policy.ts owns", () => {
  const values = responseHeaderValues();
  for (const [name, header] of Object.entries(SECURITY_RESPONSE_HEADERS))
    assert.equal(values[name as keyof typeof values], header.value, name);
  assert.equal(values.asset_cache_control, HASHED_ASSET_CACHE_CONTROL);
});

test("every committed compile request realizes a vercel.json the hosting check accepts", () => {
  const all = requests();
  assert.ok(all.length >= 6, "every committed sce-gdr-02 request is covered");
  for (const [name, request] of all) {
    assert.deepEqual(hostingHeaderFindings(join(ROOT, request.output_root)), [], name);
    const input = request.semantic_inputs.find((entry) =>
      entry.ref.startsWith("website-bot.shell-policy/"),
    );
    const doc = JSON.parse(read(input?.path ?? "")) as {
      response_headers: Record<string, string>;
    };
    assert.deepEqual(doc.response_headers, responseHeaderValues(), `${name}: committed input`);
  }
});

test("the legacy assembler's rules pass the same check", () => {
  withProject(legacyConfig(), (dir) => assert.deepEqual(hostingHeaderFindings(dir), []));
});

test("a missing vercel.json, a missing header, a changed value or a missing cache rule is refused", () => {
  const findings = (dir: string) => hostingHeaderFindings(dir).map((f) => `${f.rule}:${f.detail}`);
  withProject(undefined, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-config-missing:no vercel.json"]),
  );
  withProject("{not json", (dir) =>
    assert.equal(hostingHeaderFindings(dir)[0]?.rule, "hosting-config-invalid"),
  );

  const noHsts = legacyConfig();
  noHsts.headers[0].headers = noHsts.headers[0].headers.filter(
    (h) => h.key !== "Strict-Transport-Security",
  );
  withProject(noHsts, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-missing:Strict-Transport-Security"]),
  );

  const weakened = legacyConfig();
  const referrer = weakened.headers[0].headers.find((h) => h.key === "Referrer-Policy");
  if (referrer) referrer.value = "unsafe-url";
  withProject(weakened, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-value:Referrer-Policy: unsafe-url"]),
  );

  const noCache = { headers: legacyConfig().headers.slice(0, 1) };
  withProject(noCache, (dir) =>
    assert.deepEqual(findings(dir), [
      `hosting-header-missing:Cache-Control for ${HASHED_ASSET_SOURCE}`,
    ]),
  );

  const noCsp = legacyConfig();
  noCsp.headers[0].headers = noCsp.headers[0].headers.slice(1);
  withProject(noCsp, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-missing:Content-Security-Policy"]),
  );
});

test("header names match case-insensitively, as HTTP does", () => {
  const lower = legacyConfig();
  for (const header of lower.headers[0].headers) header.key = header.key.toLowerCase();
  withProject(lower, (dir) => assert.deepEqual(hostingHeaderFindings(dir), []));
});
