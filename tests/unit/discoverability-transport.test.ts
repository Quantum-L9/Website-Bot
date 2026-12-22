// L9_META: layer=test, role=discoverability_transport, status=active, version=1.0.0
//
// Campaign 10 P-1: contract 1.2.0 transport checks, evaluated in URL mode only.
// A built directory cannot prove transport, so a directory run reports them
// NOT_RUN (out of mode) and they do not decide its status. In URL mode they are
// judged from an injected TransportProbe: no test makes a live request.

import assert from "node:assert/strict";
import test from "node:test";
import { loadCheckContract } from "../../src/discoverability/contract.js";
import {
  type ArtifactSource,
  directorySource,
  type RedirectHop,
  type TransportProbe,
} from "../../src/discoverability/source.js";
import {
  type DiscoverabilityReport,
  validateDiscoverability,
} from "../../src/discoverability/validate.js";
import {
  DAY,
  goodSiteFiles,
  goodSpec,
  TRANSPORT_HOST as HOST,
  type TransportProbeShape as ProbeShape,
  page,
  transportProbe as probe,
  TRANSPORT_TWIN as TWIN,
  writeSite,
} from "../helpers/discoverabilityFixtures.js";

const TRANSPORT = [
  "transport.certificate_valid",
  "transport.https_enforced",
  "transport.canonical_host_redirect",
  "transport.no_mixed_content",
  "transport.hsts",
] as const;
// Stateful checks only SEO-Bot's recurring monitor judges (CTO answer, 1.2.0).
const SURVEILLANCE = ["transport.certificate_expiry", "transport.certificate_changed"] as const;
const HSTS = { "strict-transport-security": "max-age=31536000; includeSubDomains" };

/** A URL-mode source serving the files, with response headers per path and a probe. */
function urlModeSource(
  files: Record<string, string>,
  transport?: TransportProbe,
  headers: Record<string, string> = HSTS,
): ArtifactSource {
  const site = directorySource(writeSite(files));
  return {
    mode: "url",
    target: `https://${HOST}`,
    ...(transport ? { transport } : {}),
    get: async (path, options) => {
      const response = await site.get(path, options);
      return { ...response, headers: { ...response.headers, ...headers } };
    },
  };
}

function rows(report: DiscoverabilityReport, id: string) {
  return report.checks.filter((row) => row.check_id === id);
}

function statusOf(report: DiscoverabilityReport, id: string, subject?: string): string[] {
  return rows(report, id)
    .filter((row) => subject === undefined || row.subject === subject)
    .map((row) => row.status);
}

void test("P-1: contract 1.3.0 declares five URL-mode and two surveillance transport checks", () => {
  const { contract } = loadCheckContract();
  assert.equal(contract.version, "1.3.0");
  for (const id of TRANSPORT) {
    const check = contract.checks.find((candidate) => candidate.id === id);
    assert.ok(check, id);
    assert.deepEqual(check.modes, ["url"], id);
    assert.equal(check.class, "transport", id);
  }
  for (const id of SURVEILLANCE) {
    const check = contract.checks.find((candidate) => candidate.id === id);
    assert.ok(check, id);
    assert.deepEqual(check.modes, ["surveillance"], id);
  }
});
void test("P-1: a built-directory run reports transport NOT_RUN, never PASS, and still passes", async () => {
  const report = await validateDiscoverability(
    directorySource(writeSite(goodSiteFiles())),
    goodSpec(),
  );
  for (const id of TRANSPORT) {
    assert.deepEqual(statusOf(report, id), ["NOT_RUN"], id);
    assert.equal(rows(report, id)[0].out_of_mode, true, id);
    assert.equal(rows(report, id)[0].reason, "not_applicable_offline", id);
  }
  for (const id of SURVEILLANCE) {
    assert.deepEqual(statusOf(report, id), ["NOT_RUN"], id);
    assert.equal(rows(report, id)[0].reason, "surveillance_only", id);
  }
  assert.equal(report.status, "PASS");
  assert.equal(report.summary.not_run_out_of_mode, TRANSPORT.length + SURVEILLANCE.length);
});

void test("P-1: URL mode with a sound transport passes every transport check", async () => {
  const report = await validateDiscoverability(
    urlModeSource(goodSiteFiles(), probe()),
    goodSpec({ aliases: [TWIN] }),
  );
  for (const id of TRANSPORT)
    assert.ok(
      statusOf(report, id).length > 0 && statusOf(report, id).every((status) => status === "PASS"),
      `${id}: ${JSON.stringify(rows(report, id))}`,
    );
  assert.match(rows(report, "transport.hsts")[0].detail, /max-age=31536000/);
  // Surveillance checks are never judged by Website-Bot and never fail its gate.
  for (const id of SURVEILLANCE) assert.equal(rows(report, id)[0].reason, "surveillance_only", id);
  assert.equal(report.status, "PASS");
});

void test("P-1: URL mode without a transport probe cannot judge transport and does not pass", async () => {
  const report = await validateDiscoverability(urlModeSource(goodSiteFiles()), goodSpec());
  for (const id of TRANSPORT) assert.deepEqual(statusOf(report, id), ["NOT_RUN"], id);
  assert.equal(report.status, "FAIL");
});

void test("P-1: an untrusted, mismatched, expired or not-yet-valid certificate fails", async () => {
  const now = Date.now();
  for (const certificate of [
    { authorized: false, error: "SELF_SIGNED_CERT_IN_CHAIN" },
    { hostnameMatches: false, error: "Hostname/IP does not match certificate's altnames" },
    { validTo: new Date(now - DAY).toUTCString() },
    { validFrom: new Date(now + DAY).toUTCString() },
  ]) {
    const report = await validateDiscoverability(
      urlModeSource(goodSiteFiles(), probe({ certificate })),
      goodSpec({ aliases: [TWIN] }),
    );
    assert.deepEqual(
      statusOf(report, "transport.certificate_valid", HOST),
      ["FAIL"],
      JSON.stringify(certificate),
    );
  }
});

void test("P-1: http to https must be 301 or 308, reach the https origin, no loop, at most 2 hops", async () => {
  const http = `http://${HOST}/`;
  for (const chain of [
    [
      { url: http, status: 302, location: `https://${HOST}/` },
      { url: `https://${HOST}/`, status: 200 },
    ],
    [{ url: http, status: 200 }],
    [
      { url: http, status: 301, location: `http://${TWIN}/` },
      { url: `http://${TWIN}/`, status: 301, location: `https://${TWIN}/` },
      { url: `https://${TWIN}/`, status: 301, location: `https://${HOST}/` },
      { url: `https://${HOST}/`, status: 200 },
    ],
    [
      { url: http, status: 301, location: `http://${TWIN}/` },
      { url: `http://${TWIN}/`, status: 301, location: http },
      { url: http, status: 0 },
    ],
  ] as RedirectHop[][]) {
    const report = await validateDiscoverability(
      urlModeSource(goodSiteFiles(), probe({ redirects: { [http]: chain } })),
      goodSpec({ aliases: [TWIN] }),
    );
    assert.deepEqual(
      statusOf(report, "transport.https_enforced", http),
      ["FAIL"],
      JSON.stringify(chain),
    );
  }
});

void test("P-1: the non-canonical twin host must 301/308 to the canonical origin", async () => {
  const twin = `https://${TWIN}/`;
  for (const shape of [
    { redirects: { [twin]: [{ url: twin, status: 200 }] } },
    {
      redirects: {
        [twin]: [
          { url: twin, status: 302, location: `https://${HOST}/` },
          { url: `https://${HOST}/`, status: 200 },
        ],
      },
    },
    // An unreachable counterpart fails (the probe has no route to it).
    { redirects: { [twin]: undefined as unknown as RedirectHop[] } },
  ] as ProbeShape[]) {
    const report = await validateDiscoverability(
      urlModeSource(goodSiteFiles(), probe(shape)),
      goodSpec({ aliases: [TWIN] }),
    );
    assert.deepEqual(
      statusOf(report, "transport.canonical_host_redirect"),
      ["FAIL"],
      JSON.stringify(shape),
    );
  }
});

void test("P-1: an http subresource on any public page is mixed content", async () => {
  const files = {
    ...goodSiteFiles(),
    "services/index.html": page("/services/", {
      head: '<script src="http://cdn.example.net/app.js"></script>',
    }),
  };
  const report = await validateDiscoverability(urlModeSource(files, probe()), goodSpec());
  assert.deepEqual(statusOf(report, "transport.no_mixed_content"), ["FAIL"]);
  assert.match(rows(report, "transport.no_mixed_content")[0].detail, /app\.js/);
});

void test("C15-L1: a missing Strict-Transport-Security header fails (1.3.0)", async () => {
  const report = await validateDiscoverability(
    urlModeSource(goodSiteFiles(), probe(), {}),
    goodSpec({ aliases: [TWIN] }),
  );
  assert.deepEqual(statusOf(report, "transport.hsts"), ["FAIL"]);
  const [row] = rows(report, "transport.hsts");
  assert.equal(row.informational, undefined);
  assert.match(row.detail, /HSTS absent/);
  assert.equal(report.status, "FAIL");
});

void test("C15-L1: an HSTS max-age below one year, or none, fails; one year or more passes", async () => {
  const judge = async (value: string) =>
    statusOf(
      await validateDiscoverability(
        urlModeSource(goodSiteFiles(), probe(), { "strict-transport-security": value }),
        goodSpec({ aliases: [TWIN] }),
      ),
      "transport.hsts",
    );
  assert.deepEqual(await judge("max-age=86400"), ["FAIL"]);
  assert.deepEqual(await judge("includeSubDomains"), ["FAIL"]);
  assert.deepEqual(await judge("max-age=31536000"), ["PASS"]);
  assert.deepEqual(await judge("max-age=63072000"), ["PASS"]);
});

void test("an HSTS value a browser must ignore (RFC 6797 6.1) fails, whatever digits it holds", async () => {
  const judge = async (value: string) =>
    statusOf(
      await validateDiscoverability(
        urlModeSource(goodSiteFiles(), probe(), { "strict-transport-security": value }),
        goodSpec({ aliases: [TWIN] }),
      ),
      "transport.hsts",
    );
  for (const malformed of [
    "max-age=63072000 includeSubDomains",
    "max-age=63072000abc",
    "max-age=63072000; max-age=0",
    "max-age=63072000; includeSubDomains; includeSubDomains",
    "max-age=-1",
    "max-age",
    'max-age="63072000',
  ])
    assert.deepEqual(await judge(malformed), ["FAIL"], malformed);
  for (const valid of [
    'max-age="63072000"',
    "Max-Age = 63072000 ; includeSubDomains; preload",
    "max-age=63072000;",
  ])
    assert.deepEqual(await judge(valid), ["PASS"], valid);
});
void test("P-1: every declared alias must be served by https and redirected from http", async () => {
  const alias = "example-client.net";
  const spec = goodSpec({ aliases: [TWIN, alias] });
  const certificates: string[] = [];
  const sound = probe({
    redirects: {
      [`http://${alias}/`]: [
        { url: `http://${alias}/`, status: 301, location: `https://${HOST}/` },
        { url: `https://${HOST}/`, status: 200 },
      ],
    },
  });
  const recording = {
    ...sound,
    certificate: (host: string) => {
      certificates.push(host);
      return sound.certificate(host);
    },
  };
  const passing = await validateDiscoverability(urlModeSource(goodSiteFiles(), recording), spec);
  assert.deepEqual(certificates, [HOST, TWIN, alias]);
  assert.deepEqual(statusOf(passing, "transport.https_enforced"), ["PASS", "PASS", "PASS"]);
  const failing = await validateDiscoverability(
    urlModeSource(
      goodSiteFiles(),
      probe({ redirects: { [`http://${alias}/`]: [{ url: `http://${alias}/`, status: 200 }] } }),
    ),
    spec,
  );
  assert.deepEqual(statusOf(failing, "transport.https_enforced"), ["PASS", "PASS", "FAIL"]);
});

void test("P-1: mixed content reaches srcset, icon links and inline CSS url(), not script text", async () => {
  for (const head of [
    '<link rel="icon" href="http://cdn.example.net/favicon.ico">',
    '<style>.hero{background:url("http://cdn.example.net/bg.png")}</style>',
  ]) {
    const files = { ...goodSiteFiles(), "services/index.html": page("/services/", { head }) };
    const report = await validateDiscoverability(urlModeSource(files, probe()), goodSpec());
    assert.deepEqual(statusOf(report, "transport.no_mixed_content"), ["FAIL"], head);
  }
  for (const body of [
    '<main><h1>S</h1><img srcset="https://cdn.example.net/a.png 1x, http://cdn.example.net/b.png 2x"></main>',
    '<main><h1>S</h1><div style="background-image:url(http://cdn.example.net/c.png)"></div></main>',
  ]) {
    const files = { ...goodSiteFiles(), "services/index.html": page("/services/", { body }) };
    const report = await validateDiscoverability(urlModeSource(files, probe()), goodSpec());
    assert.deepEqual(statusOf(report, "transport.no_mixed_content"), ["FAIL"], body);
  }
  const quoted = {
    ...goodSiteFiles(),
    "services/index.html": page("/services/", {
      head: "<script>const html = '<img src=\"http://example.net/x.png\">';</script>",
    }),
  };
  const report = await validateDiscoverability(urlModeSource(quoted, probe()), goodSpec());
  assert.deepEqual(statusOf(report, "transport.no_mixed_content"), ["PASS"]);
});

void test("P-1 (Codex #407): a quoted > inside an attribute does not hide later attributes", async () => {
  const body =
    '<main><h1>S</h1><img alt="a > b" src="http://cdn.example.net/a.png"><a title="x > y" href="/contact/">c</a></main>';
  const files = { ...goodSiteFiles(), "services/index.html": page("/services/", { body }) };
  const report = await validateDiscoverability(urlModeSource(files, probe()), goodSpec());
  assert.deepEqual(statusOf(report, "transport.no_mixed_content"), ["FAIL"]);
  assert.match(rows(report, "transport.no_mixed_content")[0].detail, /a\.png/);
});
