// L9_META: layer=test, role=posthog_snippet_browser, status=active, version=1.0.0
//
// The emitted analytics bootstrap, in a real browser, under the response headers the shell ships.
// array.js is replaced by the least that consumes the snippet the way posthog-js does
// (packages/browser/src/posthog-core.ts, init_from_snippet): it reads `window.posthog._i` once,
// initializes each entry, replays the matching queue, and takes over `window.posthog`. Nothing
// leaves the machine: both PostHog hosts are answered by the test.
//
// Chromium is Playwright's own where it is installed (CI installs it), else the image's copy. With
// neither, the launch fails and so does the test: it is never skipped.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { POSTHOG_EVENTS } from "@quantum-l9/bot-interop";
import { type Browser, chromium, type Page } from "playwright";
import { shellPolicy, vercelHeaderRules } from "../../src/build-sandbox/shell-policy.js";
import {
  POSTHOG_BOOTSTRAP_PATH,
  PostHogSnippetStage,
  posthogScriptHost,
} from "../../src/stages/PostHogSnippetStage.js";
import { cleanupContext, fixtureContext, withEnv } from "../helpers/siteFactoryFixture.js";

const KEY = "fixture-public-project-key";
const HOST = "https://us.i.posthog.com";
const POSTHOG_ORIGIN = /^https:\/\/us(-assets)?\.i\.posthog\.com$/;
const IMAGE_CHROMIUM = "/opt/pw-browsers/chromium";

function launch(): Promise<Browser> {
  const own = existsSync(chromium.executablePath()) || !existsSync(IMAGE_CHROMIUM);
  return chromium.launch(own ? {} : { executablePath: IMAGE_CHROMIUM });
}

const ARRAY_JS = `(function () {
  var REFERRER = "https://www.google.com/search?q=jane+roe&utm_source=news";
  var snippet = window.posthog;
  if (!snippet || !Array.isArray(snippet._i)) return;
  window.__inits = [];
  function Instance() {}
  Instance.prototype.capture = function (event, properties) {
    // before_send is the last step before an event is sent (posthog-core.ts, _runBeforeSend).
    var data = { event: event, properties: properties || {} };
    if (event === "$pageview") {
      data.properties = { $current_url: location.href, $referrer: REFERRER, ph_keyword: "jane roe", utm_term: "jane@example.net", utm_source: "mail" };
      data.$set_once = { $initial_current_url: location.href, $initial_ph_keyword: "jane roe", $initial_utm_term: "jane%40example.net" };
    }
    if (this.config.before_send) data = this.config.before_send(data);
    data.key = this.key;
    fetch(this.config.api_host + "/e/", {
      method: "POST",
      keepalive: true,
      body: JSON.stringify(data),
    });
  };
  Instance.prototype.replay = function (queue) {
    var self = this;
    queue.forEach(function (call) { self[call[0]].apply(self, call.slice(1)); });
  };
  var main = new Instance();
  Instance.prototype.init = function (key, config, name) {
    window.__inits.push({ key: key, config: config, name: name });
    var instance = name && name !== "posthog" ? (main[name] = new Instance()) : main;
    instance.key = key;
    instance.config = config;
    instance.capture("$pageview", {});
    return instance;
  };
  snippet._i.forEach(function (item) {
    main.init(item[0], item[1], item[2]).replay(snippet[item[2]] || snippet);
  });
  window.posthog = main;
})();`;

// The published stub replaces `init` on the unnamed instance after its first call, so a later named
// init is queued like any other call and replayed by array.js.
const NAMED_JS = `posthog.init("fixture-second-key", { api_host: ${JSON.stringify(HOST)} }, "second");
posthog.capture("first_event", {});
window.__named = true;`;

interface Sent {
  key: string;
  event: string;
  properties: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

interface Session {
  page: Page;
  sent: Sent[];
  external: string[];
  releaseArrayJs: () => void;
  violations: () => Promise<string[]>;
}

/** The tag and the file PostHogSnippetStage really writes. */
async function emitted(): Promise<{ tag: string; bootstrap: string }> {
  const ctx = fixtureContext();
  try {
    const layout = join(ctx.outputDir, "src/layouts/BaseLayout.astro");
    mkdirSync(join(ctx.outputDir, "src/layouts"), { recursive: true });
    writeFileSync(layout, "<html><head></head><body><slot /></body></html>\n");
    await withEnv({ PUBLIC_POSTHOG_KEY: KEY, POSTHOG_KEY: undefined, POSTHOG_HOST: HOST }, () =>
      new PostHogSnippetStage().run(ctx),
    );
    const tag = /<script src="[^"]+" defer[^>]*><\/script>/.exec(readFileSync(layout, "utf-8"));
    assert.ok(tag, "the stage inserts its script tag");
    return {
      tag: tag[0],
      bootstrap: readFileSync(join(ctx.outputDir, "public", POSTHOG_BOOTSTRAP_PATH), "utf-8"),
    };
  } finally {
    cleanupContext(ctx);
  }
}

async function withSession(
  extraScript: string,
  body: (session: Session) => Promise<void>,
  query = "",
) {
  const { tag, bootstrap } = await emitted();
  const headers = Object.fromEntries(
    (vercelHeaderRules(shellPolicy({ analyticsOrigin: HOST }))[0]?.headers ?? []).map((header) => [
      header.key,
      header.value,
    ]),
  );
  assert.match(headers["Content-Security-Policy"] ?? "", /script-src 'self' https:/);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Probe</title>${tag}${extraScript}</head><body>
<button type="button" data-cta>Book a visit</button>
<a href="mailto:office@example.com">Email the office</a> <a href="#about">About</a>
<form id="lead" action="/received" method="post"><input name="email"><textarea name="message"></textarea><button type="submit">Send</button></form></body></html>`;
  const files: Record<string, [string, string]> = {
    "/": ["text/html", html],
    "/received": ["text/html", "<!doctype html><title>Received</title>"],
    "/named.js": ["text/javascript", NAMED_JS],
    [POSTHOG_BOOTSTRAP_PATH]: ["text/javascript", bootstrap],
  };
  const server = createServer((request, response) => {
    const file = files[new URL(request.url ?? "/", "http://localhost").pathname];
    response.writeHead(file ? 200 : 404, { ...headers, "content-type": file?.[0] ?? "text/plain" });
    response.end(file?.[1] ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(20_000);
    const sent: Sent[] = [];
    const external: string[] = [];
    let releaseArrayJs = () => {};
    const released = new Promise<void>((resolve) => {
      releaseArrayJs = resolve;
    });
    page.on("request", (request) => {
      const url = request.url();
      if (/^https?:/.test(url) && !url.startsWith(origin)) external.push(url);
    });
    await page.addInitScript(`window.__violations = [];
      document.addEventListener("securitypolicyviolation", (event) =>
        window.__violations.push(event.violatedDirective + " " + event.blockedURI));`);
    await page.route(
      (url) => url.origin !== origin,
      async (route) => {
        const url = new URL(route.request().url());
        const cors = { "access-control-allow-origin": "*" };
        if (POSTHOG_ORIGIN.test(url.origin) && url.pathname === "/static/array.js") {
          await released;
          await route.fulfill({ contentType: "text/javascript", headers: cors, body: ARRAY_JS });
        } else if (url.origin === HOST && url.pathname === "/e/") {
          sent.push(JSON.parse(route.request().postData() ?? "null") as Sent);
          await route.fulfill({ status: 200, headers: cors, body: "{}" });
        } else await route.abort();
      },
    );
    await page.goto(`${origin}/${query}`, { waitUntil: "domcontentloaded" });
    await body({
      page,
      sent,
      external,
      releaseArrayJs,
      violations: () => page.evaluate<string[]>("window.__violations"),
    });
  } finally {
    await browser.close();
    server.close();
    server.closeAllConnections();
  }
}

async function eventually(what: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!holds()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

void test("the emitted snippet initializes posthog-js with the key; pageview, queued and lead events are sent under the shipped CSP", {
  timeout: 120_000,
}, async () => {
  await withSession("", async ({ page, sent, external, releaseArrayJs, violations }) => {
    const events = () => sent.map((entry) => entry.event);
    // A click before array.js has loaded waits in the snippet's queue.
    await page.click("button[data-cta]");
    assert.equal(sent.length, 0);
    releaseArrayJs();
    await eventually("the pageview", () => events().includes("$pageview"));
    const inits =
      await page.evaluate<Array<{ key: string; name: string; config: Record<string, unknown> }>>(
        "window.__inits",
      );
    assert.equal(inits.length, 1);
    assert.equal(inits[0]?.key, KEY);
    assert.equal(inits[0]?.name, "posthog");
    assert.equal(inits[0]?.config.api_host, HOST);
    // Only pageviews and the explicit events: nothing the library could collect on its own.
    const { before_send: _filter, ...config } = inits[0]?.config ?? {};
    assert.deepEqual(config, {
      api_host: HOST,
      autocapture: false,
      capture_pageview: true,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      mask_personal_data_properties: true,
      custom_personal_data_properties: ["gad_source", "mc_cid"],
    });
    const cta = sent.find((entry) => entry.event === POSTHOG_EVENTS.CTA_CLICKED);
    assert.deepEqual(cta?.properties, { label: "Book a visit", page_path: "/" });

    await page.click('a[href="#about"]');
    await page.click('a[href^="mailto:"]');
    const labels = () =>
      sent
        .filter((entry) => entry.event === POSTHOG_EVENTS.CTA_CLICKED)
        .map((entry) => entry.properties.label);
    await eventually("the email click", () => labels().includes("Email the office"));
    assert.deepEqual(labels(), ["Book a visit", "Email the office"], "a plain link is not tracked");

    assert.deepEqual(await violations(), []);
    await page.fill("input[name=email]", "visitor@example.net");
    await page.fill("textarea[name=message]", "a private message");
    await page.click("form#lead button");
    await eventually("the lead event", () => events().includes(POSTHOG_EVENTS.LEAD_FORM_SUBMITTED));
    const lead = sent.find((entry) => entry.event === POSTHOG_EVENTS.LEAD_FORM_SUBMITTED);
    assert.deepEqual(lead?.properties, { form_id: "lead", page_path: "/" });
    assert.ok(sent.every((entry) => entry.key === KEY));
    assert.doesNotMatch(JSON.stringify(sent), /visitor@example\.net|a private message/);
    for (const url of external) assert.match(new URL(url).origin, POSTHOG_ORIGIN, url);
  });
});

void test("no query string or fragment leaves the page, the utm parameters excepted", {
  timeout: 120_000,
}, async () => {
  await withSession(
    "",
    async ({ sent, releaseArrayJs }) => {
      releaseArrayJs();
      await eventually("the pageview", () => sent.length > 0);
      const [pageview] = sent;
      const url = String(pageview?.properties.$current_url);
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?utm_source=mail&utm_campaign=may$/);
      assert.deepEqual(pageview?.properties, {
        $current_url: url,
        $referrer: "https://www.google.com/search?utm_source=news",
        utm_source: "mail",
      });
      assert.deepEqual(pageview?.$set_once, { $initial_current_url: url });
      assert.doesNotMatch(JSON.stringify(sent), /visitor|jane|private/);
    },
    "?email=visitor@example.net&utm_source=mail&next=/a?b=private&utm_campaign=may&utm_term=visitor%40example.net&utm_email=visitor#private",
  );
});

void test("a named instance keeps its own key beside the unnamed one, whose queue stays its own", {
  timeout: 120_000,
}, async () => {
  await withSession(
    '<script src="/named.js" defer></script>',
    async ({ page, sent, releaseArrayJs }) => {
      // DOMContentLoaded follows every deferred script, so the second init has queued already.
      assert.equal(await page.evaluate("window.__named"), true);
      releaseArrayJs();
      await eventually("both pageviews and the queued event", () => sent.length >= 3);
      const inits = await page.evaluate<Array<{ key: string; name: string }>>("window.__inits");
      assert.deepEqual(
        inits.map(({ key, name }) => [key, name]),
        [
          [KEY, "posthog"],
          ["fixture-second-key", "second"],
        ],
      );
      assert.deepEqual(
        sent.filter((entry) => entry.event === "first_event").map((entry) => entry.key),
        [KEY],
      );
      assert.deepEqual(
        sent.filter((entry) => entry.event === "$pageview").map((entry) => entry.key),
        [KEY, "fixture-second-key"],
      );
    },
  );
});

void test("array.js is loaded from the assets host only when the policy admits it for scripts and requests", () => {
  const assets = "https://us-assets.i.posthog.com";
  const policy = (script: string, connect: string) =>
    `default-src 'self'; script-src 'self' ${script}; connect-src 'self' ${connect}`;
  assert.equal(posthogScriptHost(HOST, policy(HOST, HOST)), HOST);
  assert.equal(posthogScriptHost(HOST, policy(`${HOST} ${assets}`, HOST)), HOST);
  assert.equal(posthogScriptHost(HOST, policy(`${HOST} ${assets}`, `${HOST} ${assets}`)), assets);
  const proxy = "https://analytics.example.com";
  assert.equal(posthogScriptHost(proxy, policy(proxy, proxy)), proxy);
});
