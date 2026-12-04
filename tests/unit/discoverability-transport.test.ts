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
import { goodSiteFiles, goodSpec, page, writeSite } from "../helpers/discoverabilityFixtures.js";

const TRANSPORT = [
  "transport.certificate_valid",
  "transport.https_redirect",
  "transport.canonical_host_redirect",
  "transport.no_mixed_content",
  "transport.hsts_recorded",
] as const;
const HOST = "www.example-client.com";
const TWIN = "example-client.com";
const DAY = 86_400_000;

interface ProbeShape {
  certificate?: Partial<Awaited<ReturnType<TransportProbe["certificate"]>>>;
  redirects?: Record<string, RedirectHop[]>;
  resolves?: Record<string, boolean>;
}

function probe(shape: ProbeShape = {}): TransportProbe {
  const now = Date.now();
  const redirects: Record<string, RedirectHop[]> = {
    [`http://${HOST}/`]: [
      { url: `http://${HOST}/`, status: 301, location: `https://${HOST}/` },
      { url: `https://${HOST}/`, status: 200 },
    ],
    [`https://${TWIN}/`]: [
      { url: `https://${TWIN}/`, status: 308, location: `https://${HOST}/` },
      { url: `https://${HOST}/`, status: 200 },
    ],
    ...shape.redirects,
  };
  return {
    certificate: () =>
      Promise.resolve({
        authorized: true,
        hostnameMatches: true,
        validFrom: new Date(now - 30 * DAY).toUTCString(),
        validTo: new Date(now + 60 * DAY).toUTCString(),
        ...shape.certificate,
      }),
    redirects: (url) => {
      const chain = redirects[url];
      return chain ? Promise.resolve(chain) : Promise.reject(new Error(`no route to ${url}`));
    },
    resolves: (host) => Promise.resolve(shape.resolves?.[host] ?? true),
  };
}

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

function statusOf(report: DiscoverabilityReport, id: string): string[] {
  return rows(report, id).map((row) => row.status);
}

void test("P-1: contract 1.2.0 declares the five transport checks, URL mode only", () => {
  const { contract } = loadCheckContract();
  assert.equal(contract.version, "1.2.0");
  for (const id of TRANSPORT) {
    const check = contract.checks.find((candidate) => candidate.id === id);
    assert.ok(check, id);
    assert.deepEqual(check.modes, ["url"], id);
    assert.equal(check.class, "transport", id);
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
  }
  assert.equal(report.status, "PASS");
  assert.equal(report.summary.not_run_out_of_mode, TRANSPORT.length);
});

void test("P-1: URL mode with a sound transport passes every transport check", async () => {
  const report = await validateDiscoverability(
    urlModeSource(goodSiteFiles(), probe()),
    goodSpec({ aliases: [TWIN] }),
  );
  for (const id of TRANSPORT) assert.deepEqual(statusOf(report, id), ["PASS"], id);
  assert.match(rows(report, "transport.hsts_recorded")[0].detail, /max-age=31536000/);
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
      statusOf(report, "transport.certificate_valid"),
      ["FAIL"],
      JSON.stringify(certificate),
    );
  }
});

void test("P-1: http to https must be 301 or 308, end on the https origin, in at most 2 hops", async () => {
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
  ] as RedirectHop[][]) {
    const report = await validateDiscoverability(
      urlModeSource(goodSiteFiles(), probe({ redirects: { [http]: chain } })),
      goodSpec({ aliases: [TWIN] }),
    );
    assert.deepEqual(
      statusOf(report, "transport.https_redirect"),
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
    { resolves: { [TWIN]: false } },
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

void test("P-1: a missing Strict-Transport-Security header fails hsts_recorded", async () => {
  const report = await validateDiscoverability(
    urlModeSource(goodSiteFiles(), probe(), {}),
    goodSpec(),
  );
  assert.deepEqual(statusOf(report, "transport.hsts_recorded"), ["FAIL"]);
});
