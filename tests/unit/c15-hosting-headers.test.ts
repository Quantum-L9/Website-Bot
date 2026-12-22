// L9_META: layer=test, role=c15_hosting_headers, status=active, version=1.0.0
//
// Campaign 15 L1: every compiled site's hosting configuration carries the security response
// headers and the hashed-asset cache rule that src/build-sandbox/shell-policy.ts owns. The values
// reach a compiled vercel.json only through the website-bot.shell-policy input, and
// CompilerRealizationStage refuses a realized tree whose vercel.json differs from them.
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

const CSP = shellPolicy().header;
const ownedConfig = () => ({ headers: vercelHeaderRules(shellPolicy()) });
const hostingFindings = (dir: string) => hostingHeaderFindings(dir, CSP);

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
    const input = request.semantic_inputs.find((entry) =>
      entry.ref.startsWith("website-bot.shell-policy/"),
    );
    const doc = JSON.parse(read(input?.path ?? "")) as {
      header: string;
      response_headers: Record<string, string>;
    };
    const realized = join(ROOT, request.output_root);
    assert.deepEqual(hostingHeaderFindings(realized, doc.header), [], name);
    assert.deepEqual(doc.response_headers, responseHeaderValues(), `${name}: committed input`);
  }
});

test("the rules shell-policy.ts owns pass the check", () => {
  withProject(ownedConfig(), (dir) => assert.deepEqual(hostingFindings(dir), []));
});

test("a missing vercel.json, a missing header, a changed value or a missing cache rule is refused", () => {
  const findings = (dir: string) => hostingFindings(dir).map((f) => `${f.rule}:${f.detail}`);
  withProject(undefined, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-config-missing:no vercel.json"]),
  );
  withProject("{not json", (dir) =>
    assert.equal(hostingFindings(dir)[0]?.rule, "hosting-config-invalid"),
  );

  const noHsts = ownedConfig();
  noHsts.headers[0].headers = noHsts.headers[0].headers.filter(
    (h) => h.key !== "Strict-Transport-Security",
  );
  withProject(noHsts, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-missing:Strict-Transport-Security"]),
  );

  const weakened = ownedConfig();
  const referrer = weakened.headers[0].headers.find((h) => h.key === "Referrer-Policy");
  if (referrer) referrer.value = "unsafe-url";
  withProject(weakened, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-value:Referrer-Policy: unsafe-url"]),
  );

  const noCache = { headers: ownedConfig().headers.slice(0, 1) };
  withProject(noCache, (dir) =>
    assert.deepEqual(findings(dir), [
      `hosting-header-missing:Cache-Control for ${HASHED_ASSET_SOURCE}`,
    ]),
  );

  const noCsp = ownedConfig();
  noCsp.headers[0].headers = noCsp.headers[0].headers.slice(1);
  withProject(noCsp, (dir) =>
    assert.deepEqual(findings(dir), ["hosting-header-missing:Content-Security-Policy"]),
  );
});

test("header names match case-insensitively, as HTTP does", () => {
  const lower = ownedConfig();
  for (const header of lower.headers[0].headers) header.key = header.key.toLowerCase();
  withProject(lower, (dir) => assert.deepEqual(hostingFindings(dir), []));
});

test("an altered CSP, a conditional rule and a second rule for an owned header are refused", () => {
  const findings = (dir: string) => hostingFindings(dir).map((f) => f.rule);
  const open = "default-src * 'unsafe-inline' 'unsafe-eval'";

  const altered = ownedConfig();
  altered.headers[0].headers[0].value = open;
  withProject(altered, (dir) => assert.deepEqual(findings(dir), ["hosting-header-value"]));

  const repeated = ownedConfig();
  repeated.headers[0].headers.push({ key: "content-security-policy", value: open });
  withProject(repeated, (dir) => assert.deepEqual(findings(dir), ["hosting-header-override"]));

  for (const index of [0, 1])
    for (const condition of ["has", "missing"]) {
      const conditional = ownedConfig();
      Object.assign(conditional.headers[index], { [condition]: [{ type: "header", key: "x-a" }] });
      withProject(conditional, (dir) =>
        assert.deepEqual(findings(dir), ["hosting-rule-conditional"], `${condition} ${index}`),
      );
    }

  const second = ownedConfig();
  second.headers.push({
    source: "/:path*",
    headers: [
      { key: "Strict-Transport-Security", value: "max-age=0" },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "Content-Security-Policy", value: open },
    ],
  });
  withProject(second, (dir) =>
    assert.deepEqual(findings(dir), Array(3).fill("hosting-header-override")),
  );

  // A rule for a header the factory does not own is not its business.
  const unrelated = ownedConfig();
  unrelated.headers.push({ source: "/feed.xml", headers: [{ key: "X-Feed", value: "1" }] });
  withProject(unrelated, (dir) => assert.deepEqual(findings(dir), []));
});
